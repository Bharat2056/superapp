import { API_URL } from './config';
import { Platform } from 'react-native';

export interface UserProfile {
  id: string;
  phone: string;
  handle: string;
  display_name: string;
  avatar_url?: string | null;
  status_text?: string | null;
  qr_token: string;
  account_type: 'PERSONAL' | 'OFFICIAL';
}

export interface Conversation {
  id: string;
  type: 'DIRECT' | 'GROUP' | 'OFFICIAL';
  title: string | null;
  announcement: string | null;
  created_at: string;
  role: string;
  peer_name?: string | null;
  peer_handle?: string | null;
  last_message_body?: string | null;
  last_message_type?: string | null;
  last_message_at?: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  client_msg_id: string;
  msg_type: string;
  body: string | null;
  media_key?: string | null;
  media_url?: string | null;
  metadata?: Record<string, unknown>;
  recalled_at: string | null;
  created_at: string;
  sync_status?: 'PENDING' | 'SENT';
}

export interface WalletEntry {
  entryId: string;
  transactionId: string;
  amountMinor: number;
  referenceType: string;
  referenceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WalletSummary {
  accountId: string;
  currency: string;
  balanceMinor: number;
  balanceFormatted: string;
  entries: WalletEntry[];
}

export interface RedEnvelopeDetail {
  id: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  currency: string;
  totalAmountMinor: number;
  remainingAmountMinor: number;
  totalCount: number;
  remainingCount: number;
  greeting: string;
  status: 'OPEN' | 'CLAIMED' | 'EXPIRED';
  myClaim: { claimerId: string; amountMinor: number; claimedAt: string } | null;
  claims: Array<{
    claimerId: string;
    displayName: string;
    handle: string;
    amountMinor: number;
    claimedAt: string;
  }>;
}

export interface FriendItem {
  id: string;
  handle: string;
  display_name: string;
  qr_token: string;
}

export type MomentVisibility =
  | 'PUBLIC'
  | 'FRIENDS'
  | 'PRIVATE'
  | 'CUSTOM_ALLOW'
  | 'CUSTOM_BLOCK';

export interface MomentComment {
  id: string;
  moment_id: string;
  author_id: string;
  author_name: string;
  author_handle: string;
  body: string;
  created_at: string;
}

export interface MomentPost {
  id: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  content: string | null;
  media_keys: string[];
  media_urls: string[];
  visibility: MomentVisibility;
  created_at: string;
  likes_count: number;
  liked_by_me: boolean;
  comments: MomentComment[];
}

export interface GlobalSearchResults {
  users: Array<{
    id: string;
    handle: string;
    display_name: string;
    qr_token?: string;
  }>;
  moments: Array<{
    id: string;
    author_name: string;
    author_handle: string;
    content: string;
    visibility: string;
  }>;
  messages: Array<{
    id: string;
    conversation_id: string;
    body: string;
    created_at: string;
  }>;
}

export interface MiniProgramSummary {
  id: string;
  slug: string;
  name: string;
  icon: string;
  category: string;
  description: string;
  permissions: string[];
  merchant_handle: string;
}

export interface MiniProgramDetail extends MiniProgramSummary {
  merchant_user_id: string;
  htmlBundle: string;
}

export interface ChannelComment {
  id: string;
  video_id: string;
  author_id: string;
  author_name: string;
  author_handle: string;
  body: string;
  created_at: string;
}

export interface ChannelVideo {
  id: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  caption: string;
  video_key: string;
  video_url: string;
  duration_ms: number | null;
  views_count: number;
  created_at: string;
  likes_count: number;
  liked_by_me: boolean;
  comments: ChannelComment[];
}

export interface ChatDirectoryUser {
  id: string;
  handle: string;
  display_name: string;
  account_type?: string;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = Array.isArray(data?.message)
      ? data.message.join(', ')
      : data?.message;
    throw new Error(msg ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth & Friends
  requestOtp: (phone: string) =>
    request<{ sent: boolean; expiresInSeconds: number; devOtp: string }>(
      '/auth/otp/request',
      { method: 'POST', body: JSON.stringify({ phone }) },
    ),

  verifyOtp: (payload: {
    phone: string;
    code: string;
    handle?: string;
    displayName?: string;
  }) =>
    request<{ accessToken: string; user: UserProfile }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMe: (token: string) => request<UserProfile>('/auth/me', {}, token),

  addFriendByQr: (token: string, qrToken: string) =>
    request<{
      added: boolean;
      friend: { id: string; handle: string; display_name: string };
    }>(
      '/auth/friends/qr',
      { method: 'POST', body: JSON.stringify({ qrToken }) },
      token,
    ),

  listFriends: (token: string) => request<FriendItem[]>('/auth/friends', {}, token),

  // Chat & Translation
  listChatPeople: (token: string) =>
    request<ChatDirectoryUser[]>('/chat/people', {}, token),

  listConversations: (token: string) =>
    request<Conversation[]>('/chat/conversations', {}, token),

  createConversation: (
    token: string,
    payload: { type: 'DIRECT' | 'GROUP'; memberIds: string[]; title?: string },
  ) =>
    request<Conversation>(
      '/chat/conversations',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  getMessages: (token: string, conversationId: string, limit = 50) =>
    request<ChatMessage[]>(
      `/chat/conversations/${conversationId}/messages?limit=${limit}`,
      {},
      token,
    ),

  translateMessage: (
    token: string,
    messageId: string,
    targetLang: 'en' | 'ne' | 'zh' | 'es' | 'hi' = 'ne',
  ) =>
    request<{
      messageId: string;
      targetLang: string;
      translatedText: string;
      cached: boolean;
    }>(
      `/chat/messages/${messageId}/translate`,
      { method: 'POST', body: JSON.stringify({ targetLang }) },
      token,
    ),

  // Short-Video Channels
  getChannelsFeed: (token: string) =>
    request<ChannelVideo[]>('/channels/feed', {}, token),

  createChannelVideo: (
    token: string,
    payload: { caption?: string; videoKey: string; durationMs?: number },
  ) =>
    request<ChannelVideo>(
      '/channels/videos',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  toggleChannelLike: (token: string, videoId: string) =>
    request<{ liked: boolean }>(
      `/channels/videos/${videoId}/like`,
      { method: 'POST' },
      token,
    ),

  commentChannelVideo: (token: string, videoId: string, body: string) =>
    request<ChannelComment>(
      `/channels/videos/${videoId}/comments`,
      { method: 'POST', body: JSON.stringify({ body }) },
      token,
    ),

  // Mini Programs
  listMiniPrograms: (token: string) =>
    request<MiniProgramSummary[]>('/mini-programs', {}, token),

  getMiniProgram: (token: string, slug: string) =>
    request<MiniProgramDetail>(`/mini-programs/${slug}`, {}, token),

  payMiniProgram: (
    token: string,
    slug: string,
    payload: {
      amountMinor: number;
      orderId: string;
      description: string;
      idempotencyKey?: string;
    },
  ) =>
    request<{
      transactionId: string;
      duplicate: boolean;
      balanceMinor: number;
      currency: string;
    }>(
      `/mini-programs/${slug}/pay`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  // Ledger & Payments
  getWallet: (token: string) => request<WalletSummary>('/ledger/wallet', {}, token),

  topUpWallet: (token: string, amountMinor: number) =>
    request<{ balanceMinor: number }>(
      '/ledger/topup',
      { method: 'POST', body: JSON.stringify({ amountMinor }) },
      token,
    ),

  transferMoney: (
    token: string,
    payload: {
      recipientHandle?: string;
      qrToken?: string;
      amountMinor: number;
      note?: string;
    },
  ) =>
    request<{ balanceMinor: number }>(
      '/ledger/transfer',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  createRedEnvelope: (
    token: string,
    payload: {
      conversationId: string;
      totalAmountMinor: number;
      totalCount: number;
      greeting?: string;
    },
  ) =>
    request<{ balanceMinor: number; message: ChatMessage }>(
      '/ledger/red-envelopes',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  claimRedEnvelope: (token: string, envelopeId: string) =>
    request<{
      claimedAmountMinor: number;
      currency: string;
      remainingCount: number;
      status: string;
    }>(`/ledger/red-envelopes/${envelopeId}/claim`, { method: 'POST' }, token),

  getRedEnvelope: (token: string, envelopeId: string) =>
    request<RedEnvelopeDetail>(`/ledger/red-envelopes/${envelopeId}`, {}, token),

  // S3 Media Pre-Signed Upload (reliable binary XHR for Android, iOS & Web)
  presignUpload: (
    token: string,
    payload: {
      folder: 'moments' | 'chat' | 'avatars' | 'channels';
      filename: string;
      contentType: string;
    },
  ) =>
    request<{ key: string; uploadUrl: string; downloadUrl: string }>(
      '/media/presign-upload',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  uploadFileToS3: async (
    token: string,
    file: { uri: string; filename: string; contentType: string },
    folder: 'moments' | 'chat' | 'avatars' | 'channels' = 'moments',
  ) => {
    const presign = await api.presignUpload(token, {
      folder,
      filename: file.filename,
      contentType: file.contentType,
    });

    if (Platform.OS === 'web') {
      const localRes = await fetch(file.uri);
      if (!localRes.ok) {
        throw new Error(`Failed to read local file (${localRes.status})`);
      }
      const blob = await localRes.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Selected file is empty');
      }
      const putRes = await fetch(presign.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.contentType },
        body: blob,
      });
      if (!putRes.ok) {
        throw new Error(`S3 upload failed (${putRes.status})`);
      }
      return presign;
    }

    // Native Android / iOS: read real bytes via expo-file-system (handles Expo Go %2540 cache paths)
    const { File } = await import('expo-file-system');
    const { fetch: expoFetch } = await import('expo/fetch');

    const localFile = new File(file.uri);
    const bytes = await localFile.bytes();
    if (!bytes || bytes.byteLength === 0) {
      throw new Error(`Selected file is empty or unreadable: ${file.uri}`);
    }

    const putRes = await expoFetch(presign.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.contentType },
      body: bytes,
    });

    if (!putRes.ok) {
      throw new Error(`S3 upload failed (${putRes.status})`);
    }
    return presign;
  },

  // Moments Feed
  getMomentsFeed: (token: string) => request<MomentPost[]>('/moments/feed', {}, token),

  createMoment: (
    token: string,
    payload: {
      content?: string;
      mediaKeys?: string[];
      visibility: MomentVisibility;
      targetUserIds?: string[];
    },
  ) =>
    request<MomentPost>(
      '/moments',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  toggleMomentLike: (token: string, momentId: string) =>
    request<{ liked: boolean }>(`/moments/${momentId}/like`, { method: 'POST' }, token),

  commentMoment: (token: string, momentId: string, body: string) =>
    request<MomentComment>(
      `/moments/${momentId}/comments`,
      { method: 'POST', body: JSON.stringify({ body }) },
      token,
    ),

  // Elasticsearch Global Search
  globalSearch: (
    token: string,
    q: string,
    type: 'all' | 'users' | 'moments' | 'messages' = 'all',
  ) =>
    request<GlobalSearchResults>(
      `/search?q=${encodeURIComponent(q)}&type=${type}`,
      {},
      token,
    ),

  reindexSearch: (token: string) =>
    request<{ indexed: { users: number; moments: number; messages: number } }>(
      '/search/reindex',
      { method: 'POST' },
      token,
    ),
};