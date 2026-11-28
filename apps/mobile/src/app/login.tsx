import { useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../lib/api';
import { SPLASH_LOGO } from '../lib/brand';
import { useAuth } from '../context/auth-context';

export default function LoginScreen() {
  const { signIn } = useAuth();
  const [phone, setPhone] = useState('+9779800000001');
  const [code, setCode] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleRequestOtp = async () => {
    try {
      setBusy(true);
      const res = await api.requestOtp(phone.trim());
      setDevOtp(res.devOtp);
      setCode(res.devOtp); // Auto-fill in dev mode for fast testing
    } catch (e) {
      Alert.alert('OTP Error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    try {
      setBusy(true);
      const res = await api.verifyOtp({ phone: phone.trim(), code: code.trim() });
      await signIn(res.accessToken, res.user);
    } catch (e) {
      Alert.alert('Login Failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.card}>
        <Image
          source={SPLASH_LOGO}
          style={styles.logo}
          resizeMode="contain"
        />
        <Text style={styles.subtitle}>Sign in with your phone number</Text>

        <TextInput
          style={styles.input}
          value={phone}
          onChangeText={setPhone}
          placeholder="+9779800000001"
          keyboardType="phone-pad"
          autoCapitalize="none"
        />

        <Pressable style={styles.secondaryBtn} onPress={handleRequestOtp} disabled={busy}>
          <Text style={styles.secondaryBtnText}>
            {devOtp ? 'Resend OTP' : 'Get OTP Code'}
          </Text>
        </Pressable>

        {devOtp && (
          <>
            <Text style={styles.devBadge}>Dev OTP: {devOtp}</Text>
            <TextInput
              style={styles.input}
              value={code}
              onChangeText={setCode}
              placeholder="6-digit OTP"
              keyboardType="number-pad"
              maxLength={6}
            />
            <Pressable style={styles.primaryBtn} onPress={handleVerify} disabled={busy}>
              <Text style={styles.primaryBtnText}>Verify & Enter</Text>
            </Pressable>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 24, gap: 14, elevation: 2 },
  logo: { width: 120, height: 120, alignSelf: 'center', marginBottom: 4 },
  subtitle: { fontSize: 14, color: '#666', marginBottom: 4, textAlign: 'center' },
  input: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  primaryBtn: {
    backgroundColor: '#07C160',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFF', fontWeight: '600', fontSize: 16 },
  secondaryBtn: {
    backgroundColor: '#EAF8F0',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#07C160', fontWeight: '600', fontSize: 15 },
  devBadge: { color: '#07C160', fontSize: 13, fontWeight: '600' },
});