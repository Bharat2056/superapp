import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';
import type { ChatMessage } from './api';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase | null> {
  if (Platform.OS === 'web') return null;

  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('superapp.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS cached_messages (
          client_msg_id TEXT PRIMARY KEY,
          server_id TEXT,
          conversation_id TEXT NOT NULL,
          sender_id TEXT NOT NULL,
          msg_type TEXT NOT NULL,
          body TEXT,
          recalled_at TEXT,
          created_at TEXT NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'SENT'
        );
        CREATE INDEX IF NOT EXISTS idx_cached_msgs_convo
          ON cached_messages (conversation_id, created_at ASC);
      `);
      return db;
    })();
  }

  return dbPromise;
}

export async function getCachedMessages(conversationId: string): Promise<ChatMessage[]> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db.getAllAsync<{
    client_msg_id: string;
    server_id: string | null;
    conversation_id: string;
    sender_id: string;
    msg_type: string;
    body: string | null;
    recalled_at: string | null;
    created_at: string;
    sync_status: 'PENDING' | 'SENT';
  }>(
    `SELECT * FROM cached_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
    [conversationId],
  );

  return rows.map((r) => ({
    id: r.server_id ?? r.client_msg_id,
    client_msg_id: r.client_msg_id,
    conversation_id: r.conversation_id,
    sender_id: r.sender_id,
    msg_type: r.msg_type,
    body: r.body,
    recalled_at: r.recalled_at,
    created_at: r.created_at,
    sync_status: r.sync_status,
  }));
}

export async function upsertCachedMessage(msg: ChatMessage, syncStatus: 'PENDING' | 'SENT' = 'SENT') {
  const db = await getDb();
  if (!db) return;

  await db.runAsync(
    `INSERT INTO cached_messages
       (client_msg_id, server_id, conversation_id, sender_id, msg_type, body, recalled_at, created_at, sync_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_msg_id) DO UPDATE SET
       server_id = COALESCE(excluded.server_id, cached_messages.server_id),
       body = excluded.body,
       recalled_at = excluded.recalled_at,
       created_at = excluded.created_at,
       sync_status = excluded.sync_status`,
    [
      msg.client_msg_id,
      syncStatus === 'SENT' ? msg.id : null,
      msg.conversation_id,
      msg.sender_id,
      msg.msg_type,
      msg.body,
      msg.recalled_at,
      msg.created_at,
      syncStatus,
    ],
  );
}

export async function markCachedMessageRecalled(serverId: string, recalledAt: string) {
  const db = await getDb();
  if (!db) return;

  await db.runAsync(
    `UPDATE cached_messages SET recalled_at = ?, body = NULL WHERE server_id = ?`,
    [recalledAt, serverId],
  );
}