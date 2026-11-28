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
import { ChannelsService } from './channels.service.js';

const CreateVideoSchema = z.object({
  caption: z.string().max(400).optional(),
  videoKey: z.string().min(3).max(400),
  durationMs: z.number().int().positive().optional(),
});

const CommentSchema = z.object({
  body: z.string().min(1).max(400),
});

@UseGuards(AuthGuard)
@Controller('channels')
export class ChannelsController {
  constructor(private readonly channelsService: ChannelsService) {}

  @Post('videos')
  create(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = CreateVideoSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.channelsService.createVideo(req.user.sub, parsed.data);
  }

  @Get('feed')
  feed(@Req() req: { user: JwtPayload }, @Query('limit') limit?: string) {
    return this.channelsService.getFeed(req.user.sub, limit ? Number(limit) : 25);
  }

  @Post('videos/:id/like')
  toggleLike(@Req() req: { user: JwtPayload }, @Param('id') id: string) {
    return this.channelsService.toggleLike(req.user.sub, id);
  }

  @Post('videos/:id/comments')
  comment(
    @Req() req: { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = CommentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.channelsService.addComment(req.user.sub, id, parsed.data.body);
  }
}