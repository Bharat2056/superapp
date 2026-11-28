import { useCallback, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, type WalletSummary } from '../lib/api';
import { useAuth } from '../context/auth-context';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function WalletScreen() {
  const { token } = useAuth();
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [recipient, setRecipient] = useState('friend1');
  const [amountNpr, setAmountNpr] = useState('100');
  const [note, setNote] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadWallet = useCallback(async () => {
    if (!token) return;
    try {
      setRefreshing(true);
      const data = await api.getWallet(token);
      setWallet(data);
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      loadWallet();
    }, [loadWallet]),
  );

  const handleTopUp = async (npr: number) => {
    if (!token || busy) return;
    try {
      setBusy(true);
      setStatusMsg(null);
      await api.topUpWallet(token, Math.round(npr * 100));
      setStatusMsg(`Topped up NPR ${npr.toFixed(2)}`);
      await loadWallet();
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (!token || busy) return;
    const parsed = Number(amountNpr);
    if (!parsed || parsed <= 0) {
      setStatusMsg('Enter a valid NPR amount');
      return;
    }

    const target = recipient.trim();
    if (!target) {
      setStatusMsg('Enter a @handle or QR token');
      return;
    }

    try {
      setBusy(true);
      setStatusMsg(null);
      const isQr = UUID_REGEX.test(target);
      await api.transferMoney(token, {
        ...(isQr ? { qrToken: target } : { recipientHandle: target }),
        amountMinor: Math.round(parsed * 100),
        note: note.trim() || undefined,
      });
      setStatusMsg(`Sent NPR ${parsed.toFixed(2)} to ${target}`);
      setNote('');
      await loadWallet();
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={loadWallet} />
      }
    >
      <View style={styles.balanceCard}>
        <Text style={styles.balanceLabel}>Wallet Balance</Text>
        <Text style={styles.balanceValue}>
          {wallet ? wallet.balanceFormatted : 'NPR —'}
        </Text>
        <View style={styles.topUpRow}>
          <Pressable
            style={styles.topUpBtn}
            onPress={() => handleTopUp(500)}
            disabled={busy}
          >
            <Text style={styles.topUpBtnText}>+ NPR 500 (Sandbox)</Text>
          </Pressable>
          <Pressable
            style={styles.topUpBtn}
            onPress={() => handleTopUp(2000)}
            disabled={busy}
          >
            <Text style={styles.topUpBtnText}>+ NPR 2,000</Text>
          </Pressable>
        </View>
      </View>

      {statusMsg && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Send Money / QR Pay</Text>
        <TextInput
          style={styles.input}
          value={recipient}
          onChangeText={setRecipient}
          placeholder="Recipient @handle or QR UUID"
          autoCapitalize="none"
        />
        <TextInput
          style={styles.input}
          value={amountNpr}
          onChangeText={setAmountNpr}
          placeholder="Amount (NPR)"
          keyboardType="decimal-pad"
        />
        <TextInput
          style={styles.input}
          value={note}
          onChangeText={setNote}
          placeholder="Note (optional)"
        />
        <Pressable
          style={styles.payBtn}
          onPress={handleTransfer}
          disabled={busy}
        >
          <Text style={styles.payBtnText}>Transfer Instantly</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Immutable Ledger History</Text>
        {!wallet?.entries.length ? (
          <Text style={styles.empty}>No transactions yet. Try a sandbox top-up above.</Text>
        ) : (
          wallet.entries.map((entry) => {
            const isCredit = entry.amountMinor > 0;
            return (
              <View key={entry.entryId} style={styles.txRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.txType}>{entry.referenceType}</Text>
                  <Text style={styles.txDate}>
                    {new Date(entry.createdAt).toLocaleString()}
                  </Text>
                </View>
                <Text style={[styles.txAmt, isCredit ? styles.credit : styles.debit]}>
                  {isCredit ? '+' : '-'}NPR {(Math.abs(entry.amountMinor) / 100).toFixed(2)}
                </Text>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  content: { padding: 14, gap: 12 },
  balanceCard: {
    backgroundColor: '#07C160',
    borderRadius: 14,
    padding: 20,
    gap: 8,
  },
  balanceLabel: { color: '#DDF7E8', fontSize: 13, fontWeight: '600' },
  balanceValue: { color: '#FFF', fontSize: 32, fontWeight: '700' },
  topUpRow: { flexDirection: 'row', gap: 10, marginTop: 8 },
  topUpBtn: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  topUpBtnText: { color: '#FFF', fontWeight: '600', fontSize: 13 },
  banner: {
    backgroundColor: '#EAF8F0',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#B8E9CE',
  },
  bannerText: { color: '#067A3C', fontWeight: '600', fontSize: 13 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#111' },
  input: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  payBtn: {
    backgroundColor: '#07C160',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  payBtnText: { color: '#FFF', fontWeight: '600', fontSize: 15 },
  empty: { color: '#888', fontSize: 13 },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#EEE',
  },
  txType: { fontSize: 14, fontWeight: '600', color: '#222' },
  txDate: { fontSize: 11, color: '#888', marginTop: 2 },
  txAmt: { fontSize: 15, fontWeight: '700' },
  credit: { color: '#07C160' },
  debit: { color: '#222' },
});