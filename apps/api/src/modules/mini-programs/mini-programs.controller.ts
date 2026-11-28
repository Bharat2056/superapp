import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, type JwtPayload } from '../auth/auth.guard.js';
import { MiniProgramsService } from './mini-programs.service.js';

const MiniAppPaySchema = z.object({
  amountMinor: z.number().int().positive(),
  orderId: z.string().min(3).max(80),
  description: z.string().min(1).max(200),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

@UseGuards(AuthGuard)
@Controller('mini-programs')
export class MiniProgramsController {
  constructor(private readonly miniProgramsService: MiniProgramsService) {}

  @Get()
  list() {
    return this.miniProgramsService.listMiniPrograms();
  }

  @Get(':slug')
  getOne(@Param('slug') slug: string) {
    return this.miniProgramsService.getMiniProgram(slug);
  }

  @Post(':slug/pay')
  pay(
    @Req() req: { user: JwtPayload },
    @Param('slug') slug: string,
    @Body() body: unknown,
  ) {
    const parsed = MiniAppPaySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.miniProgramsService.processPayment(req.user.sub, slug, parsed.data);
  }
}