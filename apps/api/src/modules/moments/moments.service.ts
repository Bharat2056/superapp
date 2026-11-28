import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/infra.module.js';
import { MediaService } from '../media/media.service.js';
import { SearchService } from '../search/search.service.js';

export type MomentVisibility =
  | 'PUBLIC'
  | 'FRIENDS'
  | 'PRIVATE'
  | 'CUSTOM_ALLOW'
  | 'CUSTOM_BLOCK';

@Injectable()
export class MomentsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly mediaService: MediaService,
    private readonly searchService: SearchService,
  ) {}

  async createMoment(
    authorId: string,
    input: {
      content?: string;
      mediaKeys?: string[];
      visibility: MomentVisibility;
      targetUserIds?: string[];
    },
  ) {
    const content = input.content?.trim() || null;
    const mediaKeys = input.mediaKeys ?? [];
    if (!content && mediaKeys.length === 0) {
      throw new BadRequestException('Provide text content or at least one media item');
    }

    const client = await this.pool.connect();
    let moment: Record<string, unknown>;

    try {
      await client.query('BEGIN');
      const res = await client.query(
        `INSERT INTO moments (author_id, content, media_keys, visibility)
         VALUES ($1, $2, $3::jsonb, $4)
         RETURNING *`,
        [authorId, content, JSON.stringify(mediaKeys), input.visibility],
      );
      moment = res.rows[0];

      const targets = Array.from(new Set(input.targetUserIds ?? []));
      if (
        (input.visibility === 'CUSTOM_ALLOW' ||
          input.visibility === 'CUSTOM_BLOCK') &&
        targets.length > 0
      ) {
        for (const targetId of targets) {
          await client.query(
            `INSERT INTO moment_visibility_rules (moment_id, target_user_id)
             VALUES ($1, $2)
             ON CONFLICT DO NOTHING`,
            [moment.id, targetId],
          );
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const authorRes = await this.pool.query(
      'SELECT handle, display_name FROM users WHERE id = $1',
      [authorId],
    );
    const author = authorRes.rows[0];

    // Async Elasticsearch indexing (never blocks the user's post)
    this.searchService
      .indexMoment({
        id: moment.id as string,
        author_id: authorId,
        author_handle: author.handle,
        author_name: author.display_name,
        content,
        visibility: input.visibility,
        created_at: new Date(moment.created_at as string).toISOString(),
      })
      .catch(() => {});

    const mediaUrls = await Promise.all(
      mediaKeys.map((k) => this.mediaService.getSignedDownloadUrl(k)),
    );

    return {
      ...moment,
      author_handle: author.handle,
      author_name: author.display_name,
      media_urls: mediaUrls,
      likes_count: 0,
      liked_by_me: false,
      comments: [],
    };
  }

  async getFeed(viewerId: string, limit = 30) {
    const momentsRes = await this.pool.query(
      `SELECT m.id, m.author_id, m.content, m.media_keys, m.visibility, m.created_at,
              u.handle AS author_handle, u.display_name AS author_name
       FROM moments m
       JOIN users u ON u.id = m.author_id
       WHERE
         m.author_id = $1
         OR m.visibility = 'PUBLIC'
         OR (
           m.visibility = 'FRIENDS'
           AND EXISTS (
             SELECT 1 FROM friendships f
             WHERE f.user_id = m.author_id AND f.friend_id = $1 AND f.status = 'ACCEPTED'
           )
         )
         OR (
           m.visibility = 'CUSTOM_ALLOW'
           AND EXISTS (
             SELECT 1 FROM moment_visibility_rules r
             WHERE r.moment_id = m.id AND r.target_user_id = $1
           )
         )
         OR (
           m.visibility = 'CUSTOM_BLOCK'
           AND EXISTS (
             SELECT 1 FROM friendships f
             WHERE f.user_id = m.author_id AND f.friend_id = $1 AND f.status = 'ACCEPTED'
           )
           AND NOT EXISTS (
             SELECT 1 FROM moment_visibility_rules r
             WHERE r.moment_id = m.id AND r.target_user_id = $1
           )
         )
       ORDER BY m.id DESC
       LIMIT $2`,
      [viewerId, Math.min(limit, 50)],
    );

    const rows = momentsRes.rows;
    if (rows.length === 0) return [];

    const momentIds = rows.map((r) => r.id);

    const [likesRes, commentsRes] = await Promise.all([
      this.pool.query(
        `SELECT moment_id, user_id FROM moment_likes WHERE moment_id = ANY($1::uuid[])`,
        [momentIds],
      ),
      this.pool.query(
        `SELECT c.id, c.moment_id, c.author_id, c.body, c.created_at,
                u.display_name AS author_name, u.handle AS author_handle
         FROM moment_comments c
         JOIN users u ON u.id = c.author_id
         WHERE c.moment_id = ANY($1::uuid[])
         ORDER BY c.created_at ASC`,
        [momentIds],
      ),
    ]);

    return Promise.all(
      rows.map(async (m) => {
        const keys: string[] = Array.isArray(m.media_keys) ? m.media_keys : [];
        const mediaUrls = await Promise.all(
          keys.map((k) => this.mediaService.getSignedDownloadUrl(k)),
        );
        const mLikes = likesRes.rows.filter((l) => l.moment_id === m.id);
        const mComments = commentsRes.rows.filter((c) => c.moment_id === m.id);

        return {
          ...m,
          media_urls: mediaUrls,
          likes_count: mLikes.length,
          liked_by_me: mLikes.some((l) => l.user_id === viewerId),
          comments: mComments,
        };
      }),
    );
  }

  async toggleLike(userId: string, momentId: string) {
    const existing = await this.pool.query(
      'SELECT 1 FROM moment_likes WHERE moment_id = $1 AND user_id = $2',
      [momentId, userId],
    );

    if (existing.rows[0]) {
      await this.pool.query(
        'DELETE FROM moment_likes WHERE moment_id = $1 AND user_id = $2',
        [momentId, userId],
      );
      return { liked: false };
    }

    await this.pool.query(
      'INSERT INTO moment_likes (moment_id, user_id) VALUES ($1, $2)',
      [momentId, userId],
    );
    return { liked: true };
  }

  async addComment(userId: string, momentId: string, body: string) {
    const exists = await this.pool.query('SELECT 1 FROM moments WHERE id = $1', [
      momentId,
    ]);
    if (!exists.rows[0]) throw new NotFoundException('Moment not found');

    const res = await this.pool.query(
      `INSERT INTO moment_comments (moment_id, author_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, moment_id, author_id, body, created_at`,
      [momentId, userId, body.trim()],
    );
    const author = await this.pool.query(
      'SELECT display_name, handle FROM users WHERE id = $1',
      [userId],
    );

    return {
      ...res.rows[0],
      author_name: author.rows[0].display_name,
      author_handle: author.rows[0].handle,
    };
  }
}