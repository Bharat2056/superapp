import type { ChatMessage } from './api';

const storageKey = (conversationId: string) => `superapp_msgs_${conversationId}`;

function readList(conversationId: string): ChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(conversationId));
    return raw ? (JSON.parse(raw) as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

function writeList(conversationId: string, list: ChatMessage[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(conversationId), JSON.stringify(list));
  } catch {
    // Ignore storage quota errors in dev
  }
}

export async function getCachedMessages(conversationId: string): Promise<ChatMessage[]> {
  return readList(conversationId);
}

export async function upsertCachedMessage(
  msg: ChatMessage,
  syncStatus: 'PENDING' | 'SENT' = 'SENT',
) {
  const list = readList(msg.conversation_id);
  const entry: ChatMessage = { ...msg, sync_status: syncStatus };
  const idx = list.findIndex((m) => m.client_msg_id === msg.client_msg_id);
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  writeList(msg.conversation_id, list);
}

export async function markCachedMessageRecalled(serverId: string, recalledAt: string) {
  if (typeof window === 'undefined') return;
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (!key?.startsWith('superapp_msgs_')) continue;
    const raw = window.localStorage.getItem(key);
    if (!raw) continue;
    const list = JSON.parse(raw) as ChatMessage[];
    let changed = false;
    const updated = list.map((m) => {
      if (m.id === serverId) {
        changed = true;
        return { ...m, body: null, recalled_at: recalledAt };
      }
      return m;
    });
    if (changed) {
      window.localStorage.setItem(key, JSON.stringify(updated));
    }
  }
}