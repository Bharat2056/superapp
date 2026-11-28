import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { CallOverlayProps, CallType } from '../lib/call-types';
import { getChatSocket } from '../lib/socket';

// Dynamically load native WebRTC so Expo Go never crashes before a Dev Build is installed
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let WebRTC: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  WebRTC = require('react-native-webrtc');
} catch {
  WebRTC = null;
}

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface IncomingOffer {
  callId: string;
  callType: CallType;
  sdp: { type: string; sdp: string };
  fromHandle: string;
}

type CallStatus = 'IDLE' | 'OUTGOING' | 'INCOMING' | 'CONNECTING' | 'CONNECTED';

async function requestNativePermissions(callType: CallType): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const perms =
    callType === 'VIDEO'
      ? [
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          PermissionsAndroid.PERMISSIONS.CAMERA,
        ]
      : [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  const res = await PermissionsAndroid.requestMultiple(perms);
  return Object.values(res).every(
    (v) => v === PermissionsAndroid.RESULTS.GRANTED,
  );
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
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pcRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const localStreamRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const remoteStreamRef = useRef<any>(null);
  const activeCallIdRef = useRef<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pendingIceRef = useRef<any[]>([]);

  const isNativeWebRtcReady = Boolean(WebRTC?.RTCPeerConnection && WebRTC?.RTCView);

  const cleanupCall = useCallback(
    (notifyParent = true) => {
      pcRef.current?.close();
      pcRef.current = null;
      localStreamRef.current?.getTracks?.().forEach((t: { stop: () => void }) => t.stop());
      localStreamRef.current = null;
      remoteStreamRef.current = null;
      activeCallIdRef.current = null;
      pendingIceRef.current = [];
      setIncoming(null);
      setLocalUrl(null);
      setRemoteUrl(null);
      setStatus('IDLE');
      setMuted(false);
      setCamOff(false);
      setElapsedSec(0);
      setErrMsg(null);
      if (notifyParent) onCallEnded();
    },
    [onCallEnded],
  );

  const createPeerConnection = useCallback(
    (callId: string) => {
      const pc = new WebRTC.RTCPeerConnection(RTC_CONFIG);
      const remoteStream = new WebRTC.MediaStream();
      remoteStreamRef.current = remoteStream;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pc.addEventListener('track', (event: any) => {
        if (event.streams?.[0]) {
          remoteStreamRef.current = event.streams[0];
          setRemoteUrl(event.streams[0].toURL());
        } else if (event.track) {
          remoteStream.addTrack(event.track);
          setRemoteUrl(remoteStream.toURL());
        }
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pc.addEventListener('icecandidate', (event: any) => {
        if (event.candidate) {
          getChatSocket()?.emit('call:ice', {
            conversationId,
            callId,
            candidate: event.candidate.toJSON
              ? event.candidate.toJSON()
              : event.candidate,
          });
        }
      });

      pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'connected') {
          setStatus('CONNECTED');
        } else if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed'
        ) {
          cleanupCall();
        }
      });

      pcRef.current = pc;
      return pc;
    },
    [cleanupCall, conversationId],
  );

  const flushPendingIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) return;
    while (pendingIceRef.current.length > 0) {
      const cand = pendingIceRef.current.shift();
      await pc
        .addIceCandidate(new WebRTC.RTCIceCandidate(cand))
        .catch(() => {});
    }
  }, []);

  // Outgoing call
  useEffect(() => {
    if (!outgoingRequest || !isNativeWebRtcReady) return;
    if (activeCallIdRef.current === outgoingRequest.callId) return;

    let cancelled = false;
    (async () => {
      const granted = await requestNativePermissions(outgoingRequest.callType);
      if (!granted) {
        setErrMsg('Camera/Microphone permission denied');
        return;
      }

      activeCallIdRef.current = outgoingRequest.callId;
      setCallType(outgoingRequest.callType);
      setStatus('OUTGOING');

      const stream = await WebRTC.mediaDevices.getUserMedia({
        audio: true,
        video:
          outgoingRequest.callType === 'VIDEO'
            ? { facingMode: 'user', width: 640, height: 480, frameRate: 24 }
            : false,
      });

      if (cancelled) {
        stream.getTracks().forEach((t: { stop: () => void }) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      setLocalUrl(stream.toURL());

      const pc = createPeerConnection(outgoingRequest.callId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      stream.getTracks().forEach((track: any) => pc.addTrack(track, stream));

      const offer = await pc.createOffer({});
      await pc.setLocalDescription(offer);

      getChatSocket()?.emit('call:offer', {
        conversationId,
        callId: outgoingRequest.callId,
        callType: outgoingRequest.callType,
        sdp: offer,
      });
    })().catch((e: Error) => {
      setErrMsg(e.message);
    });

    return () => {
      cancelled = true;
    };
  }, [outgoingRequest, isNativeWebRtcReady, conversationId, createPeerConnection]);

  // Incoming signaling events
  useEffect(() => {
    if (!isNativeWebRtcReady) return;
    const socket = getChatSocket();
    if (!socket) return;

    const onOffer = (payload: {
      conversationId: string;
      callId: string;
      callType: CallType;
      sdp: { type: string; sdp: string };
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
          reason: 'Busy',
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
      sdp: { type: string; sdp: string };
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
        new WebRTC.RTCSessionDescription(payload.sdp),
      );
      await flushPendingIce();
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onIce = async (payload: { conversationId: string; callId: string; candidate: any }) => {
      if (
        payload.conversationId !== conversationId ||
        payload.callId !== activeCallIdRef.current
      ) {
        return;
      }
      if (pcRef.current?.remoteDescription) {
        await pcRef.current
          .addIceCandidate(new WebRTC.RTCIceCandidate(payload.candidate))
          .catch(() => {});
      } else {
        pendingIceRef.current.push(payload.candidate);
      }
    };

    const onEnd = (payload: { conversationId: string; callId: string }) => {
      if (
        payload.conversationId === conversationId &&
        payload.callId === activeCallIdRef.current
      ) {
        cleanupCall();
      }
    };

    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice', onIce);
    socket.on('call:reject', onEnd);
    socket.on('call:hangup', onEnd);

    return () => {
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice', onIce);
      socket.off('call:reject', onEnd);
      socket.off('call:hangup', onEnd);
    };
  }, [isNativeWebRtcReady, conversationId, currentUserId, cleanupCall, flushPendingIce]);

  useEffect(() => {
    if (status !== 'CONNECTED') return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => () => cleanupCall(false), [cleanupCall]);

  // Fallback notice when running inside Expo Go instead of the Development Build
  if (!isNativeWebRtcReady) {
    if (!outgoingRequest) return null;
    return (
      <Modal visible transparent animationType="fade">
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <Text style={styles.peer}>
              {outgoingRequest.callType === 'VIDEO' ? '📹 Video Call' : '📞 Voice Call'}
            </Text>
            <Text style={styles.stateText}>
              Native WebRTC requires your Expo Development Build APK (Expo Go does not
              bundle react-native-webrtc). Run eas build --profile development --platform
              android to install it on your phone.
            </Text>
            <Pressable style={styles.redBtn} onPress={onCallEnded}>
              <Text style={styles.btnText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

  if (status === 'IDLE') return null;

  const RTCView = WebRTC.RTCView;

  const handleAccept = async () => {
    if (!incoming) return;
    try {
      const granted = await requestNativePermissions(incoming.callType);
      if (!granted) {
        setErrMsg('Permission denied');
        return;
      }
      setStatus('CONNECTING');
      const stream = await WebRTC.mediaDevices.getUserMedia({
        audio: true,
        video:
          incoming.callType === 'VIDEO'
            ? { facingMode: 'user', width: 640, height: 480, frameRate: 24 }
            : false,
      });
      localStreamRef.current = stream;
      setLocalUrl(stream.toURL());

      const pc = createPeerConnection(incoming.callId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      stream.getTracks().forEach((track: any) => pc.addTrack(track, stream));

      await pc.setRemoteDescription(new WebRTC.RTCSessionDescription(incoming.sdp));
      await flushPendingIce();

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      getChatSocket()?.emit('call:answer', {
        conversationId,
        callId: incoming.callId,
        sdp: answer,
      });
      setIncoming(null);
    } catch (e) {
      setErrMsg((e as Error).message);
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
    localStreamRef.current
      ?.getAudioTracks?.()
      .forEach((t: { enabled: boolean }) => (t.enabled = !next));
    setMuted(next);
  };

  const toggleCam = () => {
    const next = !camOff;
    localStreamRef.current
      ?.getVideoTracks?.()
      .forEach((t: { enabled: boolean }) => (t.enabled = !next));
    setCamOff(next);
  };

  const formatTime = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <Modal visible transparent animationType="fade">
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.badge}>
            {callType === 'VIDEO' ? '📹 VIDEO CALL' : '📞 VOICE CALL'} · NATIVE WEBRTC
          </Text>
          <Text style={styles.peer}>
            {incoming ? `@${incoming.fromHandle}` : peerName}
          </Text>
          <Text style={styles.stateText}>
            {status === 'OUTGOING' && 'Ringing…'}
            {status === 'INCOMING' && 'Incoming call…'}
            {status === 'CONNECTING' && 'Connecting peer-to-peer…'}
            {status === 'CONNECTED' && `Connected · ${formatTime(elapsedSec)}`}
          </Text>
          {errMsg && <Text style={styles.err}>{errMsg}</Text>}

          {status !== 'INCOMING' && callType === 'VIDEO' && (
            <View style={styles.videoStage}>
              {remoteUrl ? (
                <RTCView
                  streamURL={remoteUrl}
                  style={styles.remoteVideo}
                  objectFit="cover"
                />
              ) : (
                <View style={styles.remotePlaceholder}>
                  <Text style={styles.stateText}>Waiting for remote video…</Text>
                </View>
              )}
              {localUrl && (
                <RTCView
                  streamURL={localUrl}
                  style={styles.localVideo}
                  objectFit="cover"
                  mirror
                  zOrder={1}
                />
              )}
            </View>
          )}

          {status === 'INCOMING' ? (
            <View style={styles.controls}>
              <Pressable style={styles.redBtn} onPress={handleDecline}>
                <Text style={styles.btnText}>Decline</Text>
              </Pressable>
              <Pressable style={styles.greenBtn} onPress={handleAccept}>
                <Text style={styles.btnText}>Accept</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.controls}>
              <Pressable style={styles.ctrlBtn} onPress={toggleMute}>
                <Text style={styles.btnText}>{muted ? '🔇 Unmute' : '🎙️ Mute'}</Text>
              </Pressable>
              {callType === 'VIDEO' && (
                <Pressable style={styles.ctrlBtn} onPress={toggleCam}>
                  <Text style={styles.btnText}>{camOff ? '📷 On' : '🎥 Off'}</Text>
                </Pressable>
              )}
              <Pressable style={styles.redBtn} onPress={handleHangup}>
                <Text style={styles.btnText}>End</Text>
              </Pressable>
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
    backgroundColor: 'rgba(10,14,18,0.9)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#161B22',
    borderRadius: 18,
    padding: 20,
    gap: 10,
    alignItems: 'center',
  },
  badge: { color: '#07C160', fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  peer: { color: '#FFF', fontSize: 22, fontWeight: '700' },
  stateText: { color: '#9CA3AF', fontSize: 13, textAlign: 'center' },
  err: { color: '#F87171', fontSize: 12 },
  videoStage: {
    width: '100%',
    height: 300,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#0D1117',
    position: 'relative',
  },
  remoteVideo: { width: '100%', height: '100%' },
  remotePlaceholder: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  localVideo: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 100,
    height: 140,
    borderRadius: 8,
  },
  controls: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 8 },
  ctrlBtn: {
    backgroundColor: '#2D3748',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 10,
  },
  greenBtn: {
    flex: 1,
    backgroundColor: '#07C160',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  redBtn: {
    flex: 1,
    backgroundColor: '#E53935',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
});