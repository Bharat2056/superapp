import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/infra.module.js';
import { MediaService } from '../media/media.service.js';

@Injectable()
export class ChannelsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly mediaService: MediaService,
  ) {}

  async createVideo(
    authorId: string,
    input: { caption?: string; videoKey: string; durationMs?: number },
  ) {
    const res = await this.pool.query(
      `INSERT INTO channel_videos (author_id, caption, video_key, duration_ms)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [authorId, input.caption?.trim() ?? '', input.videoKey, input.durationMs ?? null],
    );
    const video = res.rows[0];
    const author = (
      await this.pool.query('SELECT handle, display_name FROM users WHERE id = $1', [
        authorId,
      ])
    ).rows[0];

    return {
      ...video,
      author_handle: author.handle,
      author_name: author.display_name,
      video_url: await this.mediaService.getSignedDownloadUrl(video.video_key),
      likes_count: 0,
      liked_by_me: false,
      comments: [],
    };
  }

  async getFeed(viewerId: string, limit = 25) {
    const videosRes = await this.pool.query(
      `SELECT v.id, v.author_id, v.caption, v.video_key, v.duration_ms,
              v.views_count, v.created_at,
              u.handle AS author_handle, u.display_name AS author_name
       FROM channel_videos v
       JOIN users u ON u.id = v.author_id
       ORDER BY v.id DESC
       LIMIT $1`,
      [Math.min(limit, 50)],
    );

    const rows = videosRes.rows;
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);

    const [likesRes, commentsRes] = await Promise.all([
      this.pool.query(
        'SELECT video_id, user_id FROM channel_video_likes WHERE video_id = ANY($1::uuid[])',
        [ids],
      ),
      this.pool.query(
        `SELECT c.id, c.video_id, c.author_id, c.body, c.created_at,
                u.display_name AS author_name, u.handle AS author_handle
         FROM channel_video_comments c
         JOIN users u ON u.id = c.author_id
         WHERE c.video_id = ANY($1::uuid[])
         ORDER BY c.created_at ASC`,
        [ids],
      ),
    ]);

    return Promise.all(
      rows.map(async (v) => {
        const vLikes = likesRes.rows.filter((l) => l.video_id === v.id);
        const vComments = commentsRes.rows.filter((c) => c.video_id === v.id);
        return {
          ...v,
          video_url: await this.mediaService.getSignedDownloadUrl(v.video_key),
          likes_count: vLikes.length,
          liked_by_me: vLikes.some((l) => l.user_id === viewerId),
          comments: vComments,
        };
      }),
    );
  }

  async toggleLike(userId: string, videoId: string) {
    const existing = await this.pool.query(
      'SELECT 1 FROM channel_video_likes WHERE video_id = $1 AND user_id = $2',
      [videoId, userId],
    );
    if (existing.rows[0]) {
      await this.pool.query(
        'DELETE FROM channel_video_likes WHERE video_id = $1 AND user_id = $2',
        [videoId, userId],
      );
      return { liked: false };
    }
    await this.pool.query(
      'INSERT INTO channel_video_likes (video_id, user_id) VALUES ($1, $2)',
      [videoId, userId],
    );
    return { liked: true };
  }

  async addComment(userId: string, videoId: string, body: string) {
    const exists = await this.pool.query('SELECT 1 FROM channel_videos WHERE id = $1', [
      videoId,
    ]);
    if (!exists.rows[0]) throw new NotFoundException('Video not found');

    const res = await this.pool.query(
      `INSERT INTO channel_video_comments (video_id, author_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, video_id, author_id, body, created_at`,
      [videoId, userId, body.trim()],
    );
    const author = (
      await this.pool.query('SELECT display_name, handle FROM users WHERE id = $1', [
        userId,
      ])
    ).rows[0];

    return {
      ...res.rows[0],
      author_name: author.display_name,
      author_handle: author.handle,
    };
  }
}