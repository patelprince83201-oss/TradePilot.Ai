import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db, initDatabase } from '../db.js';
import {
  AnalysisQuotaError,
  finalizeAnalysisCredit,
  getSubscriptionSnapshot,
  releaseAnalysisCreditOnFailure,
  reserveAnalysisCredit,
} from './subscriptions.js';

initDatabase();

const createdUserIds: string[] = [];

function createTestUser(role: 'admin' | 'user') {
  const id = `test-${role}-${crypto.randomUUID()}`;
  createdUserIds.push(id);
  const email = `${id}@tradepilot.test`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, canonical_email, name, password_hash, role, email_verified, mobile_verified, is_active, created_at)
     VALUES (?, ?, ?, ?, 'hash', ?, 1, 0, 1, ?)`
  ).run(id, email, email, `Test ${role.toUpperCase()}`, role, nowIso);
  return id;
}

describe('Role-Based AI Analysis Credit & Subscription Enforcement', () => {
  after(() => {
    for (const id of createdUserIds) {
      db.prepare('DELETE FROM ai_analysis_credits_log WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    }
  });

  it('grants Admin unlimited AI analyses without deducting credits or requiring subscription', () => {
    const adminId = createTestUser('admin');
    const snapBefore = getSubscriptionSnapshot(adminId);
    assert.equal(snapBefore.credits.mode, 'ADMIN_UNLIMITED');
    assert.equal(snapBefore.credits.isUnlimited, true);
    assert.equal(snapBefore.credits.subscriptionRequired, false);
    assert.equal(snapBefore.credits.canRunAnalysis, true);

    for (let i = 0; i < 14; i++) {
      const res = reserveAnalysisCredit({
        userId: adminId,
        symbol: i % 2 === 0 ? 'BTCUSDT' : 'ETHUSDT',
        timeframe: '1h',
        idempotencyKey: `admin-run-${i}-${crypto.randomUUID()}`,
      });
      assert.equal(res.chargeType, 'ADMIN_UNLIMITED');
      finalizeAnalysisCredit(adminId, res.ledgerId);
    }

    const snapAfter = getSubscriptionSnapshot(adminId);
    assert.equal(snapAfter.credits.freeUsed, 0);
    assert.equal(snapAfter.credits.freeRemaining, 10);
    assert.equal(snapAfter.credits.isUnlimited, true);
    assert.equal(snapAfter.credits.canRunAnalysis, true);
  });

  it('enforces 10 lifetime free credits for normal users, releases failures, and blocks 11th run with 402', () => {
    const userId = createTestUser('user');
    const snap0 = getSubscriptionSnapshot(userId);
    assert.equal(snap0.credits.mode, 'LIFETIME_FREE');
    assert.equal(snap0.credits.isUnlimited, false);
    assert.equal(snap0.credits.freeRemaining, 10);

    // Failed analysis must not deduct a credit
    const failedRes = reserveAnalysisCredit({
      userId,
      symbol: 'BTCUSDT',
      timeframe: '15m',
      idempotencyKey: `fail-run-${crypto.randomUUID()}`,
    });
    releaseAnalysisCreditOnFailure(userId, failedRes.ledgerId);
    assert.equal(getSubscriptionSnapshot(userId).credits.freeUsed, 0);

    // Complete 10 valid analyses
    for (let i = 0; i < 10; i++) {
      const r = reserveAnalysisCredit({
        userId,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        idempotencyKey: `user-run-${i}-${crypto.randomUUID()}`,
      });
      assert.equal(r.chargeType, 'FREE_LIFETIME_CREDIT');
      finalizeAnalysisCredit(userId, r.ledgerId);
    }

    const snapExhausted = getSubscriptionSnapshot(userId);
    assert.equal(snapExhausted.credits.mode, 'EXHAUSTED_FREE');
    assert.equal(snapExhausted.credits.freeUsed, 10);
    assert.equal(snapExhausted.credits.freeRemaining, 0);
    assert.equal(snapExhausted.credits.subscriptionRequired, true);
    assert.equal(snapExhausted.credits.canRunAnalysis, false);

    assert.throws(
      () =>
        reserveAnalysisCredit({
          userId,
          symbol: 'ETHUSDT',
          timeframe: '4h',
          idempotencyKey: `user-run-11-${crypto.randomUUID()}`,
        }),
      (err: unknown) =>
        err instanceof AnalysisQuotaError &&
        err.statusCode === 402 &&
        err.code === 'FREE_CREDITS_EXHAUSTED'
    );

    // Active Monthly or Yearly Premium allows unlimited AI analyses without daily/cycle blocks
    db.prepare(
      `UPDATE subscriptions
       SET plan_id = 'annual', status = 'active', billing_cycle = 'annual',
           current_period_start = ?, current_period_end = ?
       WHERE user_id = ?`
    ).run(
      new Date().toISOString(),
      new Date(Date.now() + 365 * 86400 * 1000).toISOString(),
      userId
    );
    const snapPaid = getSubscriptionSnapshot(userId);
    assert.equal(snapPaid.isPaidActive, true);
    assert.equal(snapPaid.credits.mode, 'PAID_UNLIMITED');
    assert.equal(snapPaid.credits.isUnlimited, true);
    assert.equal(snapPaid.credits.canRunAnalysis, true);

    for (let i = 0; i < 35; i++) {
      const r = reserveAnalysisCredit({
        userId,
        symbol: 'ETHUSDT',
        timeframe: '1h',
        idempotencyKey: `paid-unlimited-${i}-${crypto.randomUUID()}`,
      });
      assert.equal(r.chargeType, 'PAID_UNLIMITED');
      finalizeAnalysisCredit(userId, r.ledgerId);
    }
  });
});
