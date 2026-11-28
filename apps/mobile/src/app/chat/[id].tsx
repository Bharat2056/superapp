import { useEffect, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallOverlay } from '../../components/CallOverlay';
import type { OutgoingCallRequest } from '../../lib/call-types';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { api, type ChatMessage, type RedEnvelopeDetail } from '../../lib/api';
import { APP_NAME } from '../../lib/brand';
import {
  getCachedMessages,
  markCachedMessageRecalled,
  upsertCachedMessage,
} from '../../lib/db';
import { getChatSocket } from '../../lib/socket';
import { useAuth } from '../../context/auth-context';

function ChatPhoto({ uri }: { uri: string }) {
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  return (
    <View style={styles.chatImageWrap}>
      <Image
        source={{ uri }}
        style={styles.chatImage}
        resizeMode="cover"
        onLoadEnd={() => setLoading(false)}
        onError={(e) => {
          setLoading(false);
          setLoadErr(String(e.nativeEvent?.error || 'Image failed to load'));
        }}
      />
      {loading && (
        <View style={styles.chatImageOverlay}>
          <ActivityIndicator color="#07C160" />
        </View>
      )}
      {loadErr && (
        <View style={styles.chatImageOverlay}>
          <Ionicons name="image-outline" size={22} color="#666" />
          <Text style={styles.chatImageErr} numberOfLines={3}>
            {loadErr}
          </Text>
        </View>
      )}
    </View>
  );
}

export default function ChatRoomScreen() {
  const { id: conversationId, title } = useLocalSearchParams<{
    id: string;
    title?: string;
  }>();
  const { token, user } = useAuth();
  const insets = useSafeAreaInsets();
  const [androidKbHeight, setAndroidKbHeight] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [showTray, setShowTray] = useState(false);
  const [outgoingCall, setOutgoingCall] = useState<OutgoingCallRequest | null>(
    null,
  );
  const [translations, setTranslations] = useState<
    Record<string, { text: string; lang: string; cached: boolean }>
  >({});
  const listRef = useRef<FlatList<ChatMessage>>(null);

  // Red Envelope Send Modal
  const [showSendEnv, setShowSendEnv] = useState(false);
  const [envAmountNpr, setEnvAmountNpr] = useState('50');
  const [envCount, setEnvCount] = useState('1');
  const [envGreeting, setEnvGreeting] = useState('Best wishes!');
  const [envError, setEnvError] = useState<string | null>(null);
  const [envBusy, setEnvBusy] = useState(false);

  // Red Envelope Claim / Detail Modal
  const [activeEnv, setActiveEnv] = useState<RedEnvelopeDetail | null>(null);
  const [claimMsg, setClaimMsg] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setAndroidKbHeight(e.endCoordinates.height);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!conversationId || !token) return;
    let active = true;

    (async () => {
      const cached = await getCachedMessages(conversationId);
      if (active && cached.length > 0) setMessages(cached);

      try {
        const remote = await api.getMessages(token, conversationId);
        for (const msg of remote) {
          await upsertCachedMessage(msg, 'SENT');
        }
        if (active) setMessages(remote);
      } catch {
        // Offline fallback
      }
    })();

    const socket = getChatSocket();
    socket?.emit('conversation:join', { conversationId });

    const onNewMessage = async (msg: ChatMessage) => {
      if (msg.conversation_id !== conversationId) return;
      await upsertCachedMessage(msg, 'SENT');
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.client_msg_id === msg.client_msg_id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...msg, sync_status: 'SENT' };
          return copy;
        }
        return [...prev, { ...msg, sync_status: 'SENT' }];
      });
    };

    const onRecalled = async (payload: {
      id: string;
      conversation_id: string;
      recalled_at: string;
    }) => {
      if (payload.conversation_id !== conversationId) return;
      await markCachedMessageRecalled(payload.id, payload.recalled_at);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.id
            ? { ...m, body: null, recalled_at: payload.recalled_at }
            : m,
        ),
      );
    };

    socket?.on('message:new', onNewMessage);
    socket?.on('message:recalled', onRecalled);

    return () => {
      active = false;
      socket?.off('message:new', onNewMessage);
      socket?.off('message:recalled', onRecalled);
    };
  }, [conversationId, token]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || !conversationId || !user) return;

    const clientMsgId = Crypto.randomUUID();
    const optimistic: ChatMessage = {
      id: clientMsgId,
      client_msg_id: clientMsgId,
      conversation_id: conversationId,
      sender_id: user.id,
      msg_type: 'TEXT',
      body: text,
      recalled_at: null,
      created_at: new Date().toISOString(),
      sync_status: 'PENDING',
    };

    setDraft('');
    setMessages((prev) => [...prev, optimistic]);
    await upsertCachedMessage(optimistic, 'PENDING');

    getChatSocket()?.emit(
      'message:send',
      {
        conversationId,
        clientMsgId,
        msgType: 'TEXT',
        body: text,
      },
      async (ack: { ok: boolean; message?: ChatMessage }) => {
        if (ack?.ok && ack.message) {
          await upsertCachedMessage(ack.message, 'SENT');
          setMessages((prev) =>
            prev.map((m) =>
              m.client_msg_id === clientMsgId
                ? { ...ack.message!, sync_status: 'SENT' }
                : m,
            ),
          );
        }
      },
    );
  };

  const handleSendPhoto = async () => {
    setShowTray(false);
    if (!token || !conversationId || !user) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets[0]) return;

    const asset = picked.assets[0];
    try {
      const uploaded = await api.uploadFileToS3(
        token,
        {
          uri: asset.uri,
          filename: asset.fileName ?? 'chat-photo.jpg',
          contentType: asset.mimeType ?? 'image/jpeg',
        },
        'chat',
      );

      getChatSocket()?.emit('message:send', {
        conversationId,
        clientMsgId: Crypto.randomUUID(),
        msgType: 'IMAGE',
        mediaKey: uploaded.key,
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (Platform.OS === 'web') {
        window.alert(`Upload Failed: ${msg}`);
      } else {
        Alert.alert('Upload Failed', msg);
      }
    }
  };

  const handleTranslate = async (
    msg: ChatMessage,
    lang: 'ne' | 'zh' | 'en' = 'ne',
  ) => {
    if (!token || !msg.id) return;
    try {
      const res = await api.translateMessage(token, msg.id, lang);
      setTranslations((prev) => ({
        ...prev,
        [msg.id]: {
          text: res.translatedText,
          lang: res.targetLang,
          cached: res.cached,
        },
      }));
    } catch {
      // Ignore translation error
    }
  };

  const handleSendRedEnvelope = async () => {
    if (!token || !conversationId || envBusy) return;
    const npr = Number(envAmountNpr);
    const count = parseInt(envCount, 10) || 1;
    if (!npr || npr <= 0) {
      setEnvError('Enter a valid amount in NPR');
      return;
    }

    try {
      setEnvBusy(true);
      setEnvError(null);
      await api.createRedEnvelope(token, {
        conversationId,
        totalAmountMinor: Math.round(npr * 100),
        totalCount: count,
        greeting: envGreeting.trim() || 'Best wishes!',
      });
      setShowSendEnv(false);
    } catch (e) {
      setEnvError((e as Error).message);
    } finally {
      setEnvBusy(false);
    }
  };

  const handleOpenRedEnvelope = async (msg: ChatMessage) => {
    const envelopeId = msg.metadata?.redEnvelopeId as string | undefined;
    if (!token || !envelopeId) return;
    try {
      setClaimMsg(null);
      const detail = await api.getRedEnvelope(token, envelopeId);
      setActiveEnv(detail);
    } catch (e) {
      setClaimMsg((e as Error).message);
    }
  };

  const handleClaimActiveEnvelope = async () => {
    if (!token || !activeEnv || envBusy) return;
    try {
      setEnvBusy(true);
      const res = await api.claimRedEnvelope(token, activeEnv.id);
      setClaimMsg(
        `You claimed ${res.currency} ${(res.claimedAmountMinor / 100).toFixed(2)}!`,
      );
      const refreshed = await api.getRedEnvelope(token, activeEnv.id);
      setActiveEnv(refreshed);
    } catch (e) {
      setClaimMsg((e as Error).message);
    } finally {
      setEnvBusy(false);
    }
  };

  const handleLongPress = (msg: ChatMessage) => {
    if (
      msg.sender_id !== user?.id ||
      msg.recalled_at ||
      msg.sync_status === 'PENDING' ||
      msg.msg_type === 'RED_ENVELOPE'
    ) {
      return;
    }

    if (Platform.OS === 'web') {
      if (window.confirm('Recall this message for everyone?')) {
        getChatSocket()?.emit('message:recall', { messageId: msg.id });
      }
      return;
    }

    Alert.alert('Message Options', 'Recall this message for everyone?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Recall',
        style: 'destructive',
        onPress: () => {
          getChatSocket()?.emit('message:recall', { messageId: msg.id });
        },
      },
    ]);
  };

  const myInitial = (user?.display_name?.[0] ?? 'M').toUpperCase();
  const peerInitial = ((title ?? 'F')[0] ?? 'F').toUpperCase();
  const hasDraft = draft.trim().length > 0;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <Stack.Screen
        options={{
          title: title ?? 'Chat',
          headerStyle: { backgroundColor: '#EDEDED' },
          headerShadowVisible: false,
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                style={styles.headerIconBtn}
                onPress={() =>
                  setOutgoingCall({
                    callId: Crypto.randomUUID(),
                    callType: 'VOICE',
                  })
                }
              >
                <Ionicons name="call-outline" size={21} color="#191919" />
              </Pressable>
              <Pressable
                style={styles.headerIconBtn}
                onPress={() =>
                  setOutgoingCall({
                    callId: Crypto.randomUUID(),
                    callType: 'VIDEO',
                  })
                }
              >
                <Ionicons name="videocam-outline" size={23} color="#191919" />
              </Pressable>
            </View>
          ),
        }}
      />

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.client_msg_id}
        contentContainerStyle={styles.listContent}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        onScrollBeginDrag={() => setShowTray(false)}
        renderItem={({ item }) => {
          const isMine = item.sender_id === user?.id;
          const avatar = (
            <View style={[styles.avatar, isMine ? styles.myAvatar : styles.peerAvatar]}>
              <Text style={styles.avatarText}>{isMine ? myInitial : peerInitial}</Text>
            </View>
          );

          if (item.msg_type === 'RED_ENVELOPE') {
            return (
              <View style={[styles.msgRow, isMine && styles.msgRowMine]}>
                {!isMine && avatar}
                <Pressable
                  onPress={() => handleOpenRedEnvelope(item)}
                  style={styles.envBubble}
                >
                  <View style={styles.envTop}>
                    <View style={styles.envBadge}>
                      <Ionicons name="gift" size={20} color="#FFE082" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.envGreeting} numberOfLines={1}>
                        {item.body ?? 'Best wishes!'}
                      </Text>
                      <Text style={styles.envSub}>Tap to open Red Envelope</Text>
                    </View>
                  </View>
                  <View style={styles.envFooter}>
                    <Text style={styles.envFooterText}>{APP_NAME} Red Envelope</Text>
                  </View>
                </Pressable>
                {isMine && avatar}
              </View>
            );
          }

          const tx = translations[item.id];
          const isImageMsg =
            item.msg_type === 'IMAGE' && Boolean(item.media_url) && !item.recalled_at;

          return (
            <View style={[styles.msgRow, isMine && styles.msgRowMine]}>
              {!isMine && avatar}
              <Pressable
                onLongPress={() => handleLongPress(item)}
                style={[
                  styles.bubble,
                  isMine ? styles.mine : styles.theirs,
                  isImageMsg && styles.imageBubble,
                ]}
              >
                {isImageMsg ? (
                  <ChatPhoto uri={item.media_url!} />
                ) : (
                  <Text
                    style={item.recalled_at ? styles.recalledText : styles.msgText}
                  >
                    {item.recalled_at ? 'Message recalled' : item.body}
                  </Text>
                )}

                {tx && !item.recalled_at && (
                  <View style={styles.txBox}>
                    <Text style={styles.txText}>{tx.text}</Text>
                    <Text style={styles.txMeta}>
                      {tx.lang.toUpperCase()} ·{' '}
                      {tx.cached ? 'Cached' : 'Translated'}
                    </Text>
                  </View>
                )}

                {!item.recalled_at &&
                  item.msg_type === 'TEXT' &&
                  item.sync_status !== 'PENDING' && (
                    <View style={styles.txBar}>
                      <Ionicons
                        name="language-outline"
                        size={12}
                        color="#4E7A5B"
                      />
                      <Pressable onPress={() => handleTranslate(item, 'ne')}>
                        <Text style={styles.txChip}>NE</Text>
                      </Pressable>
                      <Pressable onPress={() => handleTranslate(item, 'zh')}>
                        <Text style={styles.txChip}>ZH</Text>
                      </Pressable>
                    </View>
                  )}

                {isMine && item.sync_status === 'PENDING' && (
                  <Text style={styles.pending}>Sending…</Text>
                )}
              </Pressable>
              {isMine && avatar}
            </View>
          );
        }}
      />

      {/* WeChat-Style Composer Bar */}
      <View
        style={[
          styles.composerWrap,
          {
            marginBottom: Platform.OS === 'android' ? androidKbHeight : 0,
            paddingBottom:
              Platform.OS === 'android' && androidKbHeight > 0
                ? 6
                : Math.max(insets.bottom, 6),
          },
        ]}
      >
        <View style={styles.composer}>
          <Pressable
            style={styles.iconBtn}
            onPress={() => {
              setEnvError(null);
              setShowTray(false);
              setShowSendEnv(true);
            }}
          >
            <Ionicons name="gift-outline" size={24} color="#D84315" />
          </Pressable>

          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            onFocus={() => setShowTray(false)}
            placeholder="Message"
            placeholderTextColor="#999"
            returnKeyType="send"
            onSubmitEditing={handleSend}
          />

          {hasDraft ? (
            <Pressable style={styles.sendBtn} onPress={handleSend}>
              <Text style={styles.sendText}>Send</Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.iconBtn}
              onPress={() => setShowTray((v) => !v)}
            >
              <Ionicons
                name={showTray ? 'close-circle-outline' : 'add-circle-outline'}
                size={28}
                color="#191919"
              />
            </Pressable>
          )}
        </View>

        {/* WeChat '+' Expandable Action Tray */}
        {showTray && (
          <View style={styles.tray}>
            <Pressable style={styles.trayItem} onPress={handleSendPhoto}>
              <View style={styles.trayTile}>
                <Ionicons name="image-outline" size={26} color="#191919" />
              </View>
              <Text style={styles.trayLabel}>Album</Text>
            </Pressable>

            <Pressable
              style={styles.trayItem}
              onPress={() => {
                setShowTray(false);
                setEnvError(null);
                setShowSendEnv(true);
              }}
            >
              <View style={styles.trayTile}>
                <Ionicons name="gift-outline" size={26} color="#E53935" />
              </View>
              <Text style={styles.trayLabel}>Red Packet</Text>
            </Pressable>

            <Pressable
              style={styles.trayItem}
              onPress={() => {
                setShowTray(false);
                setOutgoingCall({
                  callId: Crypto.randomUUID(),
                  callType: 'VOICE',
                });
              }}
            >
              <View style={styles.trayTile}>
                <Ionicons name="call-outline" size={25} color="#191919" />
              </View>
              <Text style={styles.trayLabel}>Voice Call</Text>
            </Pressable>

            <Pressable
              style={styles.trayItem}
              onPress={() => {
                setShowTray(false);
                setOutgoingCall({
                  callId: Crypto.randomUUID(),
                  callType: 'VIDEO',
                });
              }}
            >
              <View style={styles.trayTile}>
                <Ionicons name="videocam-outline" size={26} color="#191919" />
              </View>
              <Text style={styles.trayLabel}>Video Call</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Send Red Envelope Modal */}
      <Modal visible={showSendEnv} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Ionicons name="gift" size={22} color="#D84315" />
              <Text style={styles.modalTitle}>Send Red Envelope</Text>
            </View>
            <TextInput
              style={styles.modalInput}
              value={envAmountNpr}
              onChangeText={setEnvAmountNpr}
              placeholder="Total Amount (NPR)"
              keyboardType="decimal-pad"
            />
            <TextInput
              style={styles.modalInput}
              value={envCount}
              onChangeText={setEnvCount}
              placeholder="Number of Envelopes (e.g. 1)"
              keyboardType="number-pad"
            />
            <TextInput
              style={styles.modalInput}
              value={envGreeting}
              onChangeText={setEnvGreeting}
              placeholder="Greeting"
            />
            {envError && <Text style={styles.errText}>{envError}</Text>}
            <View style={styles.modalActions}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setShowSendEnv(false)}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.redBtn}
                onPress={handleSendRedEnvelope}
                disabled={envBusy}
              >
                <Text style={styles.sendText}>
                  {envBusy ? 'Sending…' : `Send NPR ${envAmountNpr}`}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Open / Claim Red Envelope Modal */}
      <Modal visible={!!activeEnv} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Ionicons name="gift" size={22} color="#D84315" />
              <Text style={styles.modalTitle}>
                {activeEnv?.senderName}&apos;s Red Envelope
              </Text>
            </View>
            <Text style={styles.greetingPreview}>&quot;{activeEnv?.greeting}&quot;</Text>
            <Text style={styles.metaLine}>
              Total: {activeEnv?.currency}{' '}
              {activeEnv ? (activeEnv.totalAmountMinor / 100).toFixed(2) : '0.00'}{' '}
              · {activeEnv?.remainingCount}/{activeEnv?.totalCount} left
            </Text>

            {claimMsg && <Text style={styles.claimBanner}>{claimMsg}</Text>}

            {activeEnv && !activeEnv.myClaim && activeEnv.status === 'OPEN' && (
              <Pressable
                style={styles.redBtn}
                onPress={handleClaimActiveEnvelope}
                disabled={envBusy}
              >
                <Text style={styles.sendText}>
                  {envBusy ? 'Opening…' : 'Open Red Envelope'}
                </Text>
              </Pressable>
            )}

            {activeEnv && activeEnv.claims.length > 0 && (
              <View style={styles.claimsBox}>
                <Text style={styles.claimsTitle}>Claimed by:</Text>
                {activeEnv.claims.map((c) => (
                  <View key={c.claimerId} style={styles.claimRow}>
                    <Text style={styles.claimName}>{c.displayName}</Text>
                    <Text style={styles.claimAmt}>
                      {activeEnv.currency} {(c.amountMinor / 100).toFixed(2)}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            <Pressable
              style={styles.cancelBtn}
              onPress={() => setActiveEnv(null)}
            >
              <Text style={styles.cancelText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {conversationId && user && (
        <CallOverlay
          conversationId={conversationId}
          currentUserId={user.id}
          peerName={title ?? 'Friend'}
          outgoingRequest={outgoingCall}
          onCallEnded={() => setOutgoingCall(null)}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#EDEDED' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 14, marginRight: 6 },
  headerIconBtn: { padding: 4 },
  listContent: { paddingHorizontal: 12, paddingVertical: 14, gap: 12 },
  msgRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    maxWidth: '100%',
  },
  msgRowMine: { justifyContent: 'flex-end' },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  myAvatar: { backgroundColor: '#07C160' },
  peerAvatar: { backgroundColor: '#576B95' },
  avatarText: { color: '#FFF', fontWeight: '700', fontSize: 15 },
  bubble: {
    maxWidth: '72%',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
  },
  mine: { backgroundColor: '#95EC69' },
  theirs: { backgroundColor: '#FFF' },
  imageBubble: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  chatImageWrap: {
    width: 196,
    height: 156,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#DCDCDC',
  },
  chatImage: { width: '100%', height: '100%' },
  chatImageOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    backgroundColor: 'rgba(240,240,240,0.85)',
    gap: 4,
  },
  chatImageErr: { fontSize: 11, color: '#B91C1C', textAlign: 'center' },
  msgText: { fontSize: 15, color: '#111', lineHeight: 21 },
  recalledText: { fontSize: 13, color: '#777', fontStyle: 'italic' },
  pending: { fontSize: 10, color: '#555', marginTop: 4, textAlign: 'right' },
  txBox: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0,0,0,0.1)',
  },
  txText: { fontSize: 13, color: '#1F5132' },
  txMeta: { fontSize: 10, color: '#666', marginTop: 2 },
  txBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 5,
    opacity: 0.75,
  },
  txChip: { fontSize: 10, fontWeight: '700', color: '#2E6B42' },
  envBubble: {
    width: 220,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#FA9D3B',
  },
  envTop: { flexDirection: 'row', alignItems: 'center', padding: 11, gap: 10 },
  envBadge: {
    width: 38,
    height: 44,
    borderRadius: 6,
    backgroundColor: '#E64340',
    alignItems: 'center',
    justifyContent: 'center',
  },
  envGreeting: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  envSub: { color: '#FFF4E6', fontSize: 11, marginTop: 2 },
  envFooter: { backgroundColor: '#FFF', paddingHorizontal: 10, paddingVertical: 4 },
  envFooterText: { color: '#888', fontSize: 10 },
  composerWrap: {
    backgroundColor: '#F7F7F7',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#DCDCDC',
  },
  composer: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 8,
    alignItems: 'center',
  },
  iconBtn: {
    width: 34,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#FFF',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: '#111',
  },
  sendBtn: {
    backgroundColor: '#07C160',
    borderRadius: 6,
    paddingHorizontal: 14,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendText: { color: '#FFF', fontWeight: '600', fontSize: 14, textAlign: 'center' },
  tray: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 16,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E5E5E5',
    backgroundColor: '#F7F7F7',
  },
  trayItem: { alignItems: 'center', gap: 6 },
  trayTile: {
    width: 54,
    height: 54,
    borderRadius: 14,
    backgroundColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trayLabel: { fontSize: 11, color: '#666' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: { backgroundColor: '#FFF', borderRadius: 14, padding: 20, gap: 12 },
  modalHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#D84315' },
  modalInput: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  redBtn: {
    backgroundColor: '#E53935',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    alignItems: 'center',
  },
  cancelBtn: {
    backgroundColor: '#EEE',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelText: { color: '#333', fontWeight: '600' },
  errText: { color: '#D32F2F', fontSize: 13 },
  greetingPreview: { fontSize: 16, fontStyle: 'italic', color: '#333' },
  metaLine: { fontSize: 13, color: '#666' },
  claimBanner: {
    backgroundColor: '#EAF8F0',
    color: '#067A3C',
    padding: 10,
    borderRadius: 8,
    fontWeight: '600',
  },
  claimsBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#EEE',
    paddingTop: 10,
    gap: 6,
  },
  claimsTitle: { fontSize: 12, fontWeight: '700', color: '#777' },
  claimRow: { flexDirection: 'row', justifyContent: 'space-between' },
  claimName: { fontSize: 14, color: '#222' },
  claimAmt: { fontSize: 14, fontWeight: '700', color: '#07C160' },
});