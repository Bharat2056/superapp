import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from 'expo-camera';
import { api } from '../lib/api';
import { useAuth } from '../context/auth-context';

export default function ScanScreen() {
  const { token } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();

  const [torch, setTorch] = useState(false);
  const [scannedValue, setScannedValue] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInput, setManualInput] = useState('');

  // QR Pay inline state
  const [payMode, setPayMode] = useState(false);
  const [payAmountNpr, setPayAmountNpr] = useState('100');
  const [payNote, setPayNote] = useState('QR Pay');
  const [busy, setBusy] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const handleBarCodeScanned = (result: BarcodeScanningResult) => {
    if (scannedValue || !result.data) return;
    setActionErr(null);
    setActionSuccess(null);
    setPayMode(false);
    setScannedValue(result.data.trim());
  };

  const resetScanner = () => {
    setScannedValue(null);
    setPayMode(false);
    setActionErr(null);
    setActionSuccess(null);
  };

  const handleAddFriend = async () => {
    if (!token || !scannedValue || busy) return;
    try {
      setBusy(true);
      setActionErr(null);
      const res = await api.addFriendByQr(token, scannedValue);
      const convo = await api.createConversation(token, {
        type: 'DIRECT',
        memberIds: [res.friend.id],
        title: res.friend.display_name,
      });
      resetScanner();
      router.replace({
        pathname: '/chat/[id]',
        params: { id: convo.id, title: res.friend.display_name },
      });
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleQrPay = async () => {
    if (!token || !scannedValue || busy) return;
    const npr = Number(payAmountNpr);
    if (!npr || npr <= 0) {
      setActionErr('Enter a valid amount in NPR');
      return;
    }
    try {
      setBusy(true);
      setActionErr(null);
      const res = await api.transferMoney(token, {
        qrToken: scannedValue,
        amountMinor: Math.round(npr * 100),
        note: payNote.trim() || 'QR Pay',
      });
      const msg = `Paid NPR ${npr.toFixed(2)}. New balance: NPR ${(res.balanceMinor / 100).toFixed(2)}`;
      setActionSuccess(msg);
      if (Platform.OS !== 'web') {
        Alert.alert('Payment Successful', msg, [
          { text: 'Done', onPress: () => router.back() },
        ]);
      }
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitManual = () => {
    const val = manualInput.trim();
    if (!val) return;
    setManualOpen(false);
    setManualInput('');
    setActionErr(null);
    setActionSuccess(null);
    setPayMode(false);
    setScannedValue(val);
  };

  // Web fallback (desktop browsers rarely support native barcode scanning cleanly)
  if (Platform.OS === 'web') {
    return (
      <View style={styles.permissionScreen}>
        <Stack.Screen options={{ headerShown: false }} />
        <Ionicons name="scan-outline" size={52} color="#07C160" />
        <Text style={styles.permTitle}>QR Scanner</Text>
        <Text style={styles.permSub}>
          Live camera scanning runs natively on Android & iOS. Paste a QR token below to test on web:
        </Text>
        <TextInput
          style={styles.webInput}
          value={manualInput}
          onChangeText={setManualInput}
          placeholder="Paste friend's QR UUID"
          placeholderTextColor="#888"
          autoCapitalize="none"
        />
        <View style={styles.permActions}>
          <Pressable style={styles.ghostBtn} onPress={() => router.back()}>
            <Text style={styles.ghostText}>Back</Text>
          </Pressable>
          <Pressable style={styles.greenBtn} onPress={submitManual}>
            <Text style={styles.greenBtnText}>Continue</Text>
          </Pressable>
        </View>
        {renderResultModal()}
      </View>
    );
  }

  // Loading camera permission state
  if (!permission) {
    return (
      <View style={styles.permissionScreen}>
        <Stack.Screen options={{ headerShown: false }} />
        <ActivityIndicator size="large" color="#07C160" />
      </View>
    );
  }

  // Request camera permission
  if (!permission.granted) {
    return (
      <View style={styles.permissionScreen}>
        <Stack.Screen options={{ headerShown: false }} />
        <Ionicons name="camera-outline" size={52} color="#07C160" />
        <Text style={styles.permTitle}>Camera Access Needed</Text>
        <Text style={styles.permSub}>
          Allow camera access to scan QR codes for adding friends and making instant QR payments.
        </Text>
        <View style={styles.permActions}>
          <Pressable style={styles.ghostBtn} onPress={() => router.back()}>
            <Text style={styles.ghostText}>Cancel</Text>
          </Pressable>
          <Pressable style={styles.greenBtn} onPress={requestPermission}>
            <Text style={styles.greenBtnText}>Allow Camera</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  function renderResultModal() {
    return (
      <Modal visible={!!scannedValue} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <View style={styles.badgeRow}>
                <Ionicons name="qr-code" size={20} color="#07C160" />
                <Text style={styles.sheetTitle}>QR Code Scanned</Text>
              </View>
              <Pressable onPress={resetScanner}>
                <Ionicons name="close" size={22} color="#555" />
              </Pressable>
            </View>

            <View style={styles.tokenBox}>
              <Text style={styles.tokenText} numberOfLines={2} selectable>
                {scannedValue}
              </Text>
            </View>

            {actionErr && <Text style={styles.errText}>{actionErr}</Text>}
            {actionSuccess && <Text style={styles.okText}>{actionSuccess}</Text>}

            {payMode ? (
              <View style={styles.payBox}>
                <TextInput
                  style={styles.modalInput}
                  value={payAmountNpr}
                  onChangeText={setPayAmountNpr}
                  placeholder="Amount (NPR)"
                  keyboardType="decimal-pad"
                />
                <TextInput
                  style={styles.modalInput}
                  value={payNote}
                  onChangeText={setPayNote}
                  placeholder="Payment note"
                />
                <View style={styles.sheetRow}>
                  <Pressable
                    style={styles.cancelBtn}
                    onPress={() => setPayMode(false)}
                    disabled={busy}
                  >
                    <Text style={styles.cancelText}>Back</Text>
                  </Pressable>
                  <Pressable
                    style={styles.greenBtn}
                    onPress={handleQrPay}
                    disabled={busy}
                  >
                    <Text style={styles.greenBtnText}>
                      {busy ? 'Paying…' : `Pay NPR ${payAmountNpr}`}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.actionStack}>
                <Pressable
                  style={styles.primaryAction}
                  onPress={handleAddFriend}
                  disabled={busy}
                >
                  <Ionicons name="person-add-outline" size={20} color="#FFF" />
                  <Text style={styles.greenBtnText}>
                    {busy ? 'Connecting…' : 'Add Friend & Start Chat'}
                  </Text>
                </Pressable>

                <Pressable
                  style={styles.secondaryAction}
                  onPress={() => {
                    setActionErr(null);
                    setPayMode(true);
                  }}
                  disabled={busy}
                >
                  <Ionicons name="wallet-outline" size={20} color="#07C160" />
                  <Text style={styles.secondaryActionText}>Pay via QR</Text>
                </Pressable>

                <Pressable style={styles.scanAgainBtn} onPress={resetScanner}>
                  <Text style={styles.scanAgainText}>Scan Another Code</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />

      <CameraView
        style={styles.camera}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={scannedValue ? undefined : handleBarCodeScanned}
      />

      {/* Full-Screen WeChat Viewfinder Overlay */}
      <View style={styles.overlay} pointerEvents="box-none">
        {/* Top Bar */}
        <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
          <Pressable style={styles.roundBtn} onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={24} color="#FFF" />
          </Pressable>
          <Text style={styles.topTitle}>Scan</Text>
          <Pressable
            style={styles.roundBtn}
            onPress={() => setTorch((v) => !v)}
          >
            <Ionicons
              name={torch ? 'flashlight' : 'flashlight-outline'}
              size={21}
              color={torch ? '#07C160' : '#FFF'}
            />
          </Pressable>
        </View>

        {/* Center Framing Box */}
        <View style={styles.frameArea}>
          <View style={styles.frameBox}>
            <View style={[styles.corner, styles.tl]} />
            <View style={[styles.corner, styles.tr]} />
            <View style={[styles.corner, styles.bl]} />
            <View style={[styles.corner, styles.br]} />
          </View>
          <Text style={styles.hintText}>
            Align QR code within the frame to add friends or pay
          </Text>
        </View>

        {/* Bottom Controls */}
        <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 24 }]}>
          <Pressable
            style={styles.bottomAction}
            onPress={() => setManualOpen(true)}
          >
            <View style={styles.bottomCircle}>
              <Ionicons name="keypad-outline" size={22} color="#FFF" />
            </View>
            <Text style={styles.bottomLabel}>Enter Token</Text>
          </Pressable>

          <Pressable
            style={styles.bottomAction}
            onPress={() => router.push('/me')}
          >
            <View style={styles.bottomCircle}>
              <Ionicons name="qr-code-outline" size={22} color="#FFF" />
            </View>
            <Text style={styles.bottomLabel}>My QR Code</Text>
          </Pressable>
        </View>
      </View>

      {/* Manual Token Fallback Modal */}
      <Modal visible={manualOpen} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Enter QR Token</Text>
            <TextInput
              style={styles.modalInput}
              value={manualInput}
              onChangeText={setManualInput}
              placeholder="Paste QR UUID"
              placeholderTextColor="#999"
              autoCapitalize="none"
            />
            <View style={styles.sheetRow}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setManualOpen(false)}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.greenBtn} onPress={submitManual}>
                <Text style={styles.greenBtnText}>Continue</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {renderResultModal()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  camera: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  overlay: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  topTitle: { color: '#FFF', fontSize: 17, fontWeight: '600' },
  roundBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frameArea: { alignItems: 'center', gap: 18 },
  frameBox: {
    width: 244,
    height: 244,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: '#07C160',
  },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 6 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 6 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 6 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 6 },
  hintText: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  bottomBar: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  bottomAction: { alignItems: 'center', gap: 8 },
  bottomCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomLabel: { color: '#FFF', fontSize: 12 },
  permissionScreen: {
    flex: 1,
    backgroundColor: '#11161D',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 28,
    gap: 14,
  },
  permTitle: { color: '#FFF', fontSize: 20, fontWeight: '700' },
  permSub: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  permActions: { flexDirection: 'row', gap: 12, marginTop: 8, width: '100%' },
  webInput: {
    width: '100%',
    backgroundColor: '#1F2937',
    color: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  ghostBtn: {
    flex: 1,
    backgroundColor: '#2D3748',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  ghostText: { color: '#FFF', fontWeight: '600', fontSize: 14 },
  greenBtn: {
    flex: 1,
    backgroundColor: '#07C160',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  greenBtnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    gap: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: '#191919' },
  tokenBox: {
    backgroundColor: '#F5F5F5',
    borderRadius: 8,
    padding: 12,
  },
  tokenText: {
    fontSize: 13,
    color: '#333',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  actionStack: { gap: 10 },
  primaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#07C160',
    borderRadius: 10,
    paddingVertical: 13,
  },
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#EAF8F0',
    borderRadius: 10,
    paddingVertical: 13,
  },
  secondaryActionText: { color: '#07C160', fontWeight: '700', fontSize: 14 },
  scanAgainBtn: { alignItems: 'center', paddingVertical: 6 },
  scanAgainText: { color: '#777', fontSize: 13, fontWeight: '600' },
  payBox: { gap: 10 },
  modalInput: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  sheetRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#EEE',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelText: { color: '#333', fontWeight: '600' },
  errText: { color: '#D32F2F', fontSize: 13 },
  okText: { color: '#067A3C', fontSize: 13, fontWeight: '600' },
});