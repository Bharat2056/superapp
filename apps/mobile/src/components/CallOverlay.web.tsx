import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { CallOverlayProps, CallType } from '../lib/call-types';
import { getChatSocket } from '../lib/socket';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface IncomingOffer {
  callId: string;
  callType: CallType;
  sdp: RTCSessionDescriptionInit;
  fromHandle: string;
}

type CallStatus = 'IDLE' | 'OUTGOING' | 'INCOMING' | 'CONNECTING' | 'CONNECTED';

function createFallbackCanvasStream(label: string): MediaStream | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas') as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream;
  };
  canvas.width = 480;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.captureStream) return null;

  let tick = 0;
  const draw = () => {
    tick += 1;
    ctx.fillStyle = '#14261C';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#07C160';
    ctx.beginPath();
    ctx.arc(240, 155, 48 + Math.sin(tick / 12) * 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, 240, 245);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#A8E6C3';
    ctx.fillText('Simulated Camera (Webcam Busy / Unavailable)', 240, 275);
  };
  draw();
  const interval = window.setInterval(draw, 100);
  const stream = canvas.captureStream(15);
  stream.getTracks().forEach((t) => {
    const origStop = t.stop.bind(t);
    t.stop = () => {
      window.clearInterval(interval);
      origStop();
    };
  });
  return stream;
}

async function acquireMedia(
  callType: CallType,
  fallbackLabel: string,
): Promise<{ stream: MediaStream | null; note: string | null }> {
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'VIDEO',
      });
      return { stream, note: null };
    } catch {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
        if (callType === 'VIDEO') {
          const fakeCam = createFallbackCanvasStream(fallbackLabel);
          fakeCam?.getVideoTracks().forEach((t) => audioOnly.addTrack(t));
        }
        return {
          stream: audioOnly,
          note: 'Camera busy — using audio + simulated video',
        };
      } catch {
        const sim = createFallbackCanvasStream(fallbackLabel);
        return {
          stream: sim,
          note: 'Mic/Camera unavailable — simulated stream active',
        };
      }
    }
  }
  return {
    stream: createFallbackCanvasStream(fallbackLabel),
    note: 'Browser media API unavailable — simulated stream active',
  };
}

export function CallOverlay({
  conversationId,
  currentUserId,
  peerName,
  outgoingRequest,
  onCallEnded,
}: CallOverlayProps) {
  const [status, setStatus] = useState<CallStatus>('IDLE');
  const [callType, setCallType] = useState<CallType>('VIDEO');
  const [incoming, setIncoming] = useState<IncomingOffer | null>(null);
  const [mediaNote, setMediaNote] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const activeCallIdRef = useRef<string | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const attachStreams = useCallback(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, []);

  const cleanupCall = useCallback(
    (notifyParent = true) => {
      pcRef.current?.close();
      pcRef.current = null;

      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      remoteStreamRef.current = null;

      activeCallIdRef.current = null;
      pendingIceRef.current = [];
      setIncoming(null);
      setStatus('IDLE');
      setMediaNote(null);
      setMuted(false);
      setCamOff(false);
      setElapsedSec(0);
      if (notifyParent) onCallEnded();
    },
    [onCallEnded],
  );

  const createPeerConnection = useCallback(
    (callId: string) => {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remoteStream.addTrack(track);
        });
        if (!event.streams[0] && event.track) {
          remoteStream.addTrack(event.track);
        }
        attachStreams();
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          getChatSocket()?.emit('call:ice', {
            conversationId,
            callId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setStatus('CONNECTED');
          attachStreams();
        } else if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed'
        ) {
          cleanupCall();
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [attachStreams, cleanupCall, conversationId],
  );

  const flushPendingIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) return;
    while (pendingIceRef.current.length > 0) {
      const cand = pendingIceRef.current.shift()!;
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!outgoingRequest) return;
    if (activeCallIdRef.current === outgoingRequest.callId) return;

    let cancelled = false;
    (async () => {
      activeCallIdRef.current = outgoingRequest.callId;
      setCallType(outgoingRequest.callType);
      setStatus('OUTGOING');

      const { stream, note } = await acquireMedia(
        outgoingRequest.callType,
        'You',
      );
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      setMediaNote(note);

      const pc = createPeerConnection(outgoingRequest.callId);
      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' });
        if (outgoingRequest.callType === 'VIDEO') {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }
      }

      attachStreams();

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      getChatSocket()?.emit('call:offer', {
        conversationId,
        callId: outgoingRequest.callId,
        callType: outgoingRequest.callType,
        sdp: offer,
      });
    })().catch(() => cleanupCall());

    return () => {
      cancelled = true;
    };
  }, [outgoingRequest, conversationId, createPeerConnection, attachStreams, cleanupCall]);

  useEffect(() => {
    const socket = getChatSocket();
    if (!socket) return;

    const onOffer = (payload: {
      conversationId: string;
      callId: string;
      callType: CallType;
      sdp: RTCSessionDescriptionInit;
      fromUserId: string;
      fromHandle: string;
    }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.fromUserId === currentUserId
      ) {
        return;
      }
      if (activeCallIdRef.current) {
        socket.emit('call:reject', {
          conversationId,
          callId: payload.callId,
          reason: 'User is busy',
        });
        return;
      }
      activeCallIdRef.current = payload.callId;
      setCallType(payload.callType);
      setIncoming({
        callId: payload.callId,
        callType: payload.callType,
        sdp: payload.sdp,
        fromHandle: payload.fromHandle,
      });
      setStatus('INCOMING');
    };

    const onAnswer = async (payload: {
      conversationId: string;
      callId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.callId !== activeCallIdRef.current ||
        !pcRef.current
      ) {
        return;
      }
      setStatus('CONNECTING');
      await pcRef.current.setRemoteDescription(
        new RTCSessionDescription(payload.sdp),
      );
      await flushPendingIce();
      attachStreams();
    };

    const onIce = async (payload: {
      conversationId: string;
      callId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.callId !== activeCallIdRef.current
      ) {
        return;
      }
      const pc = pcRef.current;
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(payload.candidate);
      }
    };

    const onReject = (payload: {
      conversationId: string;
      callId: string;
      reason?: string;
    }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.callId !== activeCallIdRef.current
      ) {
        return;
      }
      cleanupCall();
    };

    const onHangup = (payload: { conversationId: string; callId: string }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.callId !== activeCallIdRef.current
      ) {
        return;
      }
      cleanupCall();
    };

    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice', onIce);
    socket.on('call:reject', onReject);
    socket.on('call:hangup', onHangup);

    return () => {
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice', onIce);
      socket.off('call:reject', onReject);
      socket.off('call:hangup', onHangup);
    };
  }, [conversationId, currentUserId, cleanupCall, flushPendingIce, attachStreams]);

  useEffect(() => {
    if (status !== 'CONNECTED') return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [status]);

  useEffect(() => {
    return () => cleanupCall(false);
  }, [cleanupCall]);

  useEffect(() => {
    attachStreams();
  }, [status, attachStreams]);

  const handleAccept = async () => {
    if (!incoming) return;
    try {
      setStatus('CONNECTING');
      const { stream, note } = await acquireMedia(incoming.callType, 'You');
      localStreamRef.current = stream;
      setMediaNote(note);

      const pc = createPeerConnection(incoming.callId);
      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' });
        if (incoming.callType === 'VIDEO') {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }
      }

      await pc.setRemoteDescription(new RTCSessionDescription(incoming.sdp));
      await flushPendingIce();

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      getChatSocket()?.emit('call:answer', {
        conversationId,
        callId: incoming.callId,
        sdp: answer,
      });

      setIncoming(null);
      attachStreams();
    } catch {
      cleanupCall();
    }
  };

  const handleDecline = () => {
    if (incoming) {
      getChatSocket()?.emit('call:reject', {
        conversationId,
        callId: incoming.callId,
        reason: 'Declined',
      });
    }
    cleanupCall();
  };

  const handleHangup = () => {
    if (activeCallIdRef.current) {
      getChatSocket()?.emit('call:hangup', {
        conversationId,
        callId: activeCallIdRef.current,
      });
    }
    cleanupCall();
  };

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCam = () => {
    const next = !camOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setCamOff(next);
  };

  const formatDuration = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  if (status === 'IDLE') return null;

  return (
    <Modal visible transparent animationType="fade">
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.badgeRow}>
            <Ionicons
              name={callType === 'VIDEO' ? 'videocam' : 'call'}
              size={14}
              color="#07C160"
            />
            <Text style={styles.badge}>
              {callType === 'VIDEO' ? 'VIDEO CALL' : 'VOICE CALL'} · WEBRTC
            </Text>
          </View>
          <Text style={styles.peer}>
            {incoming ? `@${incoming.fromHandle}` : peerName}
          </Text>
          <Text style={styles.stateText}>
            {status === 'OUTGOING' && 'Waiting for answer…'}
            {status === 'INCOMING' && 'Incoming call…'}
            {status === 'CONNECTING' && 'Connecting…'}
            {status === 'CONNECTED' && formatDuration(elapsedSec)}
          </Text>

          {mediaNote && <Text style={styles.note}>{mediaNote}</Text>}

          {status !== 'INCOMING' && (
            <View style={styles.videoStage}>
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                style={{
                  width: '100%',
                  height: callType === 'VIDEO' ? 240 : 48,
                  backgroundColor: '#0D1117',
                  borderRadius: 12,
                  objectFit: 'cover',
                }}
              />
              {callType === 'VIDEO' && (
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{
                    position: 'absolute',
                    right: 10,
                    bottom: 10,
                    width: 96,
                    height: 124,
                    borderRadius: 10,
                    border: '2px solid #07C160',
                    backgroundColor: '#1F2937',
                    objectFit: 'cover',
                  }}
                />
              )}
            </View>
          )}

          {status === 'INCOMING' ? (
            <View style={styles.circleRow}>
              <View style={styles.circleWrap}>
                <Pressable
                  style={[styles.circleBtn, styles.redCircle]}
                  onPress={handleDecline}
                >
                  <Ionicons name="close" size={28} color="#FFF" />
                </Pressable>
                <Text style={styles.circleLabel}>Decline</Text>
              </View>
              <View style={styles.circleWrap}>
                <Pressable
                  style={[styles.circleBtn, styles.greenCircle]}
                  onPress={handleAccept}
                >
                  <Ionicons name="call" size={26} color="#FFF" />
                </Pressable>
                <Text style={styles.circleLabel}>Accept</Text>
              </View>
            </View>
          ) : (
            <View style={styles.circleRow}>
              <View style={styles.circleWrap}>
                <Pressable
                  style={[
                    styles.circleBtn,
                    muted ? styles.activeCircle : styles.darkCircle,
                  ]}
                  onPress={toggleMute}
                >
                  <Ionicons
                    name={muted ? 'mic-off' : 'mic'}
                    size={24}
                    color={muted ? '#111' : '#FFF'}
                  />
                </Pressable>
                <Text style={styles.circleLabel}>{muted ? 'Muted' : 'Mute'}</Text>
              </View>

              <View style={styles.circleWrap}>
                <Pressable
                  style={[styles.circleBtn, styles.redCircle]}
                  onPress={handleHangup}
                >
                  <Ionicons
                    name="call"
                    size={26}
                    color="#FFF"
                    style={{ transform: [{ rotate: '135deg' }] }}
                  />
                </Pressable>
                <Text style={styles.circleLabel}>End</Text>
              </View>

              {callType === 'VIDEO' && (
                <View style={styles.circleWrap}>
                  <Pressable
                    style={[
                      styles.circleBtn,
                      camOff ? styles.activeCircle : styles.darkCircle,
                    ]}
                    onPress={toggleCam}
                  >
                    <Ionicons
                      name={camOff ? 'videocam-off' : 'videocam'}
                      size={24}
                      color={camOff ? '#111' : '#FFF'}
                    />
                  </Pressable>
                  <Text style={styles.circleLabel}>
                    {camOff ? 'Cam Off' : 'Camera'}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 14, 18, 0.88)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#161B22',
    borderRadius: 20,
    padding: 20,
    gap: 8,
    alignItems: 'center',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { color: '#07C160', fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  peer: { color: '#FFF', fontSize: 22, fontWeight: '700' },
  stateText: { color: '#9CA3AF', fontSize: 13 },
  note: { color: '#FBBF24', fontSize: 11, textAlign: 'center' },
  videoStage: { width: '100%', position: 'relative', marginVertical: 8 },
  circleRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    marginTop: 12,
  },
  circleWrap: { alignItems: 'center', gap: 6 },
  circleBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkCircle: { backgroundColor: '#2D3748' },
  activeCircle: { backgroundColor: '#FFF' },
  greenCircle: { backgroundColor: '#07C160' },
  redCircle: { backgroundColor: '#E53935' },
  circleLabel: { color: '#CBD5E1', fontSize: 11 },
});