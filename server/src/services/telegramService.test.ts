import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { db, initDatabase } from '../db.js';
import { alertsRouter } from '../routes/alerts.js';
import { notificationsRouter } from '../routes/notifications.js';
import { attachUser, signSessionToken } from '../security.js';
import {
  clearObservedPricesForTests,
  setOnAlertsTriggeredHandler,
} from './alertEngine.js';
import { runBackgroundAlertPollCycle } from './alertMonitorService.js';
import {
  dispatchNotificationForEvent,
  dispatchNotificationsForTriggeredAlerts,
} from './notificationService.js';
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

describe('Telegram Bot Notifications for Automatic Chart Price Alerts', () => {
  const origToken = process.env.TELEGRAM_BOT_TOKEN;
  const origChatId = process.env.TELEGRAM_CHAT_ID;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/alerts', alertsRouter);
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
    setOnAlertsTriggeredHandler(null);
    setTelegramTestTransportForTests(null);
    clearObservedPricesForTests();
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
    if (origChatId === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = origChatId;

    for (const uid of cleanupUserIds) {
      db.prepare('DELETE FROM alert_events WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM alerts WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM notification_delivery_log WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM user_notifications WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM notification_preferences WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces auth, validates Telegram Chat ID format, and redacts tokens on error', async () => {
    const regularUser = createTestAccount('user');
    const adminUser = createTestAccount('admin');

    // 1. Unauthenticated rejected with 401
    const unauth = await reqJson('POST', '/api/notifications/telegram/test');
    assert.equal(unauth.status, 401);

    // 2. Normal user without their own linked telegramChatId rejected with 403
    const forbidden = await reqJson('POST', '/api/notifications/telegram/test', {
      token: regularUser.token,
    });
    assert.equal(forbidden.status, 403);

    // 3. Rejects invalid non-numeric Telegram Chat ID
    const badChatId = await reqJson('PUT', '/api/notifications/preferences', {
      token: regularUser.token,
      body: { telegramChatId: 'not_a_chat_id!' },
    });
    assert.equal(badChatId.status, 400);

    // 4. Missing credentials returns clear 400 error without crashing
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    const missingCfg = await reqJson('POST', '/api/notifications/telegram/test', {
      token: adminUser.token,
    });
    assert.equal(missingCfg.status, 400);
    assert.match(missingCfg.data.error, /TELEGRAM_BOT_TOKEN/);
    assert.match(missingCfg.data.error, /TELEGRAM_CHAT_ID/);

    // 5. Token redaction helper scrubs any bot secret patterns
    const redacted = sanitizeTelegramError(
      'request to https://api.telegram.org/bot123456:ABC_SECRET_TOKEN/sendMessage failed',
      '123456:ABC_SECRET_TOKEN'
    );
    assert.equal(redacted.includes('ABC_SECRET_TOKEN'), false);
    assert.match(redacted, /\[REDACTED\]/);
  });

  it('delivers exact Telegram connection test & retries transient Telegram API failures safely', async () => {
    const adminUser = createTestAccount('admin');
    const normalUser = createTestAccount('user');

    const fakeToken = '999000111:TEST_TELEGRAM_SECRET_XYZ';
    const adminEnvChatId = '777888999';
    process.env.TELEGRAM_BOT_TOKEN = fakeToken;
    process.env.TELEGRAM_CHAT_ID = adminEnvChatId;

    let attempts = 0;
    const sentRequests: Array<{ url: string; body: Record<string, any> }> = [];
    setTelegramTestTransportForTests(async ({ url, body }) => {
      attempts += 1;
      // Simulate transient 503 on very first attempt -> verifies retry recovery on 2nd attempt
      if (attempts === 1) {
        return {
          status: 503,
          json: async () => ({ ok: false, description: 'Service temporarily unavailable' }),
        };
      }
      sentRequests.push({ url, body: JSON.parse(body) });
      return {
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 4201 } }),
      };
    });

    // 1. Admin triggers Telegram connection test (recovers cleanly from 503 retry)
    const testRes = await reqJson('POST', '/api/notifications/telegram/test', {
      token: adminUser.token,
    });
    assert.equal(testRes.status, 200);
    assert.equal(testRes.data.ok, true);
    assert.equal(testRes.data.messageId, 4201);
    assert.equal(attempts, 2);
    assert.equal(sentRequests.length, 1);
    assert.equal(sentRequests[0].url, `https://api.telegram.org/bot${fakeToken}/sendMessage`);
    assert.equal(sentRequests[0].body.chat_id, adminEnvChatId);
    assert.equal(sentRequests[0].body.text, TELEGRAM_TEST_MESSAGE);

    // 2. Normal user without linked Chat ID must NOT inherit global TELEGRAM_CHAT_ID
    const unlinkedEvt = await dispatchNotificationForEvent({
      id: `tg-unlinked-evt-${crypto.randomUUID()}`,
      alertId: 'alert-unlinked-1',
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
    assert.equal(unlinkedEvt.channels.telegram, 'skipped_no_telegram_chat_id');
    assert.equal(sentRequests.length, 1);

    // 3. Upstream Telegram 401 failure never leaks bot token to client response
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

  it('monitors active chart alerts 24/7 (even with no browsers open), crosses up & down, prevents duplicates, and isolates multi-user Chat IDs', async () => {
    clearObservedPricesForTests();
    const userA = createTestAccount('user');
    const userB = createTestAccount('user');
    const userUnlinked = createTestAccount('user');

    const fakeToken = '888111222:MULTI_USER_TELEGRAM_SECRET';
    process.env.TELEGRAM_BOT_TOKEN = fakeToken;
    process.env.TELEGRAM_CHAT_ID = '999000999'; // Global admin ID must NEVER receive userA/userB alerts

    const deliveredMessages: Array<{ chatId: string; text: string }> = [];
    setTelegramTestTransportForTests(async ({ body }) => {
      const parsed = JSON.parse(body) as { chat_id: string; text: string };
      deliveredMessages.push({ chatId: parsed.chat_id, text: parsed.text });
      return {
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 7000 + deliveredMessages.length } }),
      };
    });

    // Save distinct Telegram Chat IDs for userA and userB; leave userUnlinked without Chat ID
    const linkA = await reqJson('PUT', '/api/notifications/preferences', {
      token: userA.token,
      body: { telegramChatId: '111222333', telegramEnabled: true, emailEnabled: false },
    });
    assert.equal(linkA.status, 200);
    assert.equal(linkA.data.channelStatus.telegramConfigured, true);

    const linkB = await reqJson('PUT', '/api/notifications/preferences', {
      token: userB.token,
      body: { telegramChatId: '444555666', telegramEnabled: true, emailEnabled: false },
    });
    assert.equal(linkB.status, 200);

    // User A creates BTCUSDT chart alert at $49,000 while price is $48,500
    const alertA = await reqJson('POST', '/api/alerts', {
      token: userA.token,
      body: {
        symbol: 'BTCUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 49000,
        referencePrice: 48500,
      },
    });
    assert.equal(alertA.status, 201);

    // User B creates ETHUSDT chart alert at $3,200 while price is $3,300
    const alertB = await reqJson('POST', '/api/alerts', {
      token: userB.token,
      body: {
        symbol: 'ETHUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 3200,
        referencePrice: 3300,
      },
    });
    assert.equal(alertB.status, 201);

    // Unlinked user also creates BTCUSDT alert at $49,000
    const alertUnlinked = await reqJson('POST', '/api/alerts', {
      token: userUnlinked.token,
      body: {
        symbol: 'BTCUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 49000,
        referencePrice: 48500,
      },
    });
    assert.equal(alertUnlinked.status, 201);

    // Hook notification dispatcher cleanly just as server/src/index.ts does
    setOnAlertsTriggeredHandler(dispatchNotificationsForTriggeredAlerts);

    // Cycle 1: Prices have NOT crossed yet (BTC=48900, ETH=3220) -> zero triggers
    const preCrossEvents = await runBackgroundAlertPollCycle({
      ensureCatalog: async () => {},
      fetchCryptoBatch: async (instruments) =>
        instruments.map((inst) => ({
          symbol: inst.symbol,
          displayName: inst.displayName,
          market: inst.market,
          exchange: inst.exchange,
          currency: inst.quoteCurrency,
          status: 'LIVE' as const,
          price: inst.symbol === 'BTCUSDT' ? 48900 : 3220,
          inrPrice: null,
          open: null,
          high24h: null,
          low24h: null,
          prevClose: null,
          change: null,
          changePercent: null,
          volume24h: null,
          source: 'Delta Exchange',
          licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL' as const,
          attribution: 'Delta',
          supportedTimeframes: ['1h'],
          marketSession: { isOpen: true, label: '24/7' },
          timestamp: new Date().toISOString(),
        })),
    });
    assert.equal(
      preCrossEvents.filter((e) => [userA.id, userB.id, userUnlinked.id].includes(e.userId)).length,
      0
    );
    assert.equal(deliveredMessages.length, 0);

    // Cycle 2: BTC crosses UP ($49,025) and ETH crosses DOWN ($3,180)
    const crossEvents = await runBackgroundAlertPollCycle({
      ensureCatalog: async () => {},
      fetchCryptoBatch: async (instruments) =>
        instruments.map((inst) => ({
          symbol: inst.symbol,
          displayName: inst.displayName,
          market: inst.market,
          exchange: inst.exchange,
          currency: inst.quoteCurrency,
          status: 'LIVE' as const,
          price: inst.symbol === 'BTCUSDT' ? 49025 : 3180,
          inrPrice: null,
          open: null,
          high24h: null,
          low24h: null,
          prevClose: null,
          change: null,
          changePercent: null,
          volume24h: null,
          source: 'Delta Exchange',
          licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL' as const,
          attribution: 'Delta',
          supportedTimeframes: ['1h'],
          marketSession: { isOpen: true, label: '24/7' },
          timestamp: new Date().toISOString(),
        })),
    });
    assert.equal(
      crossEvents.filter((e) => [userA.id, userB.id, userUnlinked.id].includes(e.userId)).length,
      3
    );

    // Wait briefly for async onAlertsTriggeredHandler dispatchNotificationsForTriggeredAlerts completion
    await new Promise((r) => setTimeout(r, 120));

    // Only User A (111222333) and User B (444555666) should receive Telegram messages — NEVER unlinked user or global ID!
    assert.equal(deliveredMessages.length, 2);
    const msgA = deliveredMessages.find((m) => m.chatId === '111222333');
    const msgB = deliveredMessages.find((m) => m.chatId === '444555666');
    const msgGlobal = deliveredMessages.find((m) => m.chatId === '999000999');
    assert.ok(msgA, 'User A must receive their own Telegram alert');
    assert.ok(msgB, 'User B must receive their own Telegram alert');
    assert.equal(msgGlobal, undefined, 'Global TELEGRAM_CHAT_ID must NEVER receive other users alerts');

    // Verify exact required message template for upward and downward crossings
    assert.equal(
      msgA.text,
      [
        '🚨 BTC Price Alert Triggered!',
        '',
        'Bitcoin (BTC) has crossed your alert price of $49,000.',
        '',
        'Current Price: $49,025',
        'Alert Direction: Crossed Above',
        '',
        'Your price alert has been triggered successfully.',
        '',
        'TradePilot.AI',
      ].join('\n')
    );

    assert.equal(
      msgB.text,
      [
        '🚨 ETH Price Alert Triggered!',
        '',
        'Ethereum (ETH) has crossed your alert price of $3,200.',
        '',
        'Current Price: $3,180',
        'Alert Direction: Crossed Below',
        '',
        'Your price alert has been triggered successfully.',
        '',
        'TradePilot.AI',
      ].join('\n')
    );

    // Alerts must now be marked 'triggered' in SQLite so Cycle 3 sends ZERO duplicates
    const statusA = db
      .prepare('SELECT status FROM alerts WHERE user_id = ?')
      .get(userA.id) as { status: string };
    assert.equal(statusA.status, 'triggered');

    const cycle3 = await runBackgroundAlertPollCycle({
      ensureCatalog: async () => {},
      fetchCryptoBatch: async (instruments) =>
        instruments.map((inst) => ({
          symbol: inst.symbol,
          displayName: inst.displayName,
          market: inst.market,
          exchange: inst.exchange,
          currency: inst.quoteCurrency,
          status: 'LIVE' as const,
          price: inst.symbol === 'BTCUSDT' ? 49500 : 3100,
          inrPrice: null,
          open: null,
          high24h: null,
          low24h: null,
          prevClose: null,
          change: null,
          changePercent: null,
          volume24h: null,
          source: 'Delta Exchange',
          licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL' as const,
          attribution: 'Delta',
          supportedTimeframes: ['1h'],
          marketSession: { isOpen: true, label: '24/7' },
          timestamp: new Date().toISOString(),
        })),
    });
    assert.equal(
      cycle3.filter((e) => [userA.id, userB.id, userUnlinked.id].includes(e.userId)).length,
      0
    );
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(deliveredMessages.length, 2);
  });
});
