import { Inject } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Redis } from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { REDIS_CLIENT } from '../../infra/infra.module.js';
import type { JwtPayload } from '../auth/auth.guard.js';
import { ChatService } from './chat.service.js';

const SendMessageSchema = z.object({
  conversationId: z.string().uuid(),
  clientMsgId: z.string().uuid(),
  msgType: z
    .enum([
      'TEXT',
      'IMAGE',
      'VIDEO',
      'VOICE',
      'FILE',
      'STICKER',
      'LOCATION',
      'RED_ENVELOPE',
    ])
    .default('TEXT'),
  body: z.string().max(4000).optional(),
  mediaKey: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const RecallMessageSchema = z.object({
  messageId: z.string().uuid(),
});

@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly chatService: ChatService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  // Authenticate every WebSocket handshake before any event is handled
  afterInit(server: Server) {
    server.use(async (socket, next) => {
      try {
        const token =
          (socket.handshake.auth?.token as string | undefined) ||
          socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');

        if (!token) return next(new Error('Unauthorized'));

        const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
        socket.data.userId = payload.sub;
        socket.data.handle = payload.handle;
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
  }

  async handleConnection(client: Socket) {
    const userId = client.data.userId as string;
    await client.join(`user:${userId}`);

    const convoIds = await this.chatService.getUserConversationIds(userId);
    for (const id of convoIds) {
      await client.join(`conversation:${id}`);
    }

    await this.redis.set(`presence:${userId}`, 'online', 'EX', 300);
  }

  async handleDisconnect(client: Socket) {
    const userId = client.data.userId as string | undefined;
    if (userId) {
      await this.redis.del(`presence:${userId}`);
    }
  }

  @SubscribeMessage('conversation:join')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId: string },
  ) {
    const userId = client.data.userId as string;
    await this.chatService.assertMember(userId, payload.conversationId);
    await client.join(`conversation:${payload.conversationId}`);
    return { joined: payload.conversationId };
  }

  @SubscribeMessage('message:send')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const parsed = SendMessageSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.flatten() };
    }

    const senderId = client.data.userId as string;
    const saved = await this.chatService.saveMessage({
      senderId,
      ...parsed.data,
    });

    this.server
      .to(`conversation:${parsed.data.conversationId}`)
      .emit('message:new', saved);

    return { ok: true, message: saved };
  }

  @SubscribeMessage('message:recall')
  async handleRecallMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const parsed = RecallMessageSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid messageId' };
    }

    const userId = client.data.userId as string;
    const recalled = await this.chatService.recallMessage(
      userId,
      parsed.data.messageId,
    );
    if (!recalled) return { ok: false, error: 'Cannot recall message' };

    this.server
      .to(`conversation:${recalled.conversation_id}`)
      .emit('message:recalled', recalled);

    return { ok: true, recalled };
  }

  // --- Sprint 5: WebRTC Signaling ---

  @SubscribeMessage('call:offer')
  async handleCallOffer(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: {
      conversationId: string;
      callId: string;
      callType: 'VOICE' | 'VIDEO';
      sdp: unknown;
    },
  ) {
    const userId = client.data.userId as string | undefined;
    const handle = (client.data.handle as string | undefined) ?? 'Caller';
    if (!userId || !data?.conversationId || !data?.callId || !data?.sdp) {
      return { ok: false, error: 'Invalid call offer payload' };
    }
    await this.chatService.assertMember(userId, data.conversationId);

    client.to(`conversation:${data.conversationId}`).emit('call:offer', {
      conversationId: data.conversationId,
      callId: data.callId,
      callType: data.callType ?? 'VIDEO',
      sdp: data.sdp,
      fromUserId: userId,
      fromHandle: handle,
    });
    return { ok: true };
  }

  @SubscribeMessage('call:answer')
  async handleCallAnswer(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: { conversationId: string; callId: string; sdp: unknown },
  ) {
    const userId = client.data.userId as string | undefined;
    if (!userId || !data?.conversationId || !data?.callId || !data?.sdp) {
      return { ok: false, error: 'Invalid call answer payload' };
    }
    await this.chatService.assertMember(userId, data.conversationId);

    client.to(`conversation:${data.conversationId}`).emit('call:answer', {
      conversationId: data.conversationId,
      callId: data.callId,
      sdp: data.sdp,
      fromUserId: userId,
    });
    return { ok: true };
  }

  @SubscribeMessage('call:ice')
  async handleCallIce(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: { conversationId: string; callId: string; candidate: unknown },
  ) {
    const userId = client.data.userId as string | undefined;
    if (!userId || !data?.conversationId || !data?.callId || !data?.candidate) {
      return { ok: false };
    }
    await this.chatService.assertMember(userId, data.conversationId);

    client.to(`conversation:${data.conversationId}`).emit('call:ice', {
      conversationId: data.conversationId,
      callId: data.callId,
      candidate: data.candidate,
      fromUserId: userId,
    });
    return { ok: true };
  }

  @SubscribeMessage('call:reject')
  async handleCallReject(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: { conversationId: string; callId: string; reason?: string },
  ) {
    const userId = client.data.userId as string | undefined;
    if (!userId || !data?.conversationId || !data?.callId) return { ok: false };
    await this.chatService.assertMember(userId, data.conversationId);

    client.to(`conversation:${data.conversationId}`).emit('call:reject', {
      conversationId: data.conversationId,
      callId: data.callId,
      reason: data.reason ?? 'Declined',
      fromUserId: userId,
    });
    return { ok: true };
  }

  @SubscribeMessage('call:hangup')
  async handleCallHangup(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string; callId: string },
  ) {
    const userId = client.data.userId as string | undefined;
    if (!userId || !data?.conversationId || !data?.callId) return { ok: false };
    await this.chatService.assertMember(userId, data.conversationId);

    client.to(`conversation:${data.conversationId}`).emit('call:hangup', {
      conversationId: data.conversationId,
      callId: data.callId,
      fromUserId: userId,
    });
    return { ok: true };
  }
}