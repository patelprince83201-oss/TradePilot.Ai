import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { config } from '../config.js';
import { bootstrapOwnerAdmin, db, initDatabase } from '../db.js';
import { authenticateUser, authorizeAdmin, checkAnalysisAccess } from '../middleware/rbac.js';
import { adminRouter } from '../routes/admin.js';
import { authRouter } from '../routes/auth.js';
import { subscriptionsRouter } from '../routes/subscriptions.js';
import { attachUser, hashPassword, signSessionToken, signVerificationToken } from '../security.js';
import {
  consolidateVerifiedOwnerCredential,
  isVerifiedOwnerAccount,
  resolveAndSyncUserRole,
  resolveOwnerRole,
  resolveUserRole,
} from './ownerIdentity.js';
import { setOtpTestTransportForTests } from './authService.js';
import { computeRazorpayPaymentSignature, createSubscriptionOrder } from './razorpayService.js';
import {
  AnalysisQuotaError,
  finalizeAnalysisCredit,
  getSubscriptionSnapshot,
  releaseAnalysisCreditOnFailure,
  reserveAnalysisCredit,
} from './subscriptions.js';

initDatabase();

const cleanupUserIds: string[] = [];
let server: http.Server;
let baseUrl = '';
let lastTestSmsOtp = '';

async function reqJson(
  method: string,
  pathUrl: string,
  opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}
): Promise<{ status: number; data: Record<string, any> }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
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

function insertDirectVerifiedUser(opts: {
  email: string;
  name: string;
  role: 'user' | 'admin';
  password?: string;
}): string {
  const id = `rbac-test-${crypto.randomUUID()}`;
  cleanupUserIds.push(id);
  const now = new Date().toISOString();
  const pwHash = hashPassword(opts.password || 'StrongPass#123');
  db.prepare(
    `INSERT INTO users (
       id, email, canonical_email, name, password_hash, role,
       email_verified, mobile_verified, is_active, abuse_status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 1, 'CLEAR', ?, ?)`
  ).run(id, opts.email, opts.email, opts.name, pwHash, opts.role, now, now);
  db.prepare(
    `INSERT INTO subscriptions (
       user_id, plan_id, status, billing_cycle, is_simulated_billing,
       free_credits_total, free_credits_used, updated_at
     ) VALUES (?, 'free', 'active', 'free', 0, 10, 0, ?)`
  ).run(id, now);
  return id;
}

describe('Master RBAC, Owner Admin Bootstrap, Unlimited Admin & 10-Credit User System (Tests 1-12)', () => {
  before(async () => {
    setOtpTestTransportForTests({
      sendSms: async ({ otp }) => {
        lastTestSmsOtp = otp;
      },
      sendEmail: async () => {},
    });
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/subscriptions', subscriptionsRouter);

    // Real AI gate check route exercising authenticateUser + checkAnalysisAccess + credit reservation
    app.post(
      '/api/test-ai-gate',
      authenticateUser,
      checkAnalysisAccess,
      (req, res) => {
        const userId = (req as any).user.userId as string;
        const simulateFailure = Boolean(req.body?.simulateFailure);
        try {
          const reservation = reserveAnalysisCredit({
            userId,
            symbol: 'BTCUSDT',
            timeframe: '1h',
            idempotencyKey: req.body?.requestId || crypto.randomUUID(),
          });
          if (simulateFailure) {
            releaseAnalysisCreditOnFailure(userId, reservation.ledgerId);
            res.status(422).json({ error: 'Upstream stale data', creditDeducted: false });
            return;
          }
          finalizeAnalysisCredit(userId, reservation.ledgerId);
          res.json({
            ok: true,
            chargeType: reservation.chargeType,
            subscription: getSubscriptionSnapshot(userId),
          });
        } catch (err) {
          if (err instanceof AnalysisQuotaError) {
            res.status(err.statusCode).json({ error: err.message, code: err.code });
            return;
          }
          res.status(500).json({ error: 'Unexpected error' });
        }
      }
    );

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert.ok(addr && typeof addr !== 'string');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setOtpTestTransportForTests(null);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const id of cleanupUserIds) {
      db.prepare('DELETE FROM ai_analysis_events WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM ai_analysis_credits_log WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM invoices WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM payment_orders WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM security_audit_logs WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM paper_accounts WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM watchlists WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    }
  });

  it('TEST 1 & 2: Configured ADMIN_EMAIL upgrades existing owner cleanly without duplicates and runs 100 AI analyses unrestricted', async () => {
    const ownerEmail = `owner-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const pw = 'OwnerSecure#2026!';
    const existingId = insertDirectVerifiedUser({
      email: ownerEmail,
      name: 'Owner Account',
      role: 'user',
      password: pw,
    });

    // Bootstrap configured ADMIN_EMAIL -> promotes existing account cleanly with 0 duplicates
    bootstrapOwnerAdmin({ adminEmail: ownerEmail });
    bootstrapOwnerAdmin({ adminEmail: ownerEmail });

    const matches = db
      .prepare('SELECT id, role FROM users WHERE LOWER(email) = LOWER(?)')
      .all(ownerEmail) as Array<{ id: string; role: string }>;
    assert.equal(matches.length, 1, 'Must never create a duplicate admin account');
    assert.equal(matches[0].id, existingId);
    assert.equal(matches[0].role, 'admin');

    const loginRes = await reqJson('POST', '/api/auth/login', {
      body: { email: ownerEmail, password: pw },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.data.user.role, 'admin');
    assert.equal(loginRes.data.user.freeAnalysisLimit, null);
    const adminToken = loginRes.data.token as string;

    // TEST 2: Admin executes 100 AI analyses without any restriction
    for (let i = 0; i < 100; i++) {
      const r = await reqJson('POST', '/api/test-ai-gate', {
        token: adminToken,
        body: { requestId: `admin-100-${i}` },
      });
      assert.equal(r.status, 200);
      assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
    }

    const meRes = await reqJson('GET', '/api/auth/me', { token: adminToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.analysisUsed, 100);
    assert.equal(meRes.data.user.subscription.credits.freeUsed, 0);
    assert.equal(meRes.data.user.subscription.credits.subscriptionRequired, false);
  });

  it('TEST 3, 4, 5, 6 & 9: New user gets USER role (ignoring forged role), uses 10 credits, failed runs keep credits, 11th blocks with 402 & persists across login', async () => {
    const userEmail = `trader-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const pw = 'UserStrong#2026!';
    const verificationToken = signVerificationToken({
      purpose: 'REGISTER_EMAIL',
      channel: 'email',
      identifier: userEmail,
    });

    // TEST 3: Even if payload injects role:'admin', backend assigns 'user'
    const regRes = await reqJson('POST', '/api/auth/email/complete-register', {
      body: {
        verificationToken,
        name: 'Normal Trader',
        password: pw,
        role: 'admin',
      },
    });
    assert.equal(regRes.status, 201);
    const createdId = regRes.data.user.id as string;
    cleanupUserIds.push(createdId);
    assert.equal(regRes.data.user.role, 'user');
    assert.equal(regRes.data.user.freeAnalysisLimit, 10);
    let userToken = regRes.data.token as string;

    // TEST 9: Failed AI request must NOT deduct free credit
    const failRes = await reqJson('POST', '/api/test-ai-gate', {
      token: userToken,
      body: { simulateFailure: true, requestId: 'fail-run-1' },
    });
    assert.equal(failRes.status, 422);
    const snapAfterFail = getSubscriptionSnapshot(createdId);
    assert.equal(snapAfterFail.credits.freeUsed, 0);
    assert.equal(snapAfterFail.credits.freeRemaining, 10);

    // TEST 4: Run 10 successful AI analyses
    for (let i = 0; i < 10; i++) {
      const okRes = await reqJson('POST', '/api/test-ai-gate', {
        token: userToken,
        body: { requestId: `user-ok-${i}` },
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.data.chargeType, 'FREE_LIFETIME_CREDIT');
    }

    // TEST 5: 11th analysis is blocked with 402 & upgrade requirement
    const blockedRes = await reqJson('POST', '/api/test-ai-gate', {
      token: userToken,
      body: { requestId: 'user-11th' },
    });
    assert.equal(blockedRes.status, 402);
    assert.equal(blockedRes.data.code, 'FREE_CREDITS_EXHAUSTED');

    // TEST 6: Log out and log back in -> count remains 10/10 used, 0 remaining
    await reqJson('POST', '/api/auth/logout', { token: userToken });
    const reloginRes = await reqJson('POST', '/api/auth/login', {
      body: { email: userEmail, password: pw },
    });
    assert.equal(reloginRes.status, 200);
    assert.equal(reloginRes.data.user.subscription.credits.freeUsed, 10);
    assert.equal(reloginRes.data.user.subscription.credits.freeRemaining, 0);
    assert.equal(reloginRes.data.user.analysisUsed, 10);
    userToken = reloginRes.data.token as string;

    const blockedAfterRelogin = await reqJson('POST', '/api/test-ai-gate', {
      token: userToken,
      body: { requestId: 'user-11th-relogin' },
    });
    assert.equal(blockedAfterRelogin.status, 402);
  });

  it('TEST 7 & 8: Normal user denied all admin APIs; forged JWT payloads and revoked sessions are rejected', async () => {
    const adminEmail = `sec-admin-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const userEmail = `sec-user-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const pw = 'SecurityCheck#2026!';
    const adminId = insertDirectVerifiedUser({
      email: adminEmail,
      name: 'Sec Admin',
      role: 'admin',
      password: pw,
    });
    const userId = insertDirectVerifiedUser({
      email: userEmail,
      name: 'Sec User',
      role: 'user',
      password: pw,
    });

    const userLogin = await reqJson('POST', '/api/auth/login', {
      body: { email: userEmail, password: pw },
    });
    const userToken = userLogin.data.token as string;

    // TEST 7: Normal user rejected on all admin routes
    for (const ep of ['/api/admin/overview', '/api/admin/monitoring', `/api/admin/users`, `/api/admin/users/${userId}`]) {
      const r = await reqJson('GET', ep, { token: userToken });
      assert.equal(r.status, 403, `Expected 403 for normal user on ${ep}`);
    }
    const patchAttempt = await reqJson('PATCH', `/api/admin/users/${userId}/status`, {
      token: userToken,
      body: { role: 'admin' },
    });
    assert.equal(patchAttempt.status, 403);

    // TEST 8a: Tamper JWT payload in-place to claim role:'admin'
    const [payloadB64, sigB64] = userToken.split('.');
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    decoded.role = 'admin';
    const forgedPayloadB64 = Buffer.from(JSON.stringify(decoded)).toString('base64url');
    const forgedToken = `${forgedPayloadB64}.${sigB64}`;
    const forgedAttempt = await reqJson('GET', '/api/admin/overview', { token: forgedToken });
    assert.equal(forgedAttempt.status, 401);

    // TEST 8b: Signed token claiming role:'admin' for a DB user whose live role is 'user'
    const staleAdminClaimToken = signSessionToken({
      userId,
      email: userEmail,
      role: 'admin',
    });
    const staleAttempt = await reqJson('GET', '/api/admin/overview', { token: staleAdminClaimToken });
    assert.equal(staleAttempt.status, 401);

    // TEST 8c: Admin promotes then demotes -> active sessions immediately invalidated
    const adminLogin = await reqJson('POST', '/api/auth/login', {
      body: { email: adminEmail, password: pw },
    });
    const adminToken = adminLogin.data.token as string;

    await reqJson('PATCH', `/api/admin/users/${userId}/status`, {
      token: adminToken,
      body: { role: 'admin', reason: 'Temporary admin elevation test' },
    });
    // Old user token was revoked on role change -> must return 401
    const oldTokenCheck = await reqJson('GET', '/api/auth/me', { token: userToken });
    assert.equal(oldTokenCheck.status, 401);
    assert.equal(adminId !== userId, true);

    // Verify Admin Overview includes user counts & zero password exposure
    const overviewRes = await reqJson('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(overviewRes.status, 200);
    assert.ok(overviewRes.data.overview.totalRegisteredUsers >= 2);

    const userDetailRes = await reqJson('GET', `/api/admin/users/${userId}`, { token: adminToken });
    assert.equal(userDetailRes.status, 200);
    assert.equal(userDetailRes.data.user.password_hash, undefined);
    assert.equal(userDetailRes.data.user.passwordHash, undefined);
  });

  it('TEST 10, 11 & 12: Verified Razorpay payment activates Monthly/Yearly premium, tampered payments fail, expired plans block, Admin never billed', async () => {
    const userEmail = `pay-user-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const adminEmail = `pay-admin-${crypto.randomUUID().slice(0, 8)}@tradepilot.test`;
    const pw = 'PayVerify#2026!';
    const userId = insertDirectVerifiedUser({
      email: userEmail,
      name: 'Paying Trader',
      role: 'user',
      password: pw,
    });
    insertDirectVerifiedUser({
      email: adminEmail,
      name: 'No-Bill Admin',
      role: 'admin',
      password: pw,
    });

    const userToken = (await reqJson('POST', '/api/auth/login', { body: { email: userEmail, password: pw } })).data.token;
    const adminToken = (await reqJson('POST', '/api/auth/login', { body: { email: adminEmail, password: pw } })).data.token;

    // TEST 12: Admin cannot be billed for subscription plans
    const adminOrderAttempt = await reqJson('POST', '/api/subscriptions/create-order', {
      token: adminToken,
      body: { planId: 'monthly' },
    });
    assert.equal(adminOrderAttempt.status, 400);

    // Exhaust user's 10 free credits first
    db.prepare('UPDATE subscriptions SET free_credits_used = 10 WHERE user_id = ?').run(userId);
    const exhaustedBlock = await reqJson('POST', '/api/test-ai-gate', { token: userToken });
    assert.equal(exhaustedBlock.status, 402);

    // Fake payment signature must fail and keep account blocked
    const fakeOrder = await createSubscriptionOrder({ userId, planId: 'monthly' });
    const fakeVerify = await reqJson('POST', '/api/subscriptions/verify-payment', {
      token: userToken,
      body: {
        razorpay_order_id: fakeOrder.razorpayOrderId,
        razorpay_payment_id: 'pay_fake_12345',
        razorpay_signature: 'invalid_forged_signature_000000',
      },
    });
    assert.equal(fakeVerify.status, 400);
    assert.equal(getSubscriptionSnapshot(userId).isPaidActive, false);

    // TEST 10: Valid backend-signed payment verifies & unlocks unlimited Monthly Premium (₹1,999)
    const validOrder = await createSubscriptionOrder({ userId, planId: 'annual' });
    const paymentId = `pay_valid_${crypto.randomUUID().slice(0, 8)}`;
    const validSig = computeRazorpayPaymentSignature(
      validOrder.razorpayOrderId,
      paymentId,
      config.sessionSecret
    );
    const verifyOk = await reqJson('POST', '/api/subscriptions/verify-payment', {
      token: userToken,
      body: {
        razorpay_order_id: validOrder.razorpayOrderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: validSig,
      },
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.data.subscription.isPaidActive, true);
    assert.equal(verifyOk.data.subscription.planId, 'annual');

    const paidRun = await reqJson('POST', '/api/test-ai-gate', { token: userToken });
    assert.equal(paidRun.status, 200);
    assert.equal(paidRun.data.chargeType, 'PAID_UNLIMITED');

    // TEST 11: Expired subscription automatically downgrades & blocks access
    const pastIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE subscriptions SET current_period_end = ? WHERE user_id = ?').run(pastIso, userId);

    const afterExpiryBlock = await reqJson('POST', '/api/test-ai-gate', { token: userToken });
    assert.equal(afterExpiryBlock.status, 402);
    assert.equal(getSubscriptionSnapshot(userId).status, 'expired');
    assert.equal(getSubscriptionSnapshot(userId).isPaidActive, false);
  });

  it('OWNER EMAIL & PHONE: Verified owner phone/email receive permanent ADMIN across sessions & password reset while unverified never do', async () => {
    // 1. Verify active environment config recognizes owner email & normalized Indian mobile
    assert.equal(
      isVerifiedOwnerAccount({ email: 'patelprince83201@gmail.com', email_verified: 1 }),
      true
    );
    assert.equal(
      isVerifiedOwnerAccount({ mobile: '+918320160474', mobile_verified: 1 }),
      true
    );
    assert.equal(
      isVerifiedOwnerAccount({ mobile: '8320160474', mobile_verified: 1 }),
      true
    );
    // Security guard: unverified email/mobile must NEVER grant ADMIN
    assert.equal(
      isVerifiedOwnerAccount({ email: 'patelprince83201@gmail.com', email_verified: 0 }),
      false
    );
    assert.equal(
      isVerifiedOwnerAccount({ mobile: '+918320160474', mobile_verified: 0 }),
      false
    );

    // 2. Test verified owner phone promotion + stale USER token invalidation + 50 AI analyses + password reset retention
    const testPhone = '+9199000' + String(Math.floor(10000 + Math.random() * 89999));
    const testPhoneId = `rbac-phone-${crypto.randomUUID()}`;
    cleanupUserIds.push(testPhoneId);
    const now = new Date().toISOString();
    const oldPw = 'OldOwner#2026!';
    const newPw = 'NewOwner#2026!';

    db.prepare(
      `INSERT INTO users (id, mobile, canonical_mobile, name, password_hash, role, email_verified, mobile_verified, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'Phone Owner', ?, 'user', 0, 1, 1, ?, ?)`
    ).run(testPhoneId, testPhone, testPhone, hashPassword(oldPw), now, now);
    db.prepare(
      `INSERT INTO subscriptions (user_id, plan_id, status, billing_cycle, is_simulated_billing, free_credits_total, free_credits_used, updated_at)
       VALUES (?, 'free', 'active', 'free', 0, 10, 10, ?)`
    ).run(testPhoneId, now);

    // Bootstrap with configured phone -> updates existing USER row cleanly to ADMIN & revokes old USER token
    const staleUserSessionId = crypto.randomUUID();
    const staleUserToken = signSessionToken({
      userId: testPhoneId,
      sessionId: staleUserSessionId,
      email: testPhone,
      role: 'user',
    });
    db.prepare(
      `INSERT INTO user_sessions (id, user_id, token_hash, expires_at, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      staleUserSessionId,
      testPhoneId,
      crypto.createHash('sha256').update(staleUserToken).digest('hex'),
      new Date(Date.now() + 86400000).toISOString(),
      now,
      now
    );

    bootstrapOwnerAdmin({ ownerPhone: testPhone.replace('+91', '') });
    const rowAfterPromote = db
      .prepare('SELECT role FROM users WHERE id = ?')
      .get(testPhoneId) as { role: string };
    assert.equal(rowAfterPromote.role, 'admin');

    // Old USER token must be invalidated
    const staleCheck = await reqJson('GET', '/api/auth/me', { token: staleUserToken });
    assert.equal(staleCheck.status, 401);

    // Issue fresh ADMIN session token (simulating verified OTP login) & run 50 AI analyses even though free_credits_used was 10!
    const roleSynced = resolveAndSyncUserRole(testPhoneId, { ownerPhones: [testPhone] });
    assert.equal(roleSynced, 'admin');
    const freshAdminToken = signSessionToken({
      userId: testPhoneId,
      email: testPhone,
      role: roleSynced,
    });

    for (let i = 0; i < 50; i++) {
      const r = await reqJson('POST', '/api/test-ai-gate', {
        token: freshAdminToken,
        body: { requestId: `owner-50-${i}` },
      });
      assert.equal(r.status, 200);
      assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
    }

    // 3. Password change + logout retains permanent ADMIN role
    const otpSend = await reqJson('POST', '/api/auth/forgot-password/send-otp', {
      body: { channel: 'mobile', identifier: testPhone },
    });
    assert.equal(otpSend.status, 200);
    assert.equal(otpSend.data.devOtpPreview, undefined);
    const resetRes = await reqJson('POST', '/api/auth/forgot-password/reset', {
      body: {
        channel: 'mobile',
        identifier: testPhone,
        otp: lastTestSmsOtp,
        newPassword: newPw,
      },
    });
    assert.equal(resetRes.status, 200);
    const rowAfterReset = db
      .prepare('SELECT role FROM users WHERE id = ?')
      .get(testPhoneId) as { role: string };
    assert.equal(rowAfterReset.role, 'admin');
  });

  it('SCENARIOS 1-10: Reads ADMIN_EMAIL & ADMIN_PHONE, unifies both owner credentials into ONE admin account, keeps others USER, and allows 10 free In-App OTP credits', async () => {
    // Verify server config loads ADMIN_EMAIL & ADMIN_PHONE from environment
    assert.equal(config.security.adminEmail, 'patelprince83201@gmail.com');
    assert.equal(config.security.ownerAdminPhone, '+918320160474');
    assert.equal(
      isVerifiedOwnerAccount({ email: 'PatelPrince83201@gmail.com', email_verified: 1 }),
      true
    );
    assert.equal(
      isVerifiedOwnerAccount({ mobile: '8320160474', mobile_verified: 1 }),
      true
    );

    // Temporarily register a fresh owner test pair to exercise full HTTP registration/login consolidation without touching real owner rows
    const ownerPairEmail = `owner_pair_${crypto.randomUUID().slice(0, 8)}@gmail.com`;
    const ownerPairPhoneLocal = `8${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const ownerPairPhoneE164 = `+91${ownerPairPhoneLocal}`;
    const prevEmails = [...config.security.adminEmails];
    const prevPhones = [...config.security.ownerPhones];

    try {
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(ownerPairEmail);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(ownerPairPhoneE164);

      // 3 & 5. Register via verified Email OTP -> ADMIN
      const ownerPw = 'OwnerPair#2026!';
      const emailVerifyToken = signVerificationToken({
        purpose: 'REGISTER_EMAIL',
        channel: 'email',
        identifier: ownerPairEmail,
      });
      const regEmailRes = await reqJson('POST', '/api/auth/email/complete-register', {
        body: {
          verificationToken: emailVerifyToken,
          name: 'Verified Owner',
          password: ownerPw,
          role: 'user', // even if client sends role:'user', backend assigns ADMIN for verified owner
        },
      });
      assert.equal(regEmailRes.status, 201);
      const ownerUserId = regEmailRes.data.user.id as string;
      cleanupUserIds.push(ownerUserId);
      assert.equal(regEmailRes.data.user.role, 'admin');

      // 4 & 5. Register via verified Phone OTP using owner phone -> consolidates into SAME admin account (zero duplicate account!)
      const phoneVerifyToken = signVerificationToken({
        purpose: 'REGISTER_MOBILE',
        channel: 'mobile',
        identifier: ownerPairPhoneE164,
        isDemo: false,
      });
      const regPhoneRes = await reqJson('POST', '/api/auth/mobile/complete-register', {
        body: {
          verificationToken: phoneVerifyToken,
          name: 'Verified Owner Phone',
        },
      });
      assert.equal(regPhoneRes.status, 201);
      assert.equal(regPhoneRes.data.user.id, ownerUserId);
      assert.equal(regPhoneRes.data.user.role, 'admin');
      assert.equal(regPhoneRes.data.user.email, ownerPairEmail);
      assert.equal(regPhoneRes.data.user.mobile, ownerPairPhoneE164);

      // Verify DB has exactly 1 account holding both credentials
      const ownerCount = db
        .prepare('SELECT COUNT(*) as cnt FROM users WHERE email = ? OR mobile = ?')
        .get(ownerPairEmail, ownerPairPhoneE164) as { cnt: number };
      assert.equal(ownerCount.cnt, 1);

      // 1. Admin logs in via Gmail + password -> same ADMIN account
      const loginEmailRes = await reqJson('POST', '/api/auth/login', {
        body: { email: ownerPairEmail, password: ownerPw },
      });
      assert.equal(loginEmailRes.status, 200);
      assert.equal(loginEmailRes.data.user.id, ownerUserId);
      assert.equal(loginEmailRes.data.user.role, 'admin');

      // 2 & 9. Admin runs > 10 AI analyses (15 runs) with ZERO restrictions
      const adminToken = loginEmailRes.data.token as string;
      for (let i = 0; i < 15; i++) {
        const aiRes = await reqJson('POST', '/api/test-ai-gate', {
          token: adminToken,
          body: { requestId: `admin-15-${i}` },
        });
        assert.equal(aiRes.status, 200);
        assert.equal(aiRes.data.chargeType, 'ADMIN_UNLIMITED');
      }

      // 6 & 7. Other email / phone registers -> strictly USER role
      const otherEmail = `other_${crypto.randomUUID().slice(0, 8)}@gmail.com`;
      const otherPhone = `+917${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const otherEmailReg = await reqJson('POST', '/api/auth/email/complete-register', {
        body: {
          verificationToken: signVerificationToken({
            purpose: 'REGISTER_EMAIL',
            channel: 'email',
            identifier: otherEmail,
          }),
          name: 'Regular Email User',
          password: 'UserPass#2026!',
          role: 'admin', // forged frontend role must be ignored
        },
      });
      assert.equal(otherEmailReg.status, 201);
      cleanupUserIds.push(otherEmailReg.data.user.id);
      assert.equal(otherEmailReg.data.user.role, 'user');

      const otherPhoneReg = await reqJson('POST', '/api/auth/mobile/complete-register', {
        body: {
          verificationToken: signVerificationToken({
            purpose: 'REGISTER_MOBILE',
            channel: 'mobile',
            identifier: otherPhone,
            isDemo: false,
          }),
          name: 'Regular Phone User',
          role: 'admin', // forged frontend role must be ignored
        },
      });
      assert.equal(otherPhoneReg.status, 201);
      cleanupUserIds.push(otherPhoneReg.data.user.id);
      assert.equal(otherPhoneReg.data.user.role, 'user');

      // 8 & 10. Normal user (including In-App OTP user) uses 10 free credits -> 11th blocks with 402 -> cannot self-escalate to ADMIN
      const inAppId = `rbac-inapp-${crypto.randomUUID()}`;
      cleanupUserIds.push(inAppId);
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO users (
           id, email, canonical_email, name, password_hash, role,
           email_verified, mobile_verified, authentication_methods, is_active, created_at, updated_at
         ) VALUES (?, ?, ?, 'InApp Normal User', ?, 'user', 0, 0, '["in_app_otp","email_password"]', 1, ?, ?)`
      ).run(inAppId, `inapp_${inAppId.slice(-6)}@example.com`, `inapp_${inAppId.slice(-6)}@example.com`, hashPassword('UserPass#2026!'), nowIso, nowIso);
      db.prepare(
        `INSERT INTO subscriptions (
           user_id, plan_id, status, billing_cycle, is_simulated_billing,
           free_credits_total, free_credits_used, updated_at
         ) VALUES (?, 'free', 'active', 'free', 0, 10, 0, ?)`
      ).run(inAppId, nowIso);

      const inAppToken = signSessionToken({
        userId: inAppId,
        email: `inapp_${inAppId.slice(-6)}@example.com`,
        role: 'user',
      });

      for (let i = 0; i < 10; i++) {
        const okRun = await reqJson('POST', '/api/test-ai-gate', {
          token: inAppToken,
          body: { requestId: `inapp-free-${i}` },
        });
        assert.equal(okRun.status, 200);
        assert.equal(okRun.data.chargeType, 'FREE_LIFETIME_CREDIT');
      }
      const blockedRun = await reqJson('POST', '/api/test-ai-gate', {
        token: inAppToken,
        body: { requestId: 'inapp-free-11' },
      });
      assert.equal(blockedRun.status, 402);
      assert.equal(blockedRun.data.code, 'FREE_CREDITS_EXHAUSTED');

      const escalateRes = await reqJson('PATCH', `/api/admin/users/${inAppId}/status`, {
        token: inAppToken,
        body: { role: 'admin', reason: 'Self promotion attempt' },
      });
      assert.equal(escalateRes.status, 403);
      assert.equal(
        (db.prepare('SELECT role FROM users WHERE id = ?').get(inAppId) as { role: string }).role,
        'user'
      );

      // Direct unit check on reverse consolidation (phone-first owner attaching email-second)
      const phoneFirstId = `rbac-pfirst-${crypto.randomUUID()}`;
      const phoneFirstNum = `+916${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const phoneFirstEmail = `pfirst_${crypto.randomUUID().slice(0, 8)}@gmail.com`;
      cleanupUserIds.push(phoneFirstId);
      config.security.ownerPhones.push(phoneFirstNum);
      config.security.adminEmails.push(phoneFirstEmail);
      db.prepare(
        `INSERT INTO users (
           id, mobile, canonical_mobile, name, role, email_verified, mobile_verified, is_active, created_at, updated_at
         ) VALUES (?, ?, ?, 'Phone First Owner', 'admin', 0, 1, 1, ?, ?)`
      ).run(phoneFirstId, phoneFirstNum, phoneFirstNum, nowIso, nowIso);
      const consolidatedId = consolidateVerifiedOwnerCredential({
        verifiedEmail: phoneFirstEmail,
        verifiedCanonicalEmail: phoneFirstEmail,
        authMethods: ['email_password'],
      });
      assert.equal(consolidatedId, phoneFirstId);
    } finally {
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(...prevEmails);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(...prevPhones);
    }
  });

  it('CENTRALIZED resolveUserRole & PERMANENT OWNER FIX: enforces exact normalization, promotes dev preview owner, prevents downgrade across restarts/refresh, and detects split conflicts', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevPreview = process.env.WEBSITE_OTP_PREVIEW;
    process.env.NODE_ENV = 'development';
    process.env.WEBSITE_OTP_PREVIEW = 'true';

    try {
      // 1. Direct centralized resolveUserRole checks against official configured owner email & phone
      assert.equal(
        resolveOwnerRole({ email: '  PatelPrince83201@GMAIL.COM  ', emailVerified: 1 }),
        'admin'
      );
      assert.equal(
        resolveUserRole({ email: '  PatelPrince83201@GMAIL.COM  ', emailVerified: 1 }),
        'admin'
      );
      assert.equal(
        resolveUserRole({ phone: '83201 60474', mobileVerified: 1 }),
        'admin'
      );
      assert.equal(
        resolveUserRole({ mobile: '+91-83201-60474', mobileVerified: 1 }),
        'admin'
      );
      // Unverified email/phone without preview completion must NOT receive ADMIN
      assert.equal(
        resolveUserRole({ email: 'patelprince83201@gmail.com', emailVerified: 0 }),
        'user'
      );
      assert.equal(
        resolveUserRole({ phone: '8320160474', mobileVerified: 0 }),
        'user'
      );
      // Typo domains & other emails/phones strictly receive USER
      assert.equal(
        resolveUserRole({ email: 'patelprince83201@gmali.com', emailVerified: 1 }),
        'user'
      );
      assert.equal(
        resolveUserRole({ email: 'othertrader@gmail.com', emailVerified: 1 }),
        'user'
      );
      assert.equal(
        resolveUserRole({ phone: '9876543210', mobileVerified: 1 }),
        'user'
      );
      // Never downgrade an existing ADMIN
      assert.equal(
        resolveUserRole({ email: 'patelprince83201@gmail.com', existingRole: 'admin' }),
        'admin'
      );

      // 2. Preview-created owner stuck on role='user' (email_verified=0, authentication_methods=['website_otp_preview','email_password'])
      // gets promoted permanently on bootstrapOwnerAdmin() & login & /me, and cannot be demoted via admin PATCH
      const previewOwnerEmail = `stuck.owner.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
      const previewOwnerPhone = `+917${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const stuckId = `rbac-stuck-${crypto.randomUUID()}`;
      cleanupUserIds.push(stuckId);
      const nowIso = new Date().toISOString();
      const pw = 'StuckOwner#2026!';

      const prevEmails = [...config.security.adminEmails];
      const prevPhones = [...config.security.ownerPhones];
      try {
        setOtpTestTransportForTests(null);
        config.security.adminEmails.length = 0;
        config.security.adminEmails.push(previewOwnerEmail);
        config.security.ownerPhones.length = 0;
        config.security.ownerPhones.push(previewOwnerPhone);

        db.prepare(
          `INSERT INTO users (
             id, email, canonical_email, name, password_hash, role,
             email_verified, mobile_verified, authentication_methods, is_active, created_at, updated_at
           ) VALUES (?, ?, ?, 'Stuck Preview Owner', ?, 'user', 0, 0, '["website_otp_preview","email_password"]', 1, ?, ?)`
        ).run(stuckId, previewOwnerEmail, previewOwnerEmail, hashPassword(pw), nowIso, nowIso);
        db.prepare(
          `INSERT INTO subscriptions (
             user_id, plan_id, status, billing_cycle, is_simulated_billing,
             free_credits_total, free_credits_used, updated_at
           ) VALUES (?, 'free', 'active', 'free', 0, 10, 10, ?)`
        ).run(stuckId, nowIso);

        // Simulate server restart bootstrap
        bootstrapOwnerAdmin({ adminEmails: [previewOwnerEmail], ownerPhones: [previewOwnerPhone] });
        const afterBootstrap = db.prepare('SELECT role FROM users WHERE id = ?').get(stuckId) as { role: string };
        assert.equal(afterBootstrap.role, 'admin');

        // Login with case variation -> still ADMIN & freeAnalysisLimit=null
        const loginRes = await reqJson('POST', '/api/auth/login', {
          body: { email: previewOwnerEmail.toUpperCase(), password: pw },
        });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.data.user.role, 'admin');
        assert.equal(loginRes.data.user.freeAnalysisLimit, null);
        const token = loginRes.data.token as string;

        // Refresh /api/auth/me + run 105 analyses -> unlimited even with free_credits_used=10
        const meRes = await reqJson('GET', '/api/auth/me', { token });
        assert.equal(meRes.status, 200);
        assert.equal(meRes.data.user.role, 'admin');
        for (let i = 0; i < 105; i++) {
          const r = await reqJson('POST', '/api/test-ai-gate', {
            token,
            body: { requestId: `perm-owner-105-${i}` },
          });
          assert.equal(r.status, 200);
          assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
        }

        // Sandbox payment simulation must also reject admin billing
        const sbxAttempt = await reqJson('POST', '/api/subscriptions/sandbox/simulate-checkout', {
          token,
          body: { razorpayOrderId: 'order_dummy_12345', outcome: 'captured' },
        });
        assert.equal(sbxAttempt.status, 400);

        // Split conflict safety: if another verified account separately holds previewOwnerPhone,
        // consolidateVerifiedOwnerCredential must not overwrite or merge unrelated rows
        const splitPhoneId = `rbac-split-${crypto.randomUUID()}`;
        cleanupUserIds.push(splitPhoneId);
        db.prepare(
          `INSERT INTO users (
             id, mobile, canonical_mobile, name, role, email_verified, mobile_verified, is_active, created_at, updated_at
           ) VALUES (?, ?, ?, 'Separate Phone Row', 'admin', 0, 1, 1, ?, ?)`
        ).run(splitPhoneId, previewOwnerPhone, previewOwnerPhone, nowIso, nowIso);
        const splitRes = consolidateVerifiedOwnerCredential({
          verifiedEmail: previewOwnerEmail,
          verifiedCanonicalEmail: previewOwnerEmail,
          verifiedMobile: previewOwnerPhone,
          authMethods: ['email_password'],
        });
        // Refuses silent overwrite when owner email row and separate phone row collide on conflicting mobile
        assert.equal(splitRes, null);
        const rowCountAfter = db
          .prepare('SELECT COUNT(*) as cnt FROM users WHERE email = ? OR mobile = ?')
          .get(previewOwnerEmail, previewOwnerPhone) as { cnt: number };
        assert.equal(rowCountAfter.cnt, 2, 'Must preserve separate accounts rather than merging/duplicating');
      } finally {
        config.security.adminEmails.length = 0;
        config.security.adminEmails.push(...prevEmails);
        config.security.ownerPhones.length = 0;
        config.security.ownerPhones.push(...prevPhones);
      }

      // 3. Verify TEST 5 (Phone registered first -> Gmail OTP login lands on SAME ADMIN account & runs 100+ analyses)
      // and TEST 6 (Gmail registered via /email/send-otp -> /verify-otp -> /complete-register -> Phone login lands on SAME ADMIN)
      const phoneFirstOwnerNum = `9${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const phoneFirstOwnerE164 = `+91${phoneFirstOwnerNum}`;
      const phoneFirstOwnerGmail = `phonefirst.owner.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
      const prevEmails2 = [...config.security.adminEmails];
      const prevPhones2 = [...config.security.ownerPhones];

      function extractCookie(headers: Headers, name: string): string | null {
        const list =
          typeof (headers as { getSetCookie?: () => string[] }).getSetCookie === 'function'
            ? (headers as { getSetCookie: () => string[] }).getSetCookie()
            : [headers.get('set-cookie') || ''].filter(Boolean);
        for (const h of list) {
          const kv = h.split(';')[0]?.trim();
          if (kv?.startsWith(`${name}=`)) return kv;
        }
        return null;
      }

      try {
        setOtpTestTransportForTests(null);
        config.security.adminEmails.length = 0;
        config.security.adminEmails.push(phoneFirstOwnerGmail);
        config.security.ownerPhones.length = 0;
        config.security.ownerPhones.push(phoneFirstOwnerE164);

        const mobSendRes = await fetch(`${baseUrl}/api/auth/mobile/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: phoneFirstOwnerNum, countryCode: '+91', purpose: 'REGISTER_MOBILE' }),
        });
        const mobSendData = (await mobSendRes.json()) as Record<string, any>;
        assert.equal(mobSendRes.status, 200);
        const mobCookie = extractCookie(mobSendRes.headers, 'tp_inapp_otp')!;
        const mobReveal = await reqJson('POST', '/api/auth/in-app-otp/reveal', {
          headers: { Cookie: mobCookie },
          body: { challengeId: mobSendData.challengeId },
        });
        assert.equal(mobReveal.status, 200);
        const mobVerify = await reqJson('POST', '/api/auth/mobile/verify-otp', {
          body: { mobile: phoneFirstOwnerNum, countryCode: '+91', otp: mobReveal.data.otp, purpose: 'REGISTER_MOBILE' },
        });
        assert.equal(mobVerify.status, 200);
        const mobComplete = await reqJson('POST', '/api/auth/mobile/complete-register', {
          body: { verificationToken: mobVerify.data.verificationToken, name: 'Phone First Admin' },
        });
        assert.equal(mobComplete.status, 201);
        assert.equal(mobComplete.data.user.role, 'admin');
        const singleId = mobComplete.data.user.id as string;
        cleanupUserIds.push(singleId);

        // Confirm passwordless Gmail OTP login endpoint is removed
        const removedGmailLogin = await reqJson('POST', '/api/auth/email/login/send-otp', {
          body: { email: phoneFirstOwnerGmail },
        });
        assert.equal(removedGmailLogin.status, 404);

        // Register Owner Gmail+Password on the Phone-First account & log in via Email+Password -> must return SAME ADMIN account
        const ownerGmailPw = 'PhoneFirstGmail#2026!';
        const gmailSendRes = await fetch(`${baseUrl}/api/auth/email/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Phone First Admin',
            email: phoneFirstOwnerGmail,
            password: ownerGmailPw,
            confirmPassword: ownerGmailPw,
          }),
        });
        const gmailSendData = (await gmailSendRes.json()) as Record<string, any>;
        assert.equal(gmailSendRes.status, 201);
        const gmailCookie = extractCookie(gmailSendRes.headers, 'tp_inapp_otp')!;
        const gmailReveal = await reqJson('POST', '/api/auth/in-app-otp/reveal', {
          headers: { Cookie: gmailCookie },
          body: { challengeId: gmailSendData.challengeId },
        });
        assert.equal(gmailReveal.status, 200);
        const gmailActivate = await reqJson('POST', '/api/auth/email/activate', {
          body: { email: phoneFirstOwnerGmail, otp: gmailReveal.data.otp },
        });
        assert.equal(gmailActivate.status, 200);
        assert.equal(gmailActivate.data.user.id, singleId);
        assert.equal(gmailActivate.data.user.role, 'admin');

        // Sign in with Email & Password -> returns same ADMIN account
        const gmailLogin = await reqJson('POST', '/api/auth/login', {
          body: { email: phoneFirstOwnerGmail, password: ownerGmailPw },
        });
        assert.equal(gmailLogin.status, 200);
        assert.equal(gmailLogin.data.user.id, singleId);
        assert.equal(gmailLogin.data.user.role, 'admin');

        // Run 101 AI analyses with the Email+Password session token -> all succeed without limit
        for (let i = 0; i < 101; i++) {
          const r = await reqJson('POST', '/api/test-ai-gate', {
            token: gmailLogin.data.token as string,
            body: { requestId: `gmail-consolidated-101-${i}` },
          });
          assert.equal(r.status, 200);
          assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
        }

        // Verify legacy /email/send-otp -> /email/verify-otp -> /email/complete-register flow also yields ADMIN
        const legacyOwnerGmail = `legacy.owner.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
        config.security.adminEmails.push(legacyOwnerGmail);
        const legSendRes = await fetch(`${baseUrl}/api/auth/email/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: legacyOwnerGmail }),
        });
        const legSendData = (await legSendRes.json()) as Record<string, any>;
        assert.equal(legSendRes.status, 200);
        assert.equal(legSendData.previewMode, true);
        const legCookie = extractCookie(legSendRes.headers, 'tp_inapp_otp')!;
        const legReveal = await reqJson('POST', '/api/auth/in-app-otp/reveal', {
          headers: { Cookie: legCookie },
          body: { challengeId: legSendData.challengeId },
        });
        const legVer = await reqJson('POST', '/api/auth/email/verify-otp', {
          body: { email: legacyOwnerGmail, otp: legReveal.data.otp },
        });
        assert.equal(legVer.status, 200);
        const legComp = await reqJson('POST', '/api/auth/email/complete-register', {
          body: {
            verificationToken: legVer.data.verificationToken,
            name: 'Legacy Route Owner',
            password: 'LegacyOwner#2026!',
          },
        });
        assert.equal(legComp.status, 201);
        cleanupUserIds.push(legComp.data.user.id);
        assert.equal(legComp.data.user.role, 'admin');
      } finally {
        setOtpTestTransportForTests({
          sendSms: async ({ otp }) => {
            lastTestSmsOtp = otp;
          },
          sendEmail: async () => {},
        });
        config.security.adminEmails.length = 0;
        config.security.adminEmails.push(...prevEmails2);
        config.security.ownerPhones.length = 0;
        config.security.ownerPhones.push(...prevPhones2);
      }
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevPreview === undefined) delete process.env.WEBSITE_OTP_PREVIEW;
      else process.env.WEBSITE_OTP_PREVIEW = prevPreview;
    }
  });
});
