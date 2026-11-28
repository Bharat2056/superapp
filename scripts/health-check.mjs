import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const API_URL = process.env.API_URL || 'http://localhost:3000';
const ES_URL = process.env.ES_URL || 'http://localhost:9200';
const PG_URL =
  process.env.DATABASE_URL ||
  'postgresql://superapp:superapp_dev_password@localhost:5432/superapp';

const results = [];

function logResult(group, name, status, detail = '') {
  const icon = status === 'PASS' ? '✅' : status === 'WARN' ? '⚠️' : '❌';
  results.push({ group, name, status, detail });
  console.log(`${icon} [${group}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function runCheck(group, name, fn) {
  try {
    const detail = await fn();
    logResult(group, name, 'PASS', typeof detail === 'string' ? detail : '');
    return detail;
  } catch (err) {
    logResult(group, name, 'FAIL', err?.message || String(err));
    return null;
  }
}

function readEnvValue(filePath, key) {
  if (!fs.existsSync(filePath)) return null;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq).trim() === key) {
      return trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

async function apiReq(endpoint, options = {}, token = null) {
  const res = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg =
      typeof data === 'object' && data?.message
        ? Array.isArray(data.message)
          ? data.message.join(', ')
          : data.message
        : `HTTP ${res.status}`;
    throw new Error(`${endpoint} -> ${msg}`);
  }
  return data;
}

function loadWorkspacePkg(appDir, pkgName) {
  const pkgJsonPath = path.resolve(appDir, 'package.json');
  const req = createRequire(pathToFileURL(pkgJsonPath));
  return req(pkgName);
}

console.log('\n=================================================');
console.log('   SUPERAPP CONSOLE SYSTEM DIAGNOSTIC (NO PHONE)');
console.log('=================================================\n');

// ------------------------------------------------------------
// 1. FILE & MODULE INVENTORY CHECK (Codebase Availability)
// ------------------------------------------------------------
const expectedFiles = [
  ['API: Auth', 'apps/api/src/modules/auth/auth.service.ts'],
  ['API: Chat & Gateway', 'apps/api/src/modules/chat/chat.gateway.ts'],
  ['API: Ledger', 'apps/api/src/modules/ledger/ledger.service.ts'],
  ['API: Media (S3)', 'apps/api/src/modules/media/media.service.ts'],
  ['API: Moments', 'apps/api/src/modules/moments/moments.service.ts'],
  ['API: Search (ES)', 'apps/api/src/modules/search/search.service.ts'],
  ['API: Mini Programs', 'apps/api/src/modules/mini-programs/mini-programs.service.ts'],
  ['API: Channels', 'apps/api/src/modules/channels/channels.service.ts'],
  ['Mobile: API Client', 'apps/mobile/src/lib/api.ts'],
  ['Mobile: Chat Room', 'apps/mobile/src/app/chat/[id].tsx'],
  ['Mobile: Moments Tab', 'apps/mobile/src/app/(tabs)/moments.tsx'],
  ['Mobile: Discover Tab', 'apps/mobile/src/app/(tabs)/discover.tsx'],
  ['Mobile: Mini App Host (Web)', 'apps/mobile/src/components/MiniAppHost.web.tsx'],
  ['Mobile: Mini App Host (Native)', 'apps/mobile/src/components/MiniAppHost.tsx'],
  ['Mobile: Mini App Screen', 'apps/mobile/src/app/mini-app/[slug].tsx'],
  ['Mobile: Channels Screen', 'apps/mobile/src/app/channels.tsx'],
  ['Mobile: WebRTC Call (Web)', 'apps/mobile/src/components/CallOverlay.web.tsx'],
  ['Mobile: WebRTC Call (Native)', 'apps/mobile/src/components/CallOverlay.tsx'],
  ['Mobile: EAS Build Config', 'apps/mobile/eas.json'],
];

const missingFiles = expectedFiles.filter(([, p]) => !fs.existsSync(p));
if (missingFiles.length === 0) {
  logResult('FILES', 'All 19 Sprint 1–6 modules present on disk', 'PASS');
} else {
  for (const [label, p] of missingFiles) {
    logResult('FILES', `Missing ${label}`, 'FAIL', p);
  }
}

// ------------------------------------------------------------
// 2. INFRASTRUCTURE (API, PostgreSQL, Elasticsearch, S3)
// ------------------------------------------------------------
await runCheck('INFRA', 'NestJS API reachable', async () => {
  const res = await fetch(API_URL, { signal: AbortSignal.timeout(5000) });
  return `HTTP ${res.status} at ${API_URL}`;
});

await runCheck('INFRA', 'PostgreSQL tables (Migrations 001–005)', async () => {
  const { Pool } = loadWorkspacePkg('apps/api', 'pg');
  const pool = new Pool({ connectionString: PG_URL });
  try {
    const expectedTables = [
      'public.users',
      'public.friendships',
      'public.conversations',
      'public.messages',
      'public.message_translations',
      'public.moments',
      'public.moment_likes',
      'public.moment_comments',
      'public.mini_programs',
      'public.channel_videos',
      'ledger.accounts',
      'ledger.transactions',
      'ledger.entries',
    ];
    const res = await pool.query(
      `SELECT table_schema || '.' || table_name AS full_name
       FROM information_schema.tables
       WHERE table_schema IN ('public', 'ledger')`,
    );
    const present = new Set(res.rows.map((r) => r.full_name));
    const missing = expectedTables.filter((t) => !present.has(t));
    if (missing.length > 0) {
      throw new Error(`Missing tables: ${missing.join(', ')}`);
    }
    return `${expectedTables.length}/${expectedTables.length} core tables verified`;
  } finally {
    await pool.end();
  }
});

await runCheck('INFRA', 'Elasticsearch cluster health', async () => {
  const res = await fetch(`${ES_URL}/_cluster/health`, {
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  return `status=${data.status}, nodes=${data.number_of_nodes}`;
});

const s3Endpoint =
  readEnvValue('apps/api/.env', 'S3_ENDPOINT') || 'http://localhost:9000';
await runCheck('INFRA', `S3 / MinIO reachable (${s3Endpoint})`, async () => {
  const res = await fetch(s3Endpoint, { signal: AbortSignal.timeout(5000) });
  // MinIO returns 403 AccessDenied on root GET, which proves it is online
  return `online (HTTP ${res.status})`;
});

// ------------------------------------------------------------
// 3. SPRINT 1: AUTH (OTP + JWT + FRIENDS)
// ------------------------------------------------------------
async function loginDevUser(phone, handle, displayName) {
  const otp = await apiReq('/auth/otp/request', {
    method: 'POST',
    body: JSON.stringify({ phone }),
  });
  if (!otp?.devOtp) throw new Error('No devOtp returned');
  const verified = await apiReq('/auth/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ phone, code: otp.devOtp, handle, displayName }),
  });
  return verified;
}

let u1 = null;
let u2 = null;

await runCheck('SPRINT 1', 'OTP Login for User 1 & User 2', async () => {
  u1 = await loginDevUser('+9779800000001', 'bharat', 'Bharat');
  u2 = await loginDevUser('+9779800000002', 'friend1', 'Friend One');
  const me = await apiReq('/auth/me', {}, u1.accessToken);
  return `Logged in @${me.handle} and @${u2.user.handle}`;
});

let conversationId = null;

if (u1 && u2) {
  await runCheck('SPRINT 1', 'Friend Link & Direct Conversation', async () => {
    await apiReq(
      '/auth/friends/qr',
      { method: 'POST', body: JSON.stringify({ qrToken: u2.user.qr_token }) },
      u1.accessToken,
    ).catch(() => {});

    const convos = await apiReq('/chat/conversations', {}, u1.accessToken);
    if (convos.length > 0) {
      conversationId = convos[0].id;
    } else {
      const created = await apiReq(
        '/chat/conversations',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'DIRECT',
            memberIds: [u2.user.id],
            title: 'Diagnostic Chat',
          }),
        },
        u1.accessToken,
      );
      conversationId = created.id;
    }
    return `conversationId=${conversationId.slice(0, 8)}…`;
  });

  // ------------------------------------------------------------
  // 4. SPRINT 2: DOUBLE-ENTRY LEDGER, P2P & RED ENVELOPES
  // ------------------------------------------------------------
  await runCheck('SPRINT 2', 'Wallet Top-up & P2P Transfer', async () => {
    await apiReq(
      '/ledger/topup',
      { method: 'POST', body: JSON.stringify({ amountMinor: 5000 }) },
      u1.accessToken,
    );
    const tx = await apiReq(
      '/ledger/transfer',
      {
        method: 'POST',
        body: JSON.stringify({
          recipientHandle: u2.user.handle,
          amountMinor: 500,
          note: 'Console diagnostic test',
        }),
      },
      u1.accessToken,
    );
    const wallet = await apiReq('/ledger/wallet', {}, u1.accessToken);
    return `Balance: ${wallet.balanceFormatted} (${wallet.entries.length} ledger entries)`;
  });

  await runCheck('SPRINT 2', 'Red Envelope Create & Claim', async () => {
    if (!conversationId) throw new Error('No conversation available');
    const created = await apiReq(
      '/ledger/red-envelopes',
      {
        method: 'POST',
        body: JSON.stringify({
          conversationId,
          totalAmountMinor: 1000,
          totalCount: 1,
          greeting: 'Debug Red Envelope',
        }),
      },
      u1.accessToken,
    );
    const envId = created.message?.metadata?.redEnvelopeId;
    if (!envId) throw new Error('Missing redEnvelopeId in message metadata');
    const claim = await apiReq(
      `/ledger/red-envelopes/${envId}/claim`,
      { method: 'POST' },
      u2.accessToken,
    );
    return `User 2 claimed ${claim.currency} ${(claim.claimedAmountMinor / 100).toFixed(2)}`;
  });

  // ------------------------------------------------------------
  // 5. SPRINT 3: S3 PRESIGNED UPLOAD, MOMENTS & ELASTICSEARCH
  // ------------------------------------------------------------
  let uploadedKey = null;
  await runCheck('SPRINT 3', 'S3 Pre-signed Upload + Download', async () => {
    const presign = await apiReq(
      '/media/presign-upload',
      {
        method: 'POST',
        body: JSON.stringify({
          folder: 'moments',
          filename: 'debug-check.txt',
          contentType: 'text/plain',
        }),
      },
      u1.accessToken,
    );
    const payload = `superapp-s3-ok-${Date.now()}`;
    const putRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: payload,
      signal: AbortSignal.timeout(8000),
    });
    if (!putRes.ok) throw new Error(`S3 PUT failed: HTTP ${putRes.status}`);

    const getRes = await fetch(presign.downloadUrl, {
      signal: AbortSignal.timeout(8000),
    });
    const downloaded = await getRes.text();
    if (downloaded !== payload) throw new Error('Downloaded S3 body mismatch');
    uploadedKey = presign.key;
    return `Uploaded & verified ${presign.key}`;
  });

  await runCheck('SPRINT 3', 'Moments Feed, Privacy, Like & Comment', async () => {
    const marker = `DebugMoment-${Date.now()}`;
    const moment = await apiReq(
      '/moments',
      {
        method: 'POST',
        body: JSON.stringify({
          content: marker,
          mediaKeys: uploadedKey ? [uploadedKey] : [],
          visibility: 'FRIENDS',
        }),
      },
      u1.accessToken,
    );
    const u2Feed = await apiReq('/moments/feed', {}, u2.accessToken);
    if (!u2Feed.some((m) => m.id === moment.id)) {
      throw new Error('FRIENDS moment not visible to Friend One');
    }
    await apiReq(`/moments/${moment.id}/like`, { method: 'POST' }, u2.accessToken);
    await apiReq(
      `/moments/${moment.id}/comments`,
      { method: 'POST', body: JSON.stringify({ body: 'Verified from console' }) },
      u2.accessToken,
    );
    return `Moment visible to friend, liked & commented`;
  });

  await runCheck('SPRINT 3', 'Elasticsearch Reindex & Global Search', async () => {
    const synced = await apiReq('/search/reindex', { method: 'POST' }, u1.accessToken);
    const found = await apiReq('/search?q=Bharat&type=all', {}, u1.accessToken);
    return `Indexed ${synced.indexed.users}u/${synced.indexed.moments}m/${synced.indexed.messages}msg; hits=${found.users.length} users`;
  });

  // ------------------------------------------------------------
  // 6. SPRINT 4: MINI PROGRAMS & MERCHANT CHECKOUT
  // ------------------------------------------------------------
  await runCheck('SPRINT 4', 'Mini Programs Registry & BILL_PAY Checkout', async () => {
    const list = await apiReq('/mini-programs', {}, u1.accessToken);
    if (list.length === 0) throw new Error('No mini programs seeded');
    const app = await apiReq(`/mini-programs/${list[0].slug}`, {}, u1.accessToken);
    if (!app.htmlBundle?.includes('window.SuperApp')) {
      throw new Error('HTML bundle missing SuperApp bridge calls');
    }
    const pay = await apiReq(
      `/mini-programs/${list[0].slug}/pay`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountMinor: 100,
          orderId: `DBG-${Date.now()}`,
          description: 'Console checkout test',
        }),
      },
      u1.accessToken,
    );
    return `${list.length} apps active; paid tx=${pay.transactionId.slice(0, 8)}…`;
  });

  // ------------------------------------------------------------
  // 7. SPRINT 5: SOCKET.IO CHAT, CACHED TRANSLATION & WEBRTC SIGNALING
  // ------------------------------------------------------------
  await runCheck(
    'SPRINT 5',
    'Socket.IO Real-Time Chat + Translation Cache + WebRTC Signaling',
    async () => {
      const { io } = loadWorkspacePkg('apps/mobile', 'socket.io-client');
      const socketSrc = fs.existsSync('apps/mobile/src/lib/socket.ts')
        ? fs.readFileSync('apps/mobile/src/lib/socket.ts', 'utf8')
        : '';
      const ns = socketSrc.includes('/chat') ? '/chat' : '';
      const targetUrl = `${API_URL}${ns}`;

      const connectUser = (token) =>
        new Promise((resolve, reject) => {
          const s = io(targetUrl, {
            transports: ['websocket'],
            auth: { token },
            extraHeaders: { Authorization: `Bearer ${token}` },
            timeout: 6000,
          });
          const timer = setTimeout(() => {
            s.close();
            reject(new Error(`Socket connect timeout (${targetUrl})`));
          }, 6000);
          s.on('connect', () => {
            clearTimeout(timer);
            resolve(s);
          });
          s.on('connect_error', (err) => {
            clearTimeout(timer);
            s.close();
            reject(err);
          });
        });

      const s1 = await connectUser(u1.accessToken);
      const s2 = await connectUser(u2.accessToken);

      try {
        s1.emit('conversation:join', { conversationId });
        s2.emit('conversation:join', { conversationId });
        await new Promise((r) => setTimeout(r, 300));

        // 1) Real-time message delivery
        const clientMsgId = crypto.randomUUID();
        const msgDelivered = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('message:new timeout')), 5000);
          s2.once('message:new', (msg) => {
            clearTimeout(t);
            resolve(msg);
          });
        });

        s1.emit('message:send', {
          conversationId,
          clientMsgId,
          msgType: 'TEXT',
          body: 'Hello',
        });
        const receivedMsg = await msgDelivered;

        // 2) Cached PostgreSQL translation check (2 calls)
        const tx1 = await apiReq(
          `/chat/messages/${receivedMsg.id}/translate`,
          { method: 'POST', body: JSON.stringify({ targetLang: 'ne' }) },
          u2.accessToken,
        );
        const tx2 = await apiReq(
          `/chat/messages/${receivedMsg.id}/translate`,
          { method: 'POST', body: JSON.stringify({ targetLang: 'ne' }) },
          u2.accessToken,
        );
        if (!tx2.cached) throw new Error('2nd translation did not hit PG cache');

        // 3) WebRTC Signaling offer -> answer -> hangup
        const callId = crypto.randomUUID();
        const offerReceived = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('call:offer timeout')), 5000);
          s2.once('call:offer', (payload) => {
            clearTimeout(t);
            resolve(payload);
          });
        });
        s1.emit('call:offer', {
          conversationId,
          callId,
          callType: 'VIDEO',
          sdp: { type: 'offer', sdp: 'v=0-diagnostic-offer' },
        });
        await offerReceived;

        const answerReceived = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('call:answer timeout')), 5000);
          s1.once('call:answer', (payload) => {
            clearTimeout(t);
            resolve(payload);
          });
        });
        s2.emit('call:answer', {
          conversationId,
          callId,
          sdp: { type: 'answer', sdp: 'v=0-diagnostic-answer' },
        });
        await answerReceived;
        s1.emit('call:hangup', { conversationId, callId });

        return `Msg delivered, NE="${tx1.translatedText}" (cache hit=true), WebRTC offer/answer OK`;
      } finally {
        s1.close();
        s2.close();
      }
    },
  );

  // ------------------------------------------------------------
  // 8. SPRINT 6: SHORT-VIDEO CHANNELS
  // ------------------------------------------------------------
  await runCheck('SPRINT 6', 'Channels S3 Upload, Feed, Like & Comment', async () => {
    const presign = await apiReq(
      '/media/presign-upload',
      {
        method: 'POST',
        body: JSON.stringify({
          folder: 'channels',
          filename: 'debug-clip.mp4',
          contentType: 'video/mp4',
        }),
      },
      u1.accessToken,
    );
    const putRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
      body: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
      signal: AbortSignal.timeout(8000),
    });
    if (!putRes.ok) throw new Error(`Channel S3 PUT failed: HTTP ${putRes.status}`);

    const video = await apiReq(
      '/channels/videos',
      {
        method: 'POST',
        body: JSON.stringify({
          caption: 'Console channel check',
          videoKey: presign.key,
          durationMs: 3000,
        }),
      },
      u1.accessToken,
    );
    const feed = await apiReq('/channels/feed', {}, u2.accessToken);
    if (!feed.some((v) => v.id === video.id)) {
      throw new Error('Created video not returned in /channels/feed');
    }
    await apiReq(`/channels/videos/${video.id}/like`, { method: 'POST' }, u2.accessToken);
    await apiReq(
      `/channels/videos/${video.id}/comments`,
      { method: 'POST', body: JSON.stringify({ body: 'Nice clip!' }) },
      u2.accessToken,
    );
    return `Video published, listed (${feed.length} total), liked & commented`;
  });
}

// ------------------------------------------------------------
// FINAL SUMMARY
// ------------------------------------------------------------
const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;

console.log('\n=================================================');
console.log(`   SUMMARY: ${passed} PASSED  |  ${failed} FAILED`);
console.log('=================================================\n');

if (failed > 0) process.exit(1);