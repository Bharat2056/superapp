import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/infra.module.js';
import { MediaService } from '../media/media.service.js';
import { SearchService } from '../search/search.service.js';

const DEV_PHRASEBOOK: Record<string, Record<string, string>> = {
  ne: {
    hello: 'नमस्ते',
    hi: 'नमस्ते',
    'how are you': 'तपाईंलाई कस्तो छ?',
    'thank you': 'धन्यवाद',
    'good morning': 'शुभ प्रभात',
    'best wishes!': 'हार्दिक शुभकामना!',
  },
  zh: {
    hello: '你好',
    hi: '你好',
    'how are you': '你好吗？',
    'thank you': '谢谢',
    'good morning': '早上好',
    'best wishes!': '恭喜发财！',
  },
  es: {
    hello: 'Hola',
    hi: 'Hola',
    'how are you': '¿Cómo estás?',
    'thank you': 'Gracias',
    'good morning': 'Buenos días',
  },
  en: {
    नमस्ते: 'Hello',
    धन्यवाद: 'Thank you',
    你好: 'Hello',
    谢谢: 'Thank you',
    hola: 'Hello',
  },
};

@Injectable()
export class ChatService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly mediaService: MediaService,
    private readonly searchService: SearchService,
  ) {}

  async createConversation(input: {
    creatorId: string;
    type: 'DIRECT' | 'GROUP';
    memberIds: string[];
    title?: string;
  }) {
    const uniqueMembers = Array.from(new Set([input.creatorId, ...input.memberIds]));

    // Reuse existing 1-to-1 DIRECT chat between the same two users
    if (input.type === 'DIRECT' && uniqueMembers.length === 2) {
      const existing = await this.pool.query(
        `SELECT c.*
         FROM conversations c
         JOIN conversation_members m1
           ON m1.conversation_id = c.id AND m1.user_id = $1
         JOIN conversation_members m2
           ON m2.conversation_id = c.id AND m2.user_id = $2
         WHERE c.type = 'DIRECT'
         LIMIT 1`,
        [uniqueMembers[0], uniqueMembers[1]],
      );
      if (existing.rows[0]) {
        return { ...existing.rows[0], memberIds: uniqueMembers };
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const convoRes = await client.query(
        `INSERT INTO conversations (type, title, created_by)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [input.type, input.title ?? null, input.creatorId],
      );
      const conversation = convoRes.rows[0];

      for (const memberId of uniqueMembers) {
        const role = memberId === input.creatorId ? 'OWNER' : 'MEMBER';
        await client.query(
          `INSERT INTO conversation_members (conversation_id, user_id, role)
           VALUES ($1, $2, $3)`,
          [conversation.id, memberId, role],
        );
      }

      await client.query('COMMIT');
      return { ...conversation, memberIds: uniqueMembers };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getUserConversationIds(userId: string): Promise<string[]> {
    const res = await this.pool.query(
      'SELECT conversation_id FROM conversation_members WHERE user_id = $1',
      [userId],
    );
    return res.rows.map((r: { conversation_id: string }) => r.conversation_id);
  }

  async listDirectory(currentUserId: string) {
    const res = await this.pool.query(
      `SELECT id, handle, display_name, account_type
       FROM public.users
       WHERE id <> $1
       ORDER BY
         CASE WHEN account_type = 'OFFICIAL' THEN 1 ELSE 0 END,
         display_name ASC`,
      [currentUserId],
    );
    return res.rows;
  }

  async listConversations(userId: string) {
    const res = await this.pool.query(
      `SELECT
         c.id,
         c.type,
         c.title,
         c.announcement,
         c.created_at,
         cm.role,
         peer.display_name AS peer_name,
         peer.handle AS peer_handle,
         CASE
           WHEN lm.recalled_at IS NOT NULL THEN 'Message recalled'
           ELSE lm.body
         END AS last_message_body,
         lm.msg_type AS last_message_type,
         lm.created_at AS last_message_at
       FROM conversations c
       JOIN conversation_members cm
         ON cm.conversation_id = c.id AND cm.user_id = $1
       LEFT JOIN LATERAL (
         SELECT u.display_name, u.handle
         FROM conversation_members cm2
         JOIN public.users u ON u.id = cm2.user_id
         WHERE cm2.conversation_id = c.id AND cm2.user_id <> $1
         LIMIT 1
       ) peer ON c.type = 'DIRECT'
       LEFT JOIN LATERAL (
         SELECT m.body, m.msg_type, m.recalled_at, m.created_at
         FROM messages m
         WHERE m.conversation_id = c.id
         ORDER BY m.id DESC
         LIMIT 1
       ) lm ON TRUE
       ORDER BY COALESCE(lm.created_at, c.created_at) DESC`,
      [userId],
    );
    return res.rows;
  }

  async assertMember(userId: string, conversationId: string) {
    const res = await this.pool.query(
      'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, userId],
    );
    if (!res.rows[0]) {
      throw new ForbiddenException('Not a member of this conversation');
    }
  }

  async getMessages(userId: string, conversationId: string, limit = 50) {
    await this.assertMember(userId, conversationId);
    const res = await this.pool.query(
      `SELECT id, conversation_id, sender_id, client_msg_id, msg_type,
              body, media_key, metadata, recalled_at, created_at
       FROM messages
       WHERE conversation_id = $1
       ORDER BY id DESC
       LIMIT $2`,
      [conversationId, Math.min(limit, 100)],
    );

    const rows = res.rows.reverse();
    return Promise.all(
      rows.map(async (m) => ({
        ...m,
        media_url: m.media_key
          ? await this.mediaService.getSignedDownloadUrl(m.media_key)
          : null,
      })),
    );
  }

  async saveMessage(input: {
    senderId: string;
    conversationId: string;
    clientMsgId: string;
    msgType: string;
    body?: string;
    mediaKey?: string;
    metadata?: Record<string, unknown>;
  }) {
    await this.assertMember(input.senderId, input.conversationId);

    const res = await this.pool.query(
      `INSERT INTO messages (conversation_id, sender_id, client_msg_id, msg_type, body, media_key, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (sender_id, client_msg_id)
       DO UPDATE SET client_msg_id = EXCLUDED.client_msg_id
       RETURNING *`,
      [
        input.conversationId,
        input.senderId,
        input.clientMsgId,
        input.msgType,
        input.body ?? null,
        input.mediaKey ?? null,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    const saved = res.rows[0];

    if (saved.body && saved.msg_type === 'TEXT') {
      this.searchService
        .indexMessage({
          id: saved.id,
          conversation_id: saved.conversation_id,
          sender_id: saved.sender_id,
          body: saved.body,
          created_at: new Date(saved.created_at).toISOString(),
        })
        .catch(() => {});
    }

    return {
      ...saved,
      media_url: saved.media_key
        ? await this.mediaService.getSignedDownloadUrl(saved.media_key)
        : null,
    };
  }

  async recallMessage(userId: string, messageId: string) {
    const res = await this.pool.query(
      `UPDATE messages
       SET recalled_at = NOW(), body = NULL, media_key = NULL
       WHERE id = $1 AND sender_id = $2 AND recalled_at IS NULL
       RETURNING id, conversation_id, recalled_at`,
      [messageId, userId],
    );
    const recalled = res.rows[0] ?? null;
    if (recalled) {
      this.searchService.deleteMessageFromIndex(recalled.id).catch(() => {});
    }
    return recalled;
  }

  async translateMessage(userId: string, messageId: string, targetLang: string) {
    const lang = targetLang.toLowerCase().trim();
    const msgRes = await this.pool.query(
      'SELECT id, conversation_id, body, recalled_at FROM messages WHERE id = $1',
      [messageId],
    );
    const msg = msgRes.rows[0];
    if (!msg) throw new NotFoundException('Message not found');
    await this.assertMember(userId, msg.conversation_id);

    if (msg.recalled_at || !msg.body) {
      throw new BadRequestException('Message has no translatable text');
    }

    // 1. Check PostgreSQL translation cache first
    const cached = await this.pool.query<{ translated_text: string }>(
      `SELECT translated_text FROM message_translations
       WHERE message_id = $1 AND target_lang = $2`,
      [messageId, lang],
    );
    if (cached.rows[0]) {
      return {
        messageId,
        targetLang: lang,
        translatedText: cached.rows[0].translated_text,
        cached: true,
      };
    }

    // 2. Translate via external API if TRANSLATE_API_URL is set, otherwise local dev translator
    const translatedText = await this.performTranslation(msg.body as string, lang);

    // 3. Persist to message_translations cache
    await this.pool.query(
      `INSERT INTO message_translations (message_id, target_lang, translated_text)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id, target_lang) DO NOTHING`,
      [messageId, lang, translatedText],
    );

    return {
      messageId,
      targetLang: lang,
      translatedText,
      cached: false,
    };
  }

  private async performTranslation(text: string, targetLang: string): Promise<string> {
    const apiUrl = process.env.TRANSLATE_API_URL;
    if (apiUrl) {
      try {
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: text, source: 'auto', target: targetLang }),
        });
        const data = (await res.json()) as { translatedText?: string };
        if (data?.translatedText) return data.translatedText;
      } catch {
        // Fall through to local translator
      }
    }

    const normalized = text.trim().toLowerCase();
    const match = DEV_PHRASEBOOK[targetLang]?.[normalized];
    if (match) return match;

    return `[${targetLang.toUpperCase()}] ${text}`;
  }
}