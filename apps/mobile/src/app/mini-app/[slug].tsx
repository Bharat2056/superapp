import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api, type MiniProgramDetail } from '../../lib/api';
import { APP_NAME } from '../../lib/brand';
import { useAuth } from '../../context/auth-context';
import { MiniAppHost } from '../../components/MiniAppHost';
import type { BridgeRequest } from '../../lib/mini-app-bridge';

interface PendingPayment {
  amountMinor: number;
  orderId: string;
  description: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export default function MiniAppScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { token, user } = useAuth();
  const [miniApp, setMiniApp] = useState<MiniProgramDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingPay, setPendingPay] = useState<PendingPayment | null>(null);
  const [payBusy, setPayBusy] = useState(false);

  useEffect(() => {
    if (!token || !slug) return;
    api
      .getMiniProgram(token, slug)
      .then(setMiniApp)
      .catch((e) => setError((e as Error).message));
  }, [token, slug]);

  const handleBridgeRequest = useCallback(
    async (req: BridgeRequest): Promise<unknown> => {
      if (!token || !user || !miniApp) {
        throw new Error(`${APP_NAME} session not ready`);
      }

      if (req.method === 'getAuthUser') {
        if (!miniApp.permissions.includes('AUTH_PROFILE')) {
          throw new Error('Permission AUTH_PROFILE denied');
        }
        return {
          id: user.id,
          handle: user.handle,
          displayName: user.display_name,
        };
      }

      if (req.method === 'getWalletBalance') {
        if (!miniApp.permissions.includes('WALLET_BALANCE')) {
          throw new Error('Permission WALLET_BALANCE denied');
        }
        const wallet = await api.getWallet(token);
        return {
          currency: wallet.currency,
          balanceMinor: wallet.balanceMinor,
          balanceFormatted: wallet.balanceFormatted,
        };
      }

      if (req.method === 'requestPayment') {
        if (!miniApp.permissions.includes('PAYMENT')) {
          throw new Error('Permission PAYMENT denied');
        }
        const amountMinor = Number(req.payload?.amountMinor);
        const orderId = String(req.payload?.orderId ?? '');
        const description = String(req.payload?.description ?? 'Mini App Order');

        if (!amountMinor || amountMinor <= 0 || !orderId) {
          throw new Error('Invalid payment request payload');
        }

        return new Promise((resolve, reject) => {
          setPendingPay({ amountMinor, orderId, description, resolve, reject });
        });
      }

      throw new Error(`Unsupported bridge method: ${req.method}`);
    },
    [token, user, miniApp],
  );

  const confirmPayment = async () => {
    if (!pendingPay || !token || !miniApp || payBusy) return;
    try {
      setPayBusy(true);
      const res = await api.payMiniProgram(token, miniApp.slug, {
        amountMinor: pendingPay.amountMinor,
        orderId: pendingPay.orderId,
        description: pendingPay.description,
      });
      pendingPay.resolve(res);
      setPendingPay(null);
    } catch (e) {
      pendingPay.reject(e as Error);
      setPendingPay(null);
    } finally {
      setPayBusy(false);
    }
  };

  const cancelPayment = () => {
    if (!pendingPay) return;
    pendingPay.reject(new Error('Payment cancelled by user'));
    setPendingPay(null);
  };

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: miniApp?.name ?? 'Mini Program',
          headerStyle: { backgroundColor: '#EDEDED' },
          headerShadowVisible: false,
        }}
      />

      {error ? (
        <View style={styles.center}>
          <Text style={styles.errText}>{error}</Text>
        </View>
      ) : !miniApp ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#07C160" />
          <Text style={styles.loadingText}>Launching Mini Program…</Text>
        </View>
      ) : (
        <MiniAppHost
          html={miniApp.htmlBundle}
          onBridgeRequest={handleBridgeRequest}
        />
      )}

      {/* Host-Owned Payment Confirmation Sheet */}
      <Modal visible={!!pendingPay} transparent animationType="fade">
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.badgeRow}>
              <Ionicons name="shield-checkmark" size={14} color="#07C160" />
              <Text style={styles.sheetBadge}>
                {APP_NAME.toUpperCase()} PAY · VERIFIED
              </Text>
            </View>
            <Text style={styles.sheetMerchant}>{miniApp?.name}</Text>
            <Text style={styles.sheetDesc}>{pendingPay?.description}</Text>
            <Text style={styles.sheetAmt}>
              NPR {pendingPay ? (pendingPay.amountMinor / 100).toFixed(2) : '0.00'}
            </Text>
            <Text style={styles.sheetNote}>
              Debits your {APP_NAME} wallet directly. Mini App never sees your credentials.
            </Text>

            <View style={styles.sheetActions}>
              <Pressable
                style={styles.cancelBtn}
                onPress={cancelPayment}
                disabled={payBusy}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.confirmBtn}
                onPress={confirmPayment}
                disabled={payBusy}
              >
                <Text style={styles.confirmText}>
                  {payBusy ? 'Processing…' : 'Confirm & Pay'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F6F8' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  loadingText: { color: '#666', fontSize: 13 },
  errText: { color: '#D32F2F', fontSize: 14 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  sheet: { backgroundColor: '#FFF', borderRadius: 16, padding: 20, gap: 8 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sheetBadge: { fontSize: 11, fontWeight: '700', color: '#07C160', letterSpacing: 0.8 },
  sheetMerchant: { fontSize: 20, fontWeight: '700', color: '#111' },
  sheetDesc: { fontSize: 14, color: '#555' },
  sheetAmt: { fontSize: 30, fontWeight: '800', color: '#111', marginVertical: 6 },
  sheetNote: { fontSize: 11, color: '#888', lineHeight: 16 },
  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#EEE',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  cancelText: { color: '#333', fontWeight: '600' },
  confirmBtn: {
    flex: 1.5,
    backgroundColor: '#07C160',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  confirmText: { color: '#FFF', fontWeight: '700' },
});