import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { db, initDatabase } from '../db.js';
import { alertsRouter } from '../routes/alerts.js';
import { attachUser, signSessionToken } from '../security.js';
import {
  clearObservedPricesForTests,
  evaluateAlertsForLivePrice,
  evaluateAlertsForQuotes,
  setOnAlertsTriggeredHandler,
  type TriggeredAlertEvent,
} from './alertEngine.js';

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

function createTestUser(): { id: string; token: string } {
  const id = `alert-test-${crypto.randomUUID()}`;
  cleanupUserIds.push(id);
  const now = new Date().toISOString();
  const email = `${id}@example.com`;
  db.prepare(
    `INSERT INTO users (
       id, email, canonical_email, name, role, email_verified, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, 'Alert Tester', 'user', 1, 1, ?, ?)`
  ).run(id, email, email, now, now);
  const token = signSessionToken({ userId: id, role: 'user' });
  return { id, token };
}

describe('Interactive Price Alerts: Single Active Alert & Bidirectional Crossing', () => {
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/alerts', alertsRouter);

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
    clearObservedPricesForTests();
    for (const uid of cleanupUserIds) {
      db.prepare('DELETE FROM alert_events WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM alerts WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces a single active alert per (user, symbol) and replaces cleanly without duplicates', async () => {
    const user = createTestUser();

    const first = await reqJson('POST', '/api/alerts', {
      token: user.token,
      body: {
        symbol: 'BTCUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 95000,
        referencePrice: 92000,
      },
    });
    assert.equal(first.status, 201);
    assert.equal(first.data.replaced, false);

    // Replace active BTCUSDT alert with a new threshold
    const second = await reqJson('POST', '/api/alerts', {
      token: user.token,
      body: {
        symbol: 'BTCUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 96500,
        referencePrice: 92000,
      },
    });
    assert.equal(second.status, 201);
    assert.equal(second.data.replaced, true);

    // Setting an alert on ETHUSDT keeps BTCUSDT active (per-instrument limit is 1 each)
    const eth = await reqJson('POST', '/api/alerts', {
      token: user.token,
      body: {
        symbol: 'ETHUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 3200,
        referencePrice: 3100,
      },
    });
    assert.equal(eth.status, 201);

    const listed = await reqJson('GET', '/api/alerts', { token: user.token });
    assert.equal(listed.status, 200);
    const activeBtc = listed.data.alerts.filter(
      (a: any) => a.symbol === 'BTCUSDT' && a.status === 'active'
    );
    const activeEth = listed.data.alerts.filter(
      (a: any) => a.symbol === 'ETHUSDT' && a.status === 'active'
    );
    assert.equal(activeBtc.length, 1);
    assert.equal(activeBtc[0].threshold, 96500);
    assert.equal(activeEth.length, 1);

    const delBtc = await reqJson('DELETE', '/api/alerts/symbol/BTCUSDT', { token: user.token });
    assert.equal(delBtc.status, 200);
    assert.equal(delBtc.data.deleted, 1);
  });

  it('triggers PRICE_CROSS on both upward and downward crossings without duplicate notifications', async () => {
    clearObservedPricesForTests();
    const user = createTestUser();
    const dispatched: TriggeredAlertEvent[] = [];
    setOnAlertsTriggeredHandler((evts) => {
      dispatched.push(...evts);
    });

    // 1. Upward crossing test: start below (90000), alert at 91000
    const upRes = await reqJson('POST', '/api/alerts', {
      token: user.token,
      body: {
        symbol: 'BTCUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 91000,
        referencePrice: 90000,
      },
    });
    assert.equal(upRes.status, 201);

    // Tick still below target -> must NOT trigger
    const t1 = evaluateAlertsForLivePrice({
      symbol: 'BTCUSDT',
      market: 'CRYPTO',
      displayName: 'Bitcoin',
      currency: 'USD',
      price: 90500,
    }).filter((e) => e.userId === user.id);
    assert.equal(t1.length, 0);

    // Tick crosses above target -> must trigger ONCE
    const t2 = evaluateAlertsForLivePrice({
      symbol: 'BTCUSDT',
      market: 'CRYPTO',
      displayName: 'Bitcoin',
      currency: 'USD',
      price: 91025,
    }).filter((e) => e.userId === user.id);
    assert.equal(t2.length, 1);
    assert.equal(t2[0].userId, user.id);
    assert.match(t2[0].message, /crossed above 91000/);

    // Subsequent tick must NOT re-trigger the already triggered alert
    const t3 = evaluateAlertsForLivePrice({
      symbol: 'BTCUSDT',
      market: 'CRYPTO',
      displayName: 'Bitcoin',
      currency: 'USD',
      price: 91500,
    }).filter((e) => e.userId === user.id);
    assert.equal(t3.length, 0);

    // 2. Downward crossing test: start above (3400), alert at 3300 on ETHUSDT
    const downRes = await reqJson('POST', '/api/alerts', {
      token: user.token,
      body: {
        symbol: 'ETHUSDT',
        conditionType: 'PRICE_CROSS',
        threshold: 3300,
        referencePrice: 3400,
      },
    });
    assert.equal(downRes.status, 201);

    const d1 = evaluateAlertsForQuotes([
      {
        symbol: 'ETHUSDT',
        displayName: 'Ethereum',
        market: 'CRYPTO',
        exchange: 'DELTA',
        currency: 'USD',
        status: 'LIVE',
        price: 3320,
        inrPrice: null,
        open: 3400,
        high24h: 3420,
        low24h: 3310,
        prevClose: 3400,
        change: -80,
        changePercent: -2.35,
        volume24h: 1000,
        source: 'Delta',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Delta',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        timestamp: new Date().toISOString(),
      },
    ]).filter((e) => e.userId === user.id);
    assert.equal(d1.length, 0);

    const d2 = evaluateAlertsForLivePrice({
      symbol: 'ETHUSDT',
      market: 'CRYPTO',
      displayName: 'Ethereum',
      currency: 'USD',
      price: 3295,
    }).filter((e) => e.userId === user.id);
    assert.equal(d2.length, 1);
    assert.match(d2[0].message, /dropped below 3300/);

    assert.equal(dispatched.filter((e) => e.userId === user.id).length, 2);
  });
});
