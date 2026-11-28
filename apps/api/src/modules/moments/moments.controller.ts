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
import { MomentsService } from './moments.service.js';

const CreateMomentSchema = z.object({
  content: z.string().max(2000).optional(),
  mediaKeys: z.array(z.string()).max(9).optional(),
  visibility: z
    .enum(['PUBLIC', 'FRIENDS', 'PRIVATE', 'CUSTOM_ALLOW', 'CUSTOM_BLOCK'])
    .default('FRIENDS'),
  targetUserIds: z.array(z.string().uuid()).optional(),
});

const AddCommentSchema = z.object({
  body: z.string().min(1).max(500),
});

@UseGuards(AuthGuard)
@Controller('moments')
export class MomentsController {
  constructor(private readonly momentsService: MomentsService) {}

  @Post()
  create(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = CreateMomentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.momentsService.createMoment(req.user.sub, parsed.data);
  }

  @Get('feed')
  feed(@Req() req: { user: JwtPayload }, @Query('limit') limit?: string) {
    return this.momentsService.getFeed(req.user.sub, limit ? Number(limit) : 30);
  }

  @Post(':id/like')
  toggleLike(@Req() req: { user: JwtPayload }, @Param('id') id: string) {
    return this.momentsService.toggleLike(req.user.sub, id);
  }

  @Post(':id/comments')
  addComment(
    @Req() req: { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = AddCommentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.momentsService.addComment(req.user.sub, id, parsed.data.body);
  }
}