import React, { createContext, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { api, type UserProfile } from '../lib/api';
import { connectChatSocket, disconnectChatSocket } from '../lib/socket';

const TOKEN_KEY = 'superapp_jwt';

async function getStoredToken() {
  if (Platform.OS === 'web') return localStorage.getItem(TOKEN_KEY);
  return SecureStore.getItemAsync(TOKEN_KEY);
}

async function setStoredToken(token: string) {
  if (Platform.OS === 'web') {
    localStorage.setItem(TOKEN_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

async function clearStoredToken() {
  if (Platform.OS === 'web') {
    localStorage.removeItem(TOKEN_KEY);
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

interface AuthContextValue {
  token: string | null;
  user: UserProfile | null;
  loading: boolean;
  signIn: (token: string, user: UserProfile) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const saved = await getStoredToken();
        if (saved) {
          const profile = await api.getMe(saved);
          setToken(saved);
          setUser(profile);
          connectChatSocket(saved);
        }
      } catch {
        await clearStoredToken();
      } finally {
        setLoading(false);
      }
    })();

    return () => disconnectChatSocket();
  }, []);

  const signIn = async (newToken: string, newUser: UserProfile) => {
    await setStoredToken(newToken);
    setToken(newToken);
    setUser(newUser);
    connectChatSocket(newToken);
  };

  const signOut = async () => {
    disconnectChatSocket();
    await clearStoredToken();
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ token, user, loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}