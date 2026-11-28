import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, type JwtPayload } from './auth.guard.js';
import { AuthService } from './auth.service.js';

const RequestOtpSchema = z.object({
  phone: z.string().min(6).max(24),
});

const VerifyOtpSchema = z.object({
  phone: z.string().min(6).max(24),
  code: z.string().length(6),
  handle: z.string().min(3).max(32).optional(),
  displayName: z.string().min(1).max(80).optional(),
});

const AddFriendQrSchema = z.object({
  qrToken: z.string().uuid(),
});

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/request')
  requestOtp(@Body() body: unknown) {
    const parsed = RequestOtpSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.authService.requestOtp(parsed.data.phone);
  }

  @Post('otp/verify')
  verifyOtp(@Body() body: unknown) {
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.authService.verifyOtp(parsed.data);
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me(@Req() req: { user: JwtPayload }) {
    return this.authService.getProfile(req.user.sub);
  }

  @UseGuards(AuthGuard)
  @Get('friends')
  listFriends(@Req() req: { user: JwtPayload }) {
    return this.authService.listFriends(req.user.sub);
  }

  
  @UseGuards(AuthGuard)
  @Post('friends/qr')
  addFriendByQr(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = AddFriendQrSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.authService.addFriendByQr(req.user.sub, parsed.data.qrToken);
  }
}