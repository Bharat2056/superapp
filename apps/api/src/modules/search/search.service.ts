import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Client as ElasticClient } from '@elastic/elasticsearch';
import type { Pool } from 'pg';
import { ELASTIC_CLIENT, PG_POOL } from '../../infra/infra.module.js';

const IDX_USERS = 'superapp_users';
const IDX_MOMENTS = 'superapp_moments';
const IDX_MESSAGES = 'superapp_messages';

@Injectable()
export class SearchService implements OnModuleInit {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(ELASTIC_CLIENT) private readonly elastic: ElasticClient,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async onModuleInit() {
    try {
      await this.ensureIndices();
      await this.reindexAll();
    } catch (err) {
      this.logger.warn(`Elasticsearch initial sync skipped: ${(err as Error).message}`);
    }
  }

  private async ensureIndices() {
    if (!(await this.elastic.indices.exists({ index: IDX_USERS }))) {
      await this.elastic.indices.create({
        index: IDX_USERS,
        mappings: {
          properties: {
            handle: { type: 'text', fields: { keyword: { type: 'keyword' } } },
            display_name: { type: 'text' },
            status_text: { type: 'text' },
            account_type: { type: 'keyword' },
          },
        },
      });
    }

    if (!(await this.elastic.indices.exists({ index: IDX_MOMENTS }))) {
      await this.elastic.indices.create({
        index: IDX_MOMENTS,
        mappings: {
          properties: {
            author_id: { type: 'keyword' },
            author_handle: { type: 'text' },
            author_name: { type: 'text' },
            content: { type: 'text' },
            visibility: { type: 'keyword' },
            created_at: { type: 'date' },
          },
        },
      });
    }

    if (!(await this.elastic.indices.exists({ index: IDX_MESSAGES }))) {
      await this.elastic.indices.create({
        index: IDX_MESSAGES,
        mappings: {
          properties: {
            conversation_id: { type: 'keyword' },
            sender_id: { type: 'keyword' },
            body: { type: 'text' },
            created_at: { type: 'date' },
          },
        },
      });
    }
  }

  async indexUser(user: {
    id: string;
    handle: string;
    display_name: string;
    status_text?: string | null;
    account_type?: string;
    qr_token?: string;
  }) {
    await this.elastic.index({
      index: IDX_USERS,
      id: user.id,
      document: {
        id: user.id,
        handle: user.handle,
        display_name: user.display_name,
        status_text: user.status_text ?? '',
        account_type: user.account_type ?? 'PERSONAL',
        qr_token: user.qr_token ?? null,
      },
    });
  }

  async indexMoment(moment: {
    id: string;
    author_id: string;
    author_handle: string;
    author_name: string;
    content: string | null;
    visibility: string;
    created_at: string;
  }) {
    await this.elastic.index({
      index: IDX_MOMENTS,
      id: moment.id,
      document: moment,
    });
  }

  async indexMessage(msg: {
    id: string;
    conversation_id: string;
    sender_id: string;
    body: string | null;
    created_at: string;
  }) {
    if (!msg.body) return;
    await this.elastic.index({
      index: IDX_MESSAGES,
      id: msg.id,
      document: {
        id: msg.id,
        conversation_id: msg.conversation_id,
        sender_id: msg.sender_id,
        body: msg.body,
        created_at: msg.created_at,
      },
    });
  }

  async deleteMessageFromIndex(messageId: string) {
    await this.elastic
      .delete({ index: IDX_MESSAGES, id: messageId })
      .catch(() => {});
  }

  async reindexAll() {
    await this.ensureIndices();

    const [usersRes, momentsRes, messagesRes] = await Promise.all([
      this.pool.query(
        'SELECT id, handle, display_name, status_text, account_type, qr_token FROM users',
      ),
      this.pool.query(
        `SELECT m.id, m.author_id, m.content, m.visibility, m.created_at,
                u.handle AS author_handle, u.display_name AS author_name
         FROM moments m
         JOIN users u ON u.id = m.author_id`,
      ),
      this.pool.query(
        `SELECT id, conversation_id, sender_id, body, created_at
         FROM messages
         WHERE recalled_at IS NULL AND body IS NOT NULL`,
      ),
    ]);

    for (const u of usersRes.rows) await this.indexUser(u);
    for (const m of momentsRes.rows) await this.indexMoment(m);
    for (const msg of messagesRes.rows) await this.indexMessage(msg);

    await this.elastic.indices.refresh({
      index: [IDX_USERS, IDX_MOMENTS, IDX_MESSAGES],
    });

    return {
      indexed: {
        users: usersRes.rows.length,
        moments: momentsRes.rows.length,
        messages: messagesRes.rows.length,
      },
    };
  }

  async globalSearch(
    userId: string,
    query: string,
    type: 'all' | 'users' | 'moments' | 'messages' = 'all',
  ) {
    const q = query.trim();
    if (!q) return { users: [], moments: [], messages: [] };

    const [friendRes, convoRes] = await Promise.all([
      this.pool.query<{ friend_id: string }>(
        `SELECT friend_id FROM friendships WHERE user_id = $1 AND status = 'ACCEPTED'`,
        [userId],
      ),
      this.pool.query<{ conversation_id: string }>(
        `SELECT conversation_id FROM conversation_members WHERE user_id = $1`,
        [userId],
      ),
    ]);

    const friendIds = friendRes.rows.map((r) => r.friend_id);
    const convoIds = convoRes.rows.map((r) => r.conversation_id);

    const [users, moments, messages] = await Promise.all([
      type === 'all' || type === 'users' ? this.searchUsers(q) : [],
      type === 'all' || type === 'moments'
        ? this.searchMoments(q, userId, friendIds)
        : [],
      type === 'all' || type === 'messages'
        ? this.searchMessages(q, convoIds)
        : [],
    ]);

    return { users, moments, messages };
  }

  private async searchUsers(q: string) {
    const res = await this.elastic.search<Record<string, unknown>>({
      index: IDX_USERS,
      size: 15,
      query: {
        bool: {
          should: [
            {
              multi_match: {
                query: q,
                fields: ['handle^3', 'display_name^2', 'status_text'],
                fuzziness: 'AUTO',
              },
            },
            { wildcard: { 'handle.keyword': `*${q.toLowerCase()}*` } },
          ],
          minimum_should_match: 1,
        },
      },
    });
    return res.hits.hits.map((h) => h._source);
  }

  private async searchMoments(q: string, userId: string, friendIds: string[]) {
    const visibilityShould: Record<string, unknown>[] = [
      { term: { author_id: userId } },
      { term: { visibility: 'PUBLIC' } },
    ];
    if (friendIds.length > 0) {
      visibilityShould.push({
        bool: {
          must: [
            { term: { visibility: 'FRIENDS' } },
            { terms: { author_id: friendIds } },
          ],
        },
      });
    }

    const res = await this.elastic.search<Record<string, unknown>>({
      index: IDX_MOMENTS,
      size: 15,
      query: {
        bool: {
          must: [
            {
              multi_match: {
                query: q,
                fields: ['content^2', 'author_name', 'author_handle'],
                fuzziness: 'AUTO',
              },
            },
          ],
          filter: [{ bool: { should: visibilityShould, minimum_should_match: 1 } }],
        },
      },
    });
    return res.hits.hits.map((h) => h._source);
  }

  private async searchMessages(q: string, convoIds: string[]) {
    if (convoIds.length === 0) return [];
    const res = await this.elastic.search<Record<string, unknown>>({
      index: IDX_MESSAGES,
      size: 20,
      query: {
        bool: {
          must: [{ match: { body: { query: q, fuzziness: 'AUTO' } } }],
          filter: [{ terms: { conversation_id: convoIds } }],
        },
      },
    });
    return res.hits.hits.map((h) => h._source);
  }
}