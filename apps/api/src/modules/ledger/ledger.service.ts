import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../infra/infra.module.js';
import { ChatGateway } from '../chat/chat.gateway.js';
import { ChatService } from '../chat/chat.service.js';

const DEFAULT_CURRENCY = 'NPR';

@Injectable()
export class LedgerService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  private async ensureUserWallet(
    client: PoolClient | Pool,
    userId: string,
    currency = DEFAULT_CURRENCY,
  ): Promise<string> {
    const res = await client.query<{ id: string }>(
      `INSERT INTO ledger.accounts (owner_id, currency, account_type)
       VALUES ($1, $2, 'USER_WALLET')
       ON CONFLICT (owner_id, currency, account_type)
       DO UPDATE SET currency = EXCLUDED.currency
       RETURNING id`,
      [userId, currency],
    );
    return res.rows[0].id;
  }

  private async getSystemAccount(
    client: PoolClient,
    accountType: 'PSP_SETTLEMENT' | 'ESCROW' | 'FEES',
    currency = DEFAULT_CURRENCY,
  ): Promise<string> {
    const res = await client.query<{ id: string }>(
      `SELECT id FROM ledger.accounts
       WHERE owner_id IS NULL AND currency = $1 AND account_type = $2`,
      [currency, accountType],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`System account ${accountType} (${currency}) missing`);
    }
    return res.rows[0].id;
  }

  private async getAccountBalance(
    client: PoolClient | Pool,
    accountId: string,
  ): Promise<number> {
    const res = await client.query<{ balance: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS balance
       FROM ledger.entries
       WHERE account_id = $1`,
      [accountId],
    );
    return Number(res.rows[0].balance);
  }

  /**
   * Core double-entry posting engine.
   * Locks accounts in deterministic UUID order (deadlock-free) and writes balanced entries.
   */
  private async postTransfer(
    client: PoolClient,
    params: {
      fromAccountId: string;
      toAccountId: string;
      amountMinor: number;
      referenceType: 'TOPUP' | 'P2P' | 'QR_PAY' | 'RED_ENVELOPE' | 'BILL_PAY' | 'REFUND';
      referenceId?: string;
      idempotencyKey: string;
      metadata?: Record<string, unknown>;
      allowNegativeSource?: boolean;
    },
  ) {
    if (params.fromAccountId === params.toAccountId) {
      throw new BadRequestException('Cannot transfer to the same account');
    }
    if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
      throw new BadRequestException('Amount must be a positive integer in minor units');
    }

    // Idempotency guard: return existing transaction if already processed
    const existing = await client.query(
      `SELECT id, idempotency_key, reference_type, reference_id, metadata, created_at
       FROM ledger.transactions
       WHERE idempotency_key = $1`,
      [params.idempotencyKey],
    );
    if (existing.rows[0]) {
      return { transaction: existing.rows[0], duplicate: true };
    }

    // Lock both accounts in sorted ID order to prevent deadlocks
    await client.query(
      `SELECT id FROM ledger.accounts
       WHERE id = ANY($1::uuid[])
       ORDER BY id ASC
       FOR UPDATE`,
      [[params.fromAccountId, params.toAccountId]],
    );

    if (!params.allowNegativeSource) {
      const balance = await this.getAccountBalance(client, params.fromAccountId);
      if (balance < params.amountMinor) {
        throw new BadRequestException(
          `Insufficient balance (have ${balance} paisa, need ${params.amountMinor} paisa)`,
        );
      }
    }

    const txRes = await client.query(
      `INSERT INTO ledger.transactions (idempotency_key, reference_type, reference_id, metadata)
       VALUES ($1, $2, $3, $4)
       RETURNING id, idempotency_key, reference_type, reference_id, metadata, created_at`,
      [
        params.idempotencyKey,
        params.referenceType,
        params.referenceId ?? null,
        JSON.stringify(params.metadata ?? {}),
      ],
    );
    const tx = txRes.rows[0];

    // Balanced double-entry legs: -amount on source, +amount on destination
    await client.query(
      `INSERT INTO ledger.entries (transaction_id, account_id, amount)
       VALUES ($1, $2, $3), ($1, $4, $5)`,
      [tx.id, params.fromAccountId, -params.amountMinor, params.toAccountId, params.amountMinor],
    );

    return { transaction: tx, duplicate: false };
  }

  async getWalletSummary(userId: string, currency = DEFAULT_CURRENCY) {
    const accountId = await this.ensureUserWallet(this.pool, userId, currency);
    const balanceMinor = await this.getAccountBalance(this.pool, accountId);

    const historyRes = await this.pool.query(
      `SELECT e.id::text AS entry_id,
              e.amount::text AS amount_minor,
              e.created_at,
              t.id AS transaction_id,
              t.reference_type,
              t.reference_id,
              t.metadata
       FROM ledger.entries e
       JOIN ledger.transactions t ON t.id = e.transaction_id
       WHERE e.account_id = $1
       ORDER BY e.id DESC
       LIMIT 30`,
      [accountId],
    );

    return {
      accountId,
      currency,
      balanceMinor,
      balanceFormatted: `${currency} ${(balanceMinor / 100).toFixed(2)}`,
      entries: historyRes.rows.map((r) => ({
        entryId: r.entry_id,
        transactionId: r.transaction_id,
        amountMinor: Number(r.amount_minor),
        referenceType: r.reference_type,
        referenceId: r.reference_id,
        metadata: r.metadata,
        createdAt: r.created_at,
      })),
    };
  }

  async sandboxTopUp(userId: string, amountMinor: number, idempotencyKey?: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const userWalletId = await this.ensureUserWallet(client, userId);
      const pspAccountId = await this.getSystemAccount(client, 'PSP_SETTLEMENT');

      const result = await this.postTransfer(client, {
        fromAccountId: pspAccountId,
        toAccountId: userWalletId,
        amountMinor,
        referenceType: 'TOPUP',
        idempotencyKey: idempotencyKey ?? `topup:${userId}:${randomUUID()}`,
        metadata: { source: 'SANDBOX_PSP', note: 'Sandbox wallet top-up' },
        allowNegativeSource: true,
      });

      const balanceMinor = await this.getAccountBalance(client, userWalletId);
      await client.query('COMMIT');

      return { ...result, balanceMinor };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async transfer(
    senderId: string,
    input: {
      recipientHandle?: string;
      qrToken?: string;
      amountMinor: number;
      note?: string;
      idempotencyKey?: string;
    },
  ) {
    if (!input.recipientHandle && !input.qrToken) {
      throw new BadRequestException('Provide either recipientHandle or qrToken');
    }

    const targetRes = input.qrToken
      ? await this.pool.query(
          'SELECT id, handle, display_name FROM users WHERE qr_token = $1',
          [input.qrToken],
        )
      : await this.pool.query(
          'SELECT id, handle, display_name FROM users WHERE LOWER(handle) = LOWER($1)',
          [input.recipientHandle!.replace(/^@/, '')],
        );

    const recipient = targetRes.rows[0];
    if (!recipient) throw new NotFoundException('Recipient not found');
    if (recipient.id === senderId) {
      throw new BadRequestException('Cannot transfer to yourself');
    }

    const senderRes = await this.pool.query(
      'SELECT handle, display_name FROM users WHERE id = $1',
      [senderId],
    );
    const sender = senderRes.rows[0];

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const fromWalletId = await this.ensureUserWallet(client, senderId);
      const toWalletId = await this.ensureUserWallet(client, recipient.id);

      const result = await this.postTransfer(client, {
        fromAccountId: fromWalletId,
        toAccountId: toWalletId,
        amountMinor: input.amountMinor,
        referenceType: input.qrToken ? 'QR_PAY' : 'P2P',
        idempotencyKey: input.idempotencyKey ?? `p2p:${senderId}:${randomUUID()}`,
        metadata: {
          fromHandle: sender.handle,
          toHandle: recipient.handle,
          toDisplayName: recipient.display_name,
          note: input.note ?? '',
        },
      });

      const balanceMinor = await this.getAccountBalance(client, fromWalletId);
      await client.query('COMMIT');

      return { ...result, recipient, balanceMinor };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async payMerchant(
    payerId: string,
    input: {
      merchantUserId: string;
      amountMinor: number;
      referenceId: string;
      miniAppSlug: string;
      description: string;
      idempotencyKey?: string;
    },
  ) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const payerWalletId = await this.ensureUserWallet(client, payerId);

      // Ensure merchant ledger account exists
      const merchantRes = await client.query<{ id: string }>(
        `INSERT INTO ledger.accounts (owner_id, currency, account_type)
         VALUES ($1, $2, 'MERCHANT')
         ON CONFLICT (owner_id, currency, account_type)
         DO UPDATE SET currency = EXCLUDED.currency
         RETURNING id`,
        [input.merchantUserId, DEFAULT_CURRENCY],
      );
      const merchantAccountId = merchantRes.rows[0].id;

      const result = await this.postTransfer(client, {
        fromAccountId: payerWalletId,
        toAccountId: merchantAccountId,
        amountMinor: input.amountMinor,
        referenceType: 'BILL_PAY',
        referenceId: input.referenceId,
        idempotencyKey:
          input.idempotencyKey ??
          `miniapp:${input.miniAppSlug}:${payerId}:${input.referenceId}`,
        metadata: {
          miniAppSlug: input.miniAppSlug,
          description: input.description,
        },
      });

      const balanceMinor = await this.getAccountBalance(client, payerWalletId);
      await client.query('COMMIT');

      return {
        transactionId: result.transaction.id as string,
        duplicate: result.duplicate,
        balanceMinor,
        currency: DEFAULT_CURRENCY,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createRedEnvelope(
    senderId: string,
    input: {
      conversationId: string;
      totalAmountMinor: number;
      totalCount: number;
      greeting?: string;
      idempotencyKey?: string;
    },
  ) {
    await this.chatService.assertMember(senderId, input.conversationId);

    if (input.totalAmountMinor < input.totalCount) {
      throw new BadRequestException(
        'Total amount (in minor units) must be at least equal to totalCount',
      );
    }

    const client = await this.pool.connect();
    let envelope: Record<string, unknown>;
    let balanceMinor: number;

    try {
      await client.query('BEGIN');
      const senderWalletId = await this.ensureUserWallet(client, senderId);
      const escrowAccountId = await this.getSystemAccount(client, 'ESCROW');

      const envRes = await client.query(
        `INSERT INTO ledger.red_envelopes
           (sender_id, conversation_id, currency, total_amount, remaining_amount, total_count, remaining_count, greeting)
         VALUES ($1, $2, $3, $4, $4, $5, $5, $6)
         RETURNING *`,
        [
          senderId,
          input.conversationId,
          DEFAULT_CURRENCY,
          input.totalAmountMinor,
          input.totalCount,
          input.greeting?.trim() || 'Best wishes!',
        ],
      );
      envelope = envRes.rows[0];

      await this.postTransfer(client, {
        fromAccountId: senderWalletId,
        toAccountId: escrowAccountId,
        amountMinor: input.totalAmountMinor,
        referenceType: 'RED_ENVELOPE',
        referenceId: envelope.id as string,
        idempotencyKey:
          input.idempotencyKey ?? `redenv:create:${envelope.id as string}`,
        metadata: {
          action: 'SEND',
          conversationId: input.conversationId,
          greeting: envelope.greeting,
          totalCount: input.totalCount,
        },
      });

      balanceMinor = await this.getAccountBalance(client, senderWalletId);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Persist RED_ENVELOPE chat message and push live over WebSocket
    const message = await this.chatService.saveMessage({
      senderId,
      conversationId: input.conversationId,
      clientMsgId: randomUUID(),
      msgType: 'RED_ENVELOPE',
      body: envelope.greeting as string,
      metadata: {
        redEnvelopeId: envelope.id,
        currency: DEFAULT_CURRENCY,
        totalAmountMinor: input.totalAmountMinor,
        totalCount: input.totalCount,
        greeting: envelope.greeting,
      },
    });

    this.chatGateway.server
      ?.to(`conversation:${input.conversationId}`)
      .emit('message:new', message);

    return { envelope, message, balanceMinor };
  }

  async claimRedEnvelope(claimerId: string, envelopeId: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const envRes = await client.query(
        `SELECT * FROM ledger.red_envelopes WHERE id = $1 FOR UPDATE`,
        [envelopeId],
      );
      const env = envRes.rows[0];
      if (!env) throw new NotFoundException('Red envelope not found');

      await this.chatService.assertMember(claimerId, env.conversation_id);

      const alreadyClaimed = await client.query(
        `SELECT amount::text AS amount, claimed_at
         FROM ledger.red_envelope_claims
         WHERE envelope_id = $1 AND claimer_id = $2`,
        [envelopeId, claimerId],
      );
      if (alreadyClaimed.rows[0]) {
        throw new ConflictException('You already claimed this Red Envelope');
      }

      const remainingCount = Number(env.remaining_count);
      const remainingAmount = Number(env.remaining_amount);
      if (env.status !== 'OPEN' || remainingCount <= 0 || remainingAmount <= 0) {
        throw new ConflictException('All shares of this Red Envelope have been claimed');
      }

      // Double-average lucky draw split (guaranteed >= 1 minor unit per remaining slot)
      let claimAmount: number;
      if (remainingCount === 1) {
        claimAmount = remainingAmount;
      } else {
        const maxPossible = remainingAmount - (remainingCount - 1);
        const doubleAvg = Math.max(1, Math.floor((remainingAmount / remainingCount) * 2));
        const upperBound = Math.min(maxPossible, doubleAvg);
        claimAmount = Math.floor(Math.random() * upperBound) + 1;
      }

      const escrowAccountId = await this.getSystemAccount(client, 'ESCROW', env.currency);
      const claimerWalletId = await this.ensureUserWallet(client, claimerId, env.currency);

      const { transaction } = await this.postTransfer(client, {
        fromAccountId: escrowAccountId,
        toAccountId: claimerWalletId,
        amountMinor: claimAmount,
        referenceType: 'RED_ENVELOPE',
        referenceId: envelopeId,
        idempotencyKey: `redenv:claim:${envelopeId}:${claimerId}`,
        metadata: { action: 'CLAIM', envelopeId, greeting: env.greeting },
      });

      await client.query(
        `INSERT INTO ledger.red_envelope_claims (envelope_id, claimer_id, amount, transaction_id)
         VALUES ($1, $2, $3, $4)`,
        [envelopeId, claimerId, claimAmount, transaction.id],
      );

      const nextRemainingAmount = remainingAmount - claimAmount;
      const nextRemainingCount = remainingCount - 1;
      const nextStatus = nextRemainingCount === 0 ? 'CLAIMED' : 'OPEN';

      await client.query(
        `UPDATE ledger.red_envelopes
         SET remaining_amount = $1, remaining_count = $2, status = $3
         WHERE id = $4`,
        [nextRemainingAmount, nextRemainingCount, nextStatus, envelopeId],
      );

      const balanceMinor = await this.getAccountBalance(client, claimerWalletId);
      await client.query('COMMIT');

      this.chatGateway.server
        ?.to(`conversation:${env.conversation_id}`)
        .emit('red_envelope:claimed', {
          envelopeId,
          claimerId,
          amountMinor: claimAmount,
          remainingCount: nextRemainingCount,
          status: nextStatus,
        });

      return {
        envelopeId,
        claimedAmountMinor: claimAmount,
        currency: env.currency,
        remainingCount: nextRemainingCount,
        status: nextStatus,
        balanceMinor,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getRedEnvelopeDetails(userId: string, envelopeId: string) {
    const envRes = await this.pool.query(
      `SELECT e.*, u.display_name AS sender_name, u.handle AS sender_handle
       FROM ledger.red_envelopes e
       JOIN public.users u ON u.id = e.sender_id
       WHERE e.id = $1`,
      [envelopeId],
    );
    const env = envRes.rows[0];
    if (!env) throw new NotFoundException('Red envelope not found');

    await this.chatService.assertMember(userId, env.conversation_id);

    const claimsRes = await this.pool.query(
      `SELECT c.claimer_id, c.amount::text AS amount_minor, c.claimed_at,
              u.display_name, u.handle
       FROM ledger.red_envelope_claims c
       JOIN public.users u ON u.id = c.claimer_id
       WHERE c.envelope_id = $1
       ORDER BY c.claimed_at ASC`,
      [envelopeId],
    );

    const claims = claimsRes.rows.map((r) => ({
      claimerId: r.claimer_id,
      displayName: r.display_name,
      handle: r.handle,
      amountMinor: Number(r.amount_minor),
      claimedAt: r.claimed_at,
    }));

    return {
      id: env.id,
      senderId: env.sender_id,
      senderName: env.sender_name,
      senderHandle: env.sender_handle,
      currency: env.currency,
      totalAmountMinor: Number(env.total_amount),
      remainingAmountMinor: Number(env.remaining_amount),
      totalCount: Number(env.total_count),
      remainingCount: Number(env.remaining_count),
      greeting: env.greeting,
      status: env.status,
      myClaim: claims.find((c) => c.claimerId === userId) ?? null,
      claims,
    };
  }
}