import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { config } from '../config.js';
import { db, initDatabase } from '../db.js';
import { notificationsRouter } from '../routes/notifications.js';
import { attachUser, signSessionToken } from '../security.js';
import { evaluateAlertsForQuotes, setOnAlertsTriggeredHandler } from './alertEngine.js';
import { setOtpTestTransportForTests } from './authService.js';
import {
  dispatchNotificationForEvent,
  dispatchNotificationsForTriggeredAlerts,
  listUserNotifications,
  resolveAuthenticatedUserContact,
  setRealtimeNotificationDispatcher,
} from './notificationService.js';
import {
  encryptWebPushPayload,
  getOrCreateVapidKeys,
  sendWebPushNotification,
  setWebPushTestTransportForTests,
} from './webPushService.js';

initDatabase();

const cleanupUserIds: string[] = [];
const cleanupAlertIds: string[] = [];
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

function createTestUser(opts: {
  name: string;
  email?: string | null;
  emailVerified?: boolean;
  mobile?: string | null;
  mobileVerified?: boolean;
  recoveryEmail?: string | null;
}): { id: string; token: string } {
  const id = `notif-test-${crypto.randomUUID()}`;
  cleanupUserIds.push(id);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       id, email, canonical_email, mobile, canonical_mobile, name, role,
       email_verified, mobile_verified, recovery_email, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    opts.email ?? null,
    opts.email ? opts.email.toLowerCase() : null,
    opts.mobile ?? null,
    opts.mobile ?? null,
    opts.name,
    opts.emailVerified ? 1 : 0,
    opts.mobileVerified ? 1 : 0,
    opts.recoveryEmail ?? null,
    now,
    now
  );
  const token = signSessionToken({ userId: id, role: 'user' });
  return { id, token };
}

function createSubscriberKeys(): {
  p256dh: string;
  auth: string;
  decrypt: (encryptedBody: Buffer) => string;
} {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const uaPublic = ecdh.getPublicKey();
  const authBuf = crypto.randomBytes(16);

  function decrypt(body: Buffer): string {
    const salt = body.subarray(0, 16);
    const idLen = body[20];
    const asPublic = body.subarray(21, 21 + idLen);
    const cipherAndTag = body.subarray(21 + idLen);
    const ciphertext = cipherAndTag.subarray(0, cipherAndTag.length - 16);
    const authTag = cipherAndTag.subarray(cipherAndTag.length - 16);

    const sharedSecret = ecdh.computeSecret(asPublic);
    const info = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authBuf, info, 32));

    const cek = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16)
    );
    const nonce = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12)
    );

    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    // Remove RFC 8291 trailing delimiter 0x02
    assert.equal(plain[plain.length - 1], 0x02);
    return plain.subarray(0, plain.length - 1).toString('utf8');
  }

  return {
    p256dh: uaPublic.toString('base64url'),
    auth: authBuf.toString('base64url'),
    decrypt,
  };
}

describe('Section 9: Free Notification System (Email, Web Push, In-App, Sound)', () => {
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
    setOtpTestTransportForTests(null);
    setWebPushTestTransportForTests(null);
    setRealtimeNotificationDispatcher(null);
    setOnAlertsTriggeredHandler(null);

    for (const aid of cleanupAlertIds) {
      db.prepare('DELETE FROM alerts WHERE id = ?').run(aid);
    }
    for (const uid of cleanupUserIds) {
      db.prepare('DELETE FROM notification_delivery_log WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects unauthenticated access to all notification endpoints', async () => {
    const r1 = await reqJson('GET', '/api/notifications');
    const r2 = await reqJson('PUT', '/api/notifications/preferences', { body: { emailEnabled: false } });
    const r3 = await reqJson('POST', '/api/notifications/push/subscribe', {
      body: { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'x'.repeat(30), auth: 'y'.repeat(16) } },
    });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 401);
  });

  it('identifies the authenticated user email automatically (Gmail & linked-email mobile) and never leaks cross-user', async () => {
    const gmailUser = createTestUser({
      name: 'Gmail Trader',
      email: `gmail-${crypto.randomUUID().slice(0, 8)}@gmail.com`,
      emailVerified: true,
    });
    const mobileWithEmail = createTestUser({
      name: 'Mobile + Recovery',
      mobile: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`,
      mobileVerified: true,
      recoveryEmail: `linked-${crypto.randomUUID().slice(0, 8)}@gmail.com`,
    });
    const mobileOnly = createTestUser({
      name: 'Mobile Only',
      mobile: `+9197${Math.floor(10000000 + Math.random() * 89999999)}`,
      mobileVerified: true,
    });

    const c1 = resolveAuthenticatedUserContact(gmailUser.id);
    assert.equal(c1.emailVerified, true);
    assert.ok(c1.targetEmail?.endsWith('@gmail.com'));

    const c2 = resolveAuthenticatedUserContact(mobileWithEmail.id);
    assert.equal(c2.emailVerified, true);
    assert.ok(c2.targetEmail?.startsWith('linked-'));

    const c3 = resolveAuthenticatedUserContact(mobileOnly.id);
    assert.equal(c3.targetEmail, null);
    assert.equal(c3.emailVerified, false);
  });

  it('encrypts Web Push payloads per RFC 8291 (aes128gcm) and returns VAPID public key without private key', async () => {
    const u = createTestUser({ name: 'Push Tester', email: `push-${crypto.randomUUID().slice(0, 6)}@gmail.com`, emailVerified: true });
    const vapid = getOrCreateVapidKeys();
    assert.ok(vapid.publicKey.length >= 80);

    const keyRes = await reqJson('GET', '/api/notifications/push/vapid-public-key', { token: u.token });
    assert.equal(keyRes.status, 200);
    assert.equal(keyRes.data.publicKey, vapid.publicKey);
    assert.equal((keyRes.data as Record<string, unknown>).privateKey, undefined);

    const subKeys = createSubscriberKeys();
    const payload = { title: 'BTCUSDT Alert', body: 'Crossed 95000 USD', symbol: 'BTCUSDT' };
    const encrypted = encryptWebPushPayload(subKeys, JSON.stringify(payload));
    const decrypted = JSON.parse(subKeys.decrypt(encrypted)) as typeof payload;
    assert.deepEqual(decrypted, payload);

    let seenAuthHeader = '';
    setWebPushTestTransportForTests(async (req) => {
      seenAuthHeader = req.headers.Authorization || '';
      return { status: 201 };
    });

    const pushRes = await sendWebPushNotification(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-id', p256dh: subKeys.p256dh, auth: subKeys.auth },
      payload
    );
    assert.equal(pushRes.ok, true);
    assert.match(seenAuthHeader, /^vapid t=[^,]+, k=/);
    setWebPushTestTransportForTests(null);
  });

  it('prevents duplicate notifications, cleans up 410 Gone push subscriptions, enforces isolation and email quota', async () => {
    const sentEmails: Array<{ to: string; subject: string; text: string }> = [];
    setOtpTestTransportForTests({
      sendEmail: async (mail) => {
        sentEmails.push({ to: mail.to, subject: mail.subject, text: mail.text });
      },
    });

    const userAEmail = `trader-a-${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const userA = createTestUser({ name: 'Trader A', email: userAEmail, emailVerified: true });
    const userB = createTestUser({ name: 'Trader B', email: `trader-b-${crypto.randomUUID().slice(0, 6)}@gmail.com`, emailVerified: true });

    // Subscribe two endpoints for userA: one returns 201, one returns 410 Gone
    const subOk = createSubscriberKeys();
    const subGone = createSubscriberKeys();
    await reqJson('POST', '/api/notifications/push/subscribe', {
      token: userA.token,
      body: {
        endpoint: `https://push.example.com/ok-${crypto.randomUUID()}`,
        keys: { p256dh: subOk.p256dh, auth: subOk.auth },
      },
    });
    const goneEndpoint = `https://push.example.com/gone-${crypto.randomUUID()}`;
    await reqJson('POST', '/api/notifications/push/subscribe', {
      token: userA.token,
      body: {
        endpoint: goneEndpoint,
        keys: { p256dh: subGone.p256dh, auth: subGone.auth },
      },
    });

    setWebPushTestTransportForTests(async (req) => {
      if (req.endpoint === goneEndpoint) return { status: 410, body: 'Gone' };
      return { status: 201 };
    });

    const realtimeReceived: string[] = [];
    setRealtimeNotificationDispatcher((uid, payload) => {
      if (uid === userA.id) realtimeReceived.push(payload.notification.id);
    });

    // Create a real active alert for userA and trigger via evaluateAlertsForQuotes
    const alertId = `alert-test-${crypto.randomUUID()}`;
    cleanupAlertIds.push(alertId);
    db.prepare(
      `INSERT INTO alerts (id, user_id, symbol, market, condition_type, threshold, status, note, created_at)
       VALUES (?, ?, 'BTCUSDT', 'CRYPTO', 'PRICE_ABOVE', 90000, 'active', 'Breakout test', ?)`
    ).run(alertId, userA.id, new Date().toISOString());

    const events = evaluateAlertsForQuotes([
      {
        symbol: 'BTCUSDT',
        displayName: 'Bitcoin',
        market: 'CRYPTO',
        exchange: 'DELTA',
        currency: 'USD',
        status: 'LIVE',
        price: 92500,
        inrPrice: null,
        open: 90000,
        high24h: 93000,
        low24h: 89500,
        prevClose: 90000,
        change: 2500,
        changePercent: 2.77,
        volume24h: 1000,
        source: 'Delta Exchange',
        licenseScope: 'PUBLIC',
        attribution: 'Delta',
        timestamp: new Date().toISOString(),
      },
    ]);
    assert.equal(events.length >= 1, true);
    const targetEvt = events.find((e) => e.alertId === alertId)!;
    assert.ok(targetEvt);

    const firstDispatch = await dispatchNotificationForEvent(targetEvt);
    assert.ok(firstDispatch.notification);
    assert.equal(firstDispatch.channels.inApp, 'sent');
    assert.equal(firstDispatch.channels.push, 'sent_1');
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, userAEmail);
    assert.match(sentEmails[0].text, /90000/);
    assert.match(sentEmails[0].text, /92500/);
    assert.equal(realtimeReceived.length, 1);

    // 410 Gone subscription must have been removed from SQLite
    const remainingSubs = db
      .prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?')
      .all(userA.id) as Array<{ endpoint: string }>;
    assert.equal(remainingSubs.length, 1);
    assert.notEqual(remainingSubs[0].endpoint, goneEndpoint);

    // Second dispatch for the exact same event must NOT duplicate notification or email
    const dupDispatch = await dispatchNotificationForEvent(targetEvt);
    assert.equal(dupDispatch.notification, null);
    assert.equal(dupDispatch.channels.inApp, 'duplicate_prevented');
    assert.equal(sentEmails.length, 1);

    // User B cannot read or mutate User A's notification
    const notifId = firstDispatch.notification.id;
    const crossRead = await reqJson('PATCH', `/api/notifications/${notifId}/read`, { token: userB.token });
    assert.equal(crossRead.status, 404);
    const crossList = await reqJson('GET', '/api/notifications', { token: userB.token });
    assert.equal(crossList.data.notifications.length, 0);

    // User A marks read cleanly
    const ownList = listUserNotifications(userA.id);
    assert.equal(ownList.unreadCount, 1);
    const ownMark = await reqJson('PATCH', `/api/notifications/${notifId}/read`, { token: userA.token });
    assert.equal(ownMark.status, 200);
    assert.equal(ownMark.data.unreadCount, 0);

    // Preferences disable email + inApp; also test daily free limit guard
    const prefRes = await reqJson('PUT', '/api/notifications/preferences', {
      token: userA.token,
      body: { emailEnabled: false, soundEnabled: false, smsEnabled: true },
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.preferences.emailEnabled, false);
    assert.equal(prefRes.data.preferences.soundEnabled, false);
    assert.equal(prefRes.data.preferences.smsEnabled, false);

    // Trigger via dispatchNotificationsForTriggeredAlerts with simulated exhausted free daily limit
    const origLimit = config.notifications.freeEmailDailyLimit;
    try {
      await reqJson('PUT', '/api/notifications/preferences', {
        token: userA.token,
        body: { emailEnabled: true },
      });
      config.notifications.freeEmailDailyLimit = 1; // Already >= 1 sent today
      await dispatchNotificationsForTriggeredAlerts([
        {
          id: `limit-evt-${crypto.randomUUID()}`,
          alertId: alertId,
          userId: userA.id,
          symbol: 'BTCUSDT',
          displayName: 'Bitcoin',
          conditionType: 'PRICE_ABOVE',
          threshold: 95000,
          currency: 'USD',
          message: 'BTCUSDT crossed above 95000 USD',
          triggeredPrice: 95100,
          createdAt: new Date().toISOString(),
        },
      ]);
      // Still only 1 email sent because free daily cap prevented exceeding quota
      assert.equal(sentEmails.length, 1);
    } finally {
      config.notifications.freeEmailDailyLimit = origLimit;
    }
  });
});
