import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, type JwtPayload } from '../auth/auth.guard.js';
import { MediaService } from './media.service.js';

const PresignUploadSchema = z.object({
  folder: z.enum(['moments', 'chat', 'avatars', 'channels']).default('moments'),
  filename: z.string().min(1).max(200),
  contentType: z.string().min(3).max(120),
});

@UseGuards(AuthGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('presign-upload')
  presignUpload(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = PresignUploadSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.mediaService.createPresignedUpload({
      userId: req.user.sub,
      ...parsed.data,
    });
  }

  @Get('presign-download')
  async presignDownload(@Query('key') key?: string) {
    if (!key) throw new BadRequestException('Missing key query param');
    const url = await this.mediaService.getSignedDownloadUrl(key);
    return { key, url };
  }
}