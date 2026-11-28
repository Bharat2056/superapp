import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { PG_POOL, REDIS_CLIENT } from '../../infra/infra.module.js';

@Injectable()
export class AuthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly jwtService: JwtService,
  ) {}

  async requestOtp(phone: string) {
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    await this.redis.set(`otp:${phone}`, code, 'EX', 300); // 5 min TTL

    return {
      sent: true,
      expiresInSeconds: 300,
      devOtp: code, // Remove before production once SMS provider is wired
    };
  }

  async listFriends(userId: string) {
    const res = await this.pool.query(
      `SELECT u.id, u.handle, u.display_name, u.qr_token
       FROM friendships f
       JOIN users u ON u.id = f.friend_id
       WHERE f.user_id = $1 AND f.status = 'ACCEPTED'
       ORDER BY u.display_name ASC`,
      [userId],
    );
    return res.rows;
  }
  
  async verifyOtp(input: {
    phone: string;
    code: string;
    handle?: string;
    displayName?: string;
  }) {
    const stored = await this.redis.get(`otp:${input.phone}`);
    if (!stored || stored !== input.code) {
      throw new UnauthorizedException('Invalid or expired OTP');
    }
    await this.redis.del(`otp:${input.phone}`);

    const existing = await this.pool.query(
      'SELECT id, phone, handle, display_name, qr_token, account_type FROM users WHERE phone = $1',
      [input.phone],
    );

    let user = existing.rows[0];

    if (!user) {
      const handle =
        input.handle?.trim() || `user_${input.phone.replace(/\D/g, '').slice(-6)}`;
      const displayName = input.displayName?.trim() || handle;

      const created = await this.pool.query(
        `INSERT INTO users (phone, handle, display_name)
         VALUES ($1, $2, $3)
         RETURNING id, phone, handle, display_name, qr_token, account_type`,
        [input.phone, handle, displayName],
      );
      user = created.rows[0];
    }

    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      handle: user.handle,
    });

    return { accessToken, user };
  }

  async getProfile(userId: string) {
    const res = await this.pool.query(
      'SELECT id, phone, handle, display_name, avatar_url, status_text, qr_token, account_type FROM users WHERE id = $1',
      [userId],
    );
    if (!res.rows[0]) throw new NotFoundException('User not found');
    return res.rows[0];
  }

  async addFriendByQr(userId: string, qrToken: string) {
    const target = await this.pool.query(
      'SELECT id, handle, display_name FROM users WHERE qr_token = $1',
      [qrToken],
    );
    const friend = target.rows[0];
    if (!friend) throw new NotFoundException('Invalid QR token');
    if (friend.id === userId) {
      throw new BadRequestException('Cannot add yourself');
    }

    await this.pool.query(
      `INSERT INTO friendships (user_id, friend_id, status)
       VALUES ($1, $2, 'ACCEPTED'), ($2, $1, 'ACCEPTED')
       ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'ACCEPTED'`,
      [userId, friend.id],
    );

    return { added: true, friend };
  }
}