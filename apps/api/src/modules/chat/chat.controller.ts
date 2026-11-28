import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, type JwtPayload } from '../auth/auth.guard.js';
import { ChatService } from './chat.service.js';

const CreateConversationSchema = z.object({
  type: z.enum(['DIRECT', 'GROUP']),
  memberIds: z.array(z.string().uuid()).min(1),
  title: z.string().max(100).optional(),
});

const TranslateSchema = z.object({
  targetLang: z.enum(['en', 'ne', 'zh', 'es', 'hi']).default('ne'),
});

@UseGuards(AuthGuard)
@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('conversations')
  createConversation(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = CreateConversationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());

    return this.chatService.createConversation({
      creatorId: req.user.sub,
      ...parsed.data,
    });
  }

  @Post('messages/:id/translate')
  translateMessage(
    @Req() req: { user: JwtPayload },
    @Param('id') messageId: string,
    @Body() body: unknown,
  ) {
    const parsed = TranslateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.chatService.translateMessage(
      req.user.sub,
      messageId,
      parsed.data.targetLang,
    );
  }

  @Get('conversations')
  listConversations(@Req() req: { user: JwtPayload }) {
    return this.chatService.listConversations(req.user.sub);
  }

  @Get('people')
  listPeople(@Req() req: { user: JwtPayload }) {
    return this.chatService.listDirectory(req.user.sub);
  }

  @Get('conversations/:id/messages')
  getMessages(
    @Req() req: { user: JwtPayload },
    @Param('id') conversationId: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatService.getMessages(
      req.user.sub,
      conversationId,
      limit ? Number(limit) : 50,
    );
  }
}