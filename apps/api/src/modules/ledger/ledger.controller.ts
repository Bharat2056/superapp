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
import { LedgerService } from './ledger.service.js';

const TopUpSchema = z.object({
  amountMinor: z.number().int().positive().max(10_000_000), // up to NPR 100,000 in sandbox
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const TransferSchema = z.object({
  recipientHandle: z.string().min(2).max(40).optional(),
  qrToken: z.string().uuid().optional(),
  amountMinor: z.number().int().positive(),
  note: z.string().max(140).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const CreateRedEnvelopeSchema = z.object({
  conversationId: z.string().uuid(),
  totalAmountMinor: z.number().int().positive(),
  totalCount: z.number().int().min(1).max(100).default(1),
  greeting: z.string().max(100).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

@UseGuards(AuthGuard)
@Controller('ledger')
export class LedgerController {
  constructor(private readonly ledgerService: LedgerService) {}

  @Get('wallet')
  getWallet(@Req() req: { user: JwtPayload }) {
    return this.ledgerService.getWalletSummary(req.user.sub);
  }

  @Post('topup')
  topUp(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = TopUpSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.ledgerService.sandboxTopUp(
      req.user.sub,
      parsed.data.amountMinor,
      parsed.data.idempotencyKey,
    );
  }

  @Post('transfer')
  transfer(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = TransferSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.ledgerService.transfer(req.user.sub, parsed.data);
  }

  @Post('red-envelopes')
  createRedEnvelope(@Req() req: { user: JwtPayload }, @Body() body: unknown) {
    const parsed = CreateRedEnvelopeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.ledgerService.createRedEnvelope(req.user.sub, parsed.data);
  }

  @Post('red-envelopes/:id/claim')
  claimRedEnvelope(@Req() req: { user: JwtPayload }, @Param('id') id: string) {
    return this.ledgerService.claimRedEnvelope(req.user.sub, id);
  }

  @Get('red-envelopes/:id')
  getRedEnvelope(@Req() req: { user: JwtPayload }, @Param('id') id: string) {
    return this.ledgerService.getRedEnvelopeDetails(req.user.sub, id);
  }
}