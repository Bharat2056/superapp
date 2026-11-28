import { useCallback, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../lib/api';
import { useAuth } from '../../context/auth-context';

export default function MeTab() {
  const { token, user, signOut } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [balance, setBalance] = useState('NPR 0.00');
  const [qrInput, setQrInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showMyQr, setShowMyQr] = useState(false);
  const [showAddFriend, setShowAddFriend] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      api
        .getWallet(token)
        .then((w) => setBalance(w.balanceFormatted))
        .catch(() => {});
    }, [token]),
  );

  const notify = (title: string, msg: string) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}: ${msg}`);
    } else {
      Alert.alert(title, msg);
    }
  };

  const handleAddFriend = async () => {
    const qrToken = qrInput.trim();
    if (!token || !qrToken || busy) return;
    try {
      setBusy(true);
      const res = await api.addFriendByQr(token, qrToken);
      const convo = await api.createConversation(token, {
        type: 'DIRECT',
        memberIds: [res.friend.id],
        title: res.friend.display_name,
      });
      setQrInput('');
      setShowAddFriend(false);
      router.push({
        pathname: '/chat/[id]',
        params: { id: convo.id, title: res.friend.display_name },
      });
    } catch (e) {
      notify('Could Not Add Friend', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const initial = (user?.display_name?.[0] ?? 'U').toUpperCase();

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 28 }}
    >
      {/* WeChat-Style White Profile Header (Respects Android Status Bar) */}
      <View style={[styles.profileHeader, { paddingTop: insets.top + 24 }]}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>

        <View style={styles.profileInfo}>
          <Text style={styles.name} numberOfLines={1}>
            {user?.display_name ?? 'User'}
          </Text>
          <Text style={styles.handle} numberOfLines={1}>
            ID: @{user?.handle ?? '—'} · {user?.phone ?? ''}
          </Text>
        </View>

        <Pressable
          style={styles.qrIconBtn}
          onPress={() => setShowMyQr(true)}
        >
          <Ionicons name="qr-code-outline" size={20} color="#7F7F7F" />
          <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
        </Pressable>
      </View>

      {/* Group 1: Services / Wallet */}
      <View style={styles.section}>
        <Pressable
          style={styles.row}
          onPress={() => router.push('/wallet')}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="wallet-outline" size={22} color="#07C160" />
          </View>
          <View style={styles.rowBody}>
            <Text style={styles.rowLabel}>Services</Text>
            <View style={styles.rowRight}>
              <Text style={styles.balanceText}>{balance}</Text>
              <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
            </View>
          </View>
        </Pressable>
      </View>

      {/* Group 2: QR & Friends */}
      <View style={styles.section}>
        <Pressable
          style={styles.row}
          onPress={() => setShowAddFriend(true)}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="person-add-outline" size={22} color="#2782D7" />
          </View>
          <View style={[styles.rowBody, styles.rowBorder]}>
            <Text style={styles.rowLabel}>Add Friend by QR Token</Text>
            <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
          </View>
        </Pressable>

        <Pressable
          style={styles.row}
          onPress={() => setShowMyQr(true)}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="qr-code-outline" size={22} color="#576B95" />
          </View>
          <View style={[styles.rowBody, styles.rowBorder]}>
            <Text style={styles.rowLabel}>My QR Token</Text>
            <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
          </View>
        </Pressable>

        <Pressable
          style={styles.row}
          onPress={() => router.push('/moments')}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="images-outline" size={22} color="#FA9D3B" />
          </View>
          <View style={styles.rowBody}>
            <Text style={styles.rowLabel}>My Moments</Text>
            <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
          </View>
        </Pressable>
      </View>

      {/* Group 3: Sign Out */}
      <View style={styles.section}>
        <Pressable style={styles.signOutRow} onPress={signOut}>
          <Ionicons name="log-out-outline" size={20} color="#E64340" />
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </View>

      {/* My QR Token Modal */}
      <Modal visible={showMyQr} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Ionicons name="qr-code" size={22} color="#07C160" />
              <Text style={styles.modalTitle}>My QR Token</Text>
            </View>
            <Text style={styles.modalSub}>
              Share this token to connect as friends or receive QR payments:
            </Text>
            <View style={styles.tokenBox}>
              <Text style={styles.tokenText} selectable>
                {user?.qr_token ?? '—'}
              </Text>
            </View>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => setShowMyQr(false)}
            >
              <Text style={styles.primaryBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Add Friend by QR Modal */}
      <Modal visible={showAddFriend} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Ionicons name="person-add" size={20} color="#2782D7" />
              <Text style={styles.modalTitle}>Add Friend by QR Token</Text>
            </View>
            <TextInput
              style={styles.input}
              value={qrInput}
              onChangeText={setQrInput}
              placeholder="Paste friend's QR UUID"
              placeholderTextColor="#999"
              autoCapitalize="none"
            />
            <View style={styles.modalActions}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setShowAddFriend(false)}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.primaryBtn}
                onPress={handleAddFriend}
                disabled={busy}
              >
                <Text style={styles.primaryBtnText}>
                  {busy ? 'Adding…' : 'Add & Chat'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#EDEDED' },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    paddingHorizontal: 18,
    paddingBottom: 24,
    gap: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E5E5',
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 10,
    backgroundColor: '#07C160',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FFF', fontSize: 26, fontWeight: '700' },
  profileInfo: { flex: 1, gap: 4 },
  name: { fontSize: 20, fontWeight: '700', color: '#191919' },
  handle: { fontSize: 13, color: '#7F7F7F' },
  qrIconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  section: {
    marginTop: 8,
    backgroundColor: '#FFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#E5E5E5',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
  },
  iconWrap: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    paddingRight: 14,
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#ECECEC',
  },
  rowLabel: { fontSize: 16, color: '#191919' },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  balanceText: { fontSize: 14, fontWeight: '600', color: '#07C160' },
  signOutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
  },
  signOutText: { fontSize: 16, fontWeight: '500', color: '#E64340' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: { backgroundColor: '#FFF', borderRadius: 14, padding: 20, gap: 12 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#191919' },
  modalSub: { fontSize: 13, color: '#666', lineHeight: 18 },
  tokenBox: {
    backgroundColor: '#F5F5F5',
    borderRadius: 8,
    padding: 12,
  },
  tokenText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#07C160',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  input: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    backgroundColor: '#EEE',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  cancelText: { color: '#333', fontWeight: '600' },
  primaryBtn: {
    backgroundColor: '#07C160',
    borderRadius: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFF', fontWeight: '600', fontSize: 14 },
});