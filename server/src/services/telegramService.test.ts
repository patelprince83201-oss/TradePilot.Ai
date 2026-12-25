import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { db, initDatabase } from '../db.js';
import { notificationsRouter } from '../routes/notifications.js';
import { attachUser, signSessionToken } from '../security.js';
import { dispatchNotificationForEvent } from './notificationService.js';
import {
  sanitizeTelegramError,
  setTelegramTestTransportForTests,
  TELEGRAM_TEST_MESSAGE,
} from './telegramService.js';

initDatabase();

const cleanupUserIds: string[] = [];
let server: http.Server;
let baseUrl = '';

async function reqJson(
  method: string,
  pathUrl: string,
  opts: { body?: unknown; token?: string } = {}
): Promise<{ status: number; data: Record<string, any> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data };
}

function createTestAccount(role: 'admin' | 'user'): { id: string; token: string } {
  const id = `tg-test-${role}-${crypto.randomUUID()}`;
  cleanupUserIds.push(id);
  const now = new Date().toISOString();
  const email = `${id}@example.com`;
  db.prepare(
    `INSERT INTO users (
       id, email, canonical_email, name, role, email_verified, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`
  ).run(id, email, email, `Telegram ${role}`, role, now, now);
  return { id, token: signSessionToken({ userId: id, role }) };
}

describe('Telegram Bot Notification Integration & Admin RBAC', () => {
  const origToken = process.env.TELEGRAM_BOT_TOKEN;
  const origChatId = process.env.TELEGRAM_CHAT_ID;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/notifications', notificationsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setTelegramTestTransportForTests(null);
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
    if (origChatId === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = origChatId;

    for (const uid of cleanupUserIds) {
      db.prepare('DELETE FROM notification_delivery_log WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM user_notifications WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces auth + admin role on POST /api/notifications/telegram/test and redacts tokens on error', async () => {
    const regularUser = createTestAccount('user');
    const adminUser = createTestAccount('admin');

    // 1. Unauthenticated rejected with 401
    const unauth = await reqJson('POST', '/api/notifications/telegram/test');
    assert.equal(unauth.status, 401);

    // 2. Normal user rejected with 403
    const forbidden = await reqJson('POST', '/api/notifications/telegram/test', {
      token: regularUser.token,
    });
    assert.equal(forbidden.status, 403);

    // 3. Missing credentials returns clear 400 error without crashing
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    const missingCfg = await reqJson('POST', '/api/notifications/telegram/test', {
      token: adminUser.token,
    });
    assert.equal(missingCfg.status, 400);
    assert.match(missingCfg.data.error, /TELEGRAM_BOT_TOKEN/);
    assert.match(missingCfg.data.error, /TELEGRAM_CHAT_ID/);

    // 4. Token redaction helper scrubs any bot secret patterns
    const redacted = sanitizeTelegramError(
      'request to https://api.telegram.org/bot123456:ABC_SECRET_TOKEN/sendMessage failed',
      '123456:ABC_SECRET_TOKEN'
    );
    assert.equal(redacted.includes('ABC_SECRET_TOKEN'), false);
    assert.match(redacted, /\[REDACTED\]/);
  });

  it('delivers exact Telegram test message and routes live admin price alerts to Telegram Bot API', async () => {
    const adminUser = createTestAccount('admin');
    const normalUser = createTestAccount('user');

    const fakeToken = '999000111:TEST_TELEGRAM_SECRET_XYZ';
    const fakeChatId = '777888999';
    process.env.TELEGRAM_BOT_TOKEN = fakeToken;
    process.env.TELEGRAM_CHAT_ID = fakeChatId;

    const sentRequests: Array<{ url: string; body: Record<string, any> }> = [];
    setTelegramTestTransportForTests(async ({ url, body }) => {
      sentRequests.push({ url, body: JSON.parse(body) });
      return {
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 4201 } }),
      };
    });

    // Verify channel status exposes boolean only (never credentials)
    const statusRes = await reqJson('GET', '/api/notifications/preferences', {
      token: adminUser.token,
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.channelStatus.telegramConfigured, true);
    assert.equal(JSON.stringify(statusRes.data).includes(fakeToken), false);
    assert.equal(JSON.stringify(statusRes.data).includes(fakeChatId), false);

    // 1. Admin triggers Telegram connection test
    const testRes = await reqJson('POST', '/api/notifications/telegram/test', {
      token: adminUser.token,
    });
    assert.equal(testRes.status, 200);
    assert.equal(testRes.data.ok, true);
    assert.equal(testRes.data.messageId, 4201);
    assert.equal(sentRequests.length, 1);
    assert.equal(sentRequests[0].url, `https://api.telegram.org/bot${fakeToken}/sendMessage`);
    assert.equal(sentRequests[0].body.chat_id, fakeChatId);
    assert.equal(sentRequests[0].body.text, TELEGRAM_TEST_MESSAGE);

    // 2. Live triggered alert for admin delivers to Telegram
    const adminEvt = await dispatchNotificationForEvent({
      id: `tg-admin-evt-${crypto.randomUUID()}`,
      alertId: 'alert-admin-1',
      userId: adminUser.id,
      symbol: 'BTCUSDT',
      displayName: 'Bitcoin',
      conditionType: 'PRICE_CROSS',
      threshold: 95000,
      currency: 'USD',
      message: 'BTCUSDT crossed above 95000',
      triggeredPrice: 95120,
      createdAt: new Date().toISOString(),
    });
    assert.equal(adminEvt.channels.telegram, 'sent');
    assert.equal(sentRequests.length, 2);
    assert.match(sentRequests[1].body.text, /BTCUSDT/);
    assert.match(sentRequests[1].body.text, /95120 USD/);

    // 3. Normal user alert does NOT spam owner's Telegram chat
    await dispatchNotificationForEvent({
      id: `tg-user-evt-${crypto.randomUUID()}`,
      alertId: 'alert-user-1',
      userId: normalUser.id,
      symbol: 'ETHUSDT',
      displayName: 'Ethereum',
      conditionType: 'PRICE_ABOVE',
      threshold: 3500,
      currency: 'USD',
      message: 'ETHUSDT crossed above 3500',
      triggeredPrice: 3510,
      createdAt: new Date().toISOString(),
    });
    assert.equal(sentRequests.length, 2);

    // 4. Upstream Telegram API failure never leaks bot token to client response
    setTelegramTestTransportForTests(async () => ({
      status: 401,
      json: async () => ({
        ok: false,
        description: `Unauthorized request with token ${fakeToken}`,
      }),
    }));
    const failRes = await reqJson('POST', '/api/notifications/telegram/test', {
      token: adminUser.token,
    });
    assert.equal(failRes.status, 401);
    assert.equal(failRes.data.ok, false);
    assert.equal(String(failRes.data.error).includes(fakeToken), false);
    assert.match(failRes.data.error, /\[REDACTED\]/);
  });
});
