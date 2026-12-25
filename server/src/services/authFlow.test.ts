import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { config, getLiveEmailDeliveryConfig } from '../config.js';
import { db, initDatabase } from '../db.js';
import { authenticateUser, checkAnalysisAccess } from '../middleware/rbac.js';
import { adminRouter } from '../routes/admin.js';
import { authRouter } from '../routes/auth.js';
import { attachUser } from '../security.js';
import {
  getAuthCapabilities,
  OTP_EXPIRY_SECONDS,
  OTP_MAX_ATTEMPTS,
  resetEmailStartupStatusForTests,
  setOtpTestTransportForTests,
  validateSmtpSender,
  verifyEmailProviderOnStartup,
} from './authService.js';
import {
  getFirebaseAdminConfigStatus,
  initializeFirebaseAdminOnStartup,
  resetFirebaseAdminForTests,
  setFirebaseTokenVerifierForTests,
} from './firebaseAdminService.js';
import { isVerifiedOwnerAccount } from './ownerIdentity.js';
import {
  AnalysisQuotaError,
  finalizeAnalysisCredit,
  getSubscriptionSnapshot,
  reserveAnalysisCredit,
} from './subscriptions.js';

describe('Owner Admin Auth (Gmail SMTP + SMS OTP), Single Account Linking & 10-Credit User Enforcement', () => {
  let server: http.Server;
  let baseUrl = '';
  const createdUserIds: string[] = [];
  const createdEmails: string[] = [];
  const createdMobiles: string[] = [];

  const deliveredEmails: Array<{ to: string; otp: string; from: string; host: string; port: number }> = [];
  const testIp = `198.51.100.${Math.floor(20 + Math.random() * 200)}`;
  const validFirebaseTokens = new Map<string, { uid: string; phone: string; authTime?: number; errCode?: string }>();

  async function req(
    method: string,
    pathUrl: string,
    opts?: { body?: unknown; token?: string; cookie?: string }
  ) {
    const headers: Record<string, string> = { 'X-Forwarded-For': testIp };
    if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts?.cookie) headers.Cookie = opts.cookie;
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method,
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: Record<string, any> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, headers: res.headers, rawText: text, data };
  }

  before(async () => {
    initDatabase();
    const app = express();
    app.set('trust proxy', 1);
    app.use(cookieParser());
    app.use(express.json());
    app.use(attachUser);
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);
    app.post('/api/test-ai-gate', authenticateUser, checkAnalysisAccess, (req, res) => {
      const userId = (req as any).user.userId as string;
      try {
        const reservation = reserveAnalysisCredit({
          userId,
          symbol: 'BTCUSDT',
          timeframe: '1h',
          idempotencyKey: (req.body?.requestId as string) || crypto.randomUUID(),
        });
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
        res.status(500).json({ error: 'Unexpected AI gate failure' });
      }
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setOtpTestTransportForTests(null);
    setFirebaseTokenVerifierForTests(null);
    resetEmailStartupStatusForTests();
    for (const uid of createdUserIds) {
      db.prepare('DELETE FROM ai_analysis_credits_log WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM paper_accounts WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    for (const email of createdEmails) {
      db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
      db.prepare('DELETE FROM otp_challenges WHERE identifier = ?').run(email);
    }
    for (const mobile of createdMobiles) {
      db.prepare('DELETE FROM otp_challenges WHERE identifier = ?').run(mobile.toLowerCase());
      db.prepare('DELETE FROM consumed_firebase_tokens WHERE phone_number = ?').run(mobile);
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects Firebase Phone and Gmail OTP sends honestly with 503 when credentials are missing and confirms dev OTP bypass is removed', async () => {
    setOtpTestTransportForTests(null);
    setFirebaseTokenVerifierForTests(null);
    const prevEnv = {
      EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      SMTP_PASSWORD: process.env.SMTP_PASSWORD,
      EMAIL_FROM: process.env.EMAIL_FROM,
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
      FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
      FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
      FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    };
    const prevCfg = { ...config.authDelivery };
    const prevFirebase = { ...config.firebase };

    try {
      process.env.EMAIL_PROVIDER = 'smtp';
      process.env.SMTP_USER = '';
      process.env.SMTP_PASS = '';
      process.env.SMTP_PASSWORD = '';
      process.env.EMAIL_FROM = '';
      process.env.FIREBASE_PROJECT_ID = '';
      process.env.FIREBASE_CLIENT_EMAIL = '';
      process.env.FIREBASE_PRIVATE_KEY = '';
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
      config.authDelivery.smtpUser = '';
      config.authDelivery.smtpPass = '';
      config.authDelivery.emailFrom = '';
      config.firebase.projectId = '';
      config.firebase.clientEmail = '';
      config.firebase.privateKey = '';
      config.firebase.serviceAccountJson = '';

      const removedDevReveal = await req('POST', '/api/auth/in-app-otp/reveal', {
        body: { challengeId: crypto.randomUUID() },
      });
      assert.equal(removedDevReveal.status, 404);

      const emailFail = await req('POST', '/api/auth/email/send-otp', {
        body: { email: 'patelprince83201@gmail.com' },
      });
      assert.equal(emailFail.status, 503);
      assert.match(emailFail.data.error, /SMTP_USER/i);
      assert.equal(emailFail.data.otp, undefined);

      const smsFail = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: '8320160474', countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(smsFail.status, 503);
      assert.match(smsFail.data.error, /Firebase/i);
      assert.equal(smsFail.data.otp, undefined);

      // Manual numeric OTP bypass without Firebase ID token must always be rejected
      const manualOtpBypass = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { mobile: '8320160474', countryCode: '+91', otp: '123456', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(manualOtpBypass.status, 400);

      const caps = getAuthCapabilities();
      assert.equal(caps.smsOtpEnabled, false);
      assert.equal(caps.smsProviderActive, 'none');

      // Verify valid Gmail SMTP config passes startup verification without live external network
      setOtpTestTransportForTests({ smtpSend: async () => {} });
      const smtpCheck = validateSmtpSender('"TradePilot Security <sender@gmail.com>"');
      assert.equal(smtpCheck.valid, true);
      process.env.SMTP_USER = 'sender@gmail.com';
      process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
      const liveCfg = getLiveEmailDeliveryConfig();
      assert.equal(liveCfg.emailProvider, 'smtp');
      assert.equal(liveCfg.smtpHost, 'smtp.gmail.com');
      const startup = await verifyEmailProviderOnStartup();
      assert.equal(startup.provider, 'smtp');
      assert.equal(startup.status, 'verified');
    } finally {
      setOtpTestTransportForTests(null);
      setFirebaseTokenVerifierForTests(null);
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
      Object.assign(config.authDelivery, prevCfg);
      Object.assign(config.firebase, prevFirebase);
    }
  });

  it('CASES 1-10: Owner Gmail + Firebase Phone OTP link to ONE ADMIN account (100+ unrestricted runs), while other Gmail/Phone get USER (10 free credits + 402 paywall)', async () => {
    assert.equal(config.security.adminEmail, 'patelprince83201@gmail.com');
    assert.equal(config.security.ownerAdminPhone, '+918320160474');
    assert.equal(OTP_EXPIRY_SECONDS, 300);
    assert.equal(OTP_MAX_ATTEMPTS, 5);
    assert.equal(
      isVerifiedOwnerAccount({ email: 'patelprince83201@gmail.com', email_verified: 1 }),
      true
    );
    assert.equal(
      isVerifiedOwnerAccount({ mobile: '8320160474', mobile_verified: 1 }),
      true
    );

    setOtpTestTransportForTests({
      smtpSend: async (mail) => {
        deliveredEmails.push({
          to: mail.to,
          otp: mail.otp,
          from: mail.from,
          host: mail.host,
          port: mail.port,
        });
      },
    });
    setFirebaseTokenVerifierForTests(async (idToken) => {
      const entry = validFirebaseTokens.get(idToken);
      if (!entry) {
        const err = new Error('Invalid Firebase token') as Error & { code?: string };
        err.code = 'auth/argument-error';
        throw err;
      }
      if (entry.errCode) {
        const err = new Error('Token error') as Error & { code?: string };
        err.code = entry.errCode;
        throw err;
      }
      return {
        uid: entry.uid,
        phone_number: entry.phone,
        auth_time: entry.authTime ?? Math.floor(Date.now() / 1000),
        firebase: { sign_in_provider: 'phone' },
      };
    });

    const prevEmails = [...config.security.adminEmails];
    const prevPhones = [...config.security.ownerPhones];

    const ownerTestEmail = `owner.admin.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const ownerTestPhoneLocal = `8${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const ownerTestPhoneE164 = `+91${ownerTestPhoneLocal}`;
    createdEmails.push(ownerTestEmail);
    createdMobiles.push(ownerTestPhoneE164);

    try {
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(ownerTestEmail);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(ownerTestPhoneE164);

      // CASE 1: Owner Gmail + Password registration + Gmail SMTP OTP activation -> ADMIN
      const ownerPw = 'OwnerEmailPw#2026!';
      const ownerSendEmail = await req('POST', '/api/auth/email/register', {
        body: {
          name: 'Verified Owner',
          email: ownerTestEmail,
          password: ownerPw,
          confirmPassword: ownerPw,
        },
      });
      assert.equal(ownerSendEmail.status, 201);
      assert.equal(ownerSendEmail.data.otp, undefined);
      assert.equal(ownerSendEmail.data.previewMode, undefined);
      const emailOtp1 = deliveredEmails.filter((e) => e.to === ownerTestEmail).pop()!.otp;

      const ownerVerifyEmail = await req('POST', '/api/auth/email/activate', {
        body: { email: ownerTestEmail, otp: emailOtp1 },
      });
      assert.equal(ownerVerifyEmail.status, 200);
      assert.equal(ownerVerifyEmail.data.user.role, 'admin');
      assert.equal(ownerVerifyEmail.data.user.emailVerified, true);
      const singleAdminId = ownerVerifyEmail.data.user.id as string;
      createdUserIds.push(singleAdminId);

      // Owner Email + Password login preserves ADMIN
      const ownerPwLogin = await req('POST', '/api/auth/login', {
        body: { email: ownerTestEmail, password: ownerPw },
      });
      assert.equal(ownerPwLogin.status, 200);
      assert.equal(ownerPwLogin.data.user.id, singleAdminId);
      assert.equal(ownerPwLogin.data.user.role, 'admin');

      // CASE 2 & CASE 5: Owner Phone (10 digits) + Firebase ID token -> SAME ADMIN account (linked, not duplicate)
      const ownerSendPhone = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: ownerTestPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(ownerSendPhone.status, 200);
      assert.equal(ownerSendPhone.data.provider, 'firebase');
      assert.equal(ownerSendPhone.data.otp, undefined);
      assert.equal(ownerSendPhone.data.previewMode, undefined);

      // Cooldown rate limit blocks immediate duplicate send-otp
      const cooldownBlocked = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: ownerTestPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(cooldownBlocked.status, 429);

      const ownerFbToken = `fb-id-token-owner-${crypto.randomUUID()}`;
      validFirebaseTokens.set(ownerFbToken, {
        uid: `fb-uid-owner-${crypto.randomUUID().slice(0, 8)}`,
        phone: ownerTestPhoneE164,
      });

      const ownerVerifyPhone = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: ownerTestPhoneLocal,
          countryCode: '+91',
          idToken: ownerFbToken,
          purpose: 'LOGIN_MOBILE',
        },
      });
      assert.equal(ownerVerifyPhone.status, 200);
      assert.equal(ownerVerifyPhone.data.user.id, singleAdminId);
      assert.equal(ownerVerifyPhone.data.user.role, 'admin');
      assert.equal(ownerVerifyPhone.data.user.emailVerified, true);
      assert.equal(ownerVerifyPhone.data.user.mobileVerified, true);
      assert.equal(ownerVerifyPhone.data.user.mobile, ownerTestPhoneE164);

      // Replay of the same Firebase ID token MUST be rejected
      const replayAttempt = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: ownerTestPhoneLocal,
          countryCode: '+91',
          idToken: ownerFbToken,
          purpose: 'LOGIN_MOBILE',
        },
      });
      assert.equal(replayAttempt.status, 401);
      assert.equal(replayAttempt.data.code, 'FIREBASE_TOKEN_REUSED');

      const adminAccountCount = db
        .prepare('SELECT COUNT(*) as cnt FROM users WHERE email = ? OR mobile = ?')
        .get(ownerTestEmail, ownerTestPhoneE164) as { cnt: number };
      assert.equal(adminAccountCount.cnt, 1);

      // CASE 6: Admin runs 105 analyses without restrictions
      const adminToken = ownerVerifyPhone.data.token as string;
      for (let i = 0; i < 105; i++) {
        const r = await req('POST', '/api/test-ai-gate', {
          token: adminToken,
          body: { requestId: `owner-105-${i}` },
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
      }

      // CASE 3, 7, 8 & 9: Other Gmail + Password registration & activation -> USER with 10 free credits -> 11th blocked with 402 -> persists across Email+Password re-login -> cannot become ADMIN
      const normalEmail = `regular.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
      const normalPw = 'NormalUser#2026!';
      createdEmails.push(normalEmail);
      const userSendEmail = await req('POST', '/api/auth/email/register', {
        body: {
          name: 'Regular Email User',
          email: normalEmail,
          password: normalPw,
          confirmPassword: normalPw,
        },
      });
      assert.equal(userSendEmail.status, 201);
      const userEmailOtp = deliveredEmails.filter((e) => e.to === normalEmail).pop()!.otp;

      const userVerifyEmail = await req('POST', '/api/auth/email/activate', {
        body: { email: normalEmail, otp: userEmailOtp },
      });
      assert.equal(userVerifyEmail.status, 200);
      assert.equal(userVerifyEmail.data.user.role, 'user');
      const normalUserId = userVerifyEmail.data.user.id as string;
      createdUserIds.push(normalUserId);
      const normalToken1 = userVerifyEmail.data.token as string;

      // Normal user executes 10 free analyses
      for (let i = 0; i < 10; i++) {
        const r = await req('POST', '/api/test-ai-gate', {
          token: normalToken1,
          body: { requestId: `user-email-10-${i}` },
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.chargeType, 'FREE_LIFETIME_CREDIT');
      }

      // 11th analysis blocked with 402 subscription screen required
      const blocked11 = await req('POST', '/api/test-ai-gate', {
        token: normalToken1,
        body: { requestId: 'user-email-11' },
      });
      assert.equal(blocked11.status, 402);
      assert.equal(blocked11.data.code, 'FREE_CREDITS_EXHAUSTED');

      // Logout + Email+Password re-login does NOT reset free usage
      await req('POST', '/api/auth/logout', { token: normalToken1 });
      const reloginRes = await req('POST', '/api/auth/login', {
        body: { email: normalEmail, password: normalPw },
      });
      assert.equal(reloginRes.status, 200);
      assert.equal(reloginRes.data.user.subscription.credits.freeRemaining, 0);
      const blockedAfterRelogin = await req('POST', '/api/test-ai-gate', {
        token: reloginRes.data.token,
        body: { requestId: 'user-email-relogin-12' },
      });
      assert.equal(blockedAfterRelogin.status, 402);

      // Normal user cannot self-escalate to ADMIN via API manipulation
      const selfEscalate = await req('PATCH', `/api/admin/users/${normalUserId}/status`, {
        token: reloginRes.data.token,
        body: { role: 'admin', reason: 'Privilege escalation test' },
      });
      assert.equal(selfEscalate.status, 403);
      assert.equal(
        (db.prepare('SELECT role FROM users WHERE id = ?').get(normalUserId) as { role: string }).role,
        'user'
      );

      // CASE 4: Any other phone + Firebase ID token -> USER (never ADMIN) + rejects mismatch & expired tokens
      const otherPhoneLocal = `7${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const otherPhoneE164 = `+91${otherPhoneLocal}`;
      createdMobiles.push(otherPhoneE164);

      const otherSmsSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: otherPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(otherSmsSend.status, 200);
      assert.equal(otherSmsSend.data.provider, 'firebase');

      // Mismatched phone token rejected with 403
      const mismatchToken = `fb-id-token-mismatch-${crypto.randomUUID()}`;
      validFirebaseTokens.set(mismatchToken, {
        uid: `fb-uid-other-${crypto.randomUUID().slice(0, 8)}`,
        phone: '+919999988888',
      });
      const mismatchVerify = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: otherPhoneLocal,
          countryCode: '+91',
          idToken: mismatchToken,
          purpose: 'LOGIN_MOBILE',
        },
      });
      assert.equal(mismatchVerify.status, 403);
      assert.equal(mismatchVerify.data.code, 'FIREBASE_PHONE_MISMATCH');

      // Expired Firebase token rejected with 401
      const expiredToken = `fb-id-token-expired-${crypto.randomUUID()}`;
      validFirebaseTokens.set(expiredToken, {
        uid: `fb-uid-exp-${crypto.randomUUID().slice(0, 8)}`,
        phone: otherPhoneE164,
        errCode: 'auth/id-token-expired',
      });
      const expiredVerify = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: otherPhoneLocal,
          countryCode: '+91',
          idToken: expiredToken,
          purpose: 'LOGIN_MOBILE',
        },
      });
      assert.equal(expiredVerify.status, 401);
      assert.equal(expiredVerify.data.code, 'FIREBASE_TOKEN_EXPIRED');

      const otherFbToken = `fb-id-token-user-${crypto.randomUUID()}`;
      validFirebaseTokens.set(otherFbToken, {
        uid: `fb-uid-user-${crypto.randomUUID().slice(0, 8)}`,
        phone: otherPhoneE164,
      });

      const otherSmsVerify = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: otherPhoneLocal,
          countryCode: '+91',
          idToken: otherFbToken,
          purpose: 'LOGIN_MOBILE',
          role: 'admin', // forged frontend role ignored
        },
      });
      assert.equal(otherSmsVerify.status, 201);
      assert.equal(otherSmsVerify.data.user.role, 'user');
      assert.notEqual(otherSmsVerify.data.user.id, singleAdminId);
      createdUserIds.push(otherSmsVerify.data.user.id);
    } finally {
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(...prevEmails);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(...prevPhones);
    }
  });

  it('preserves full Email+Password Registration, Email Activation, Login, and Forgot/Reset Password flows', async () => {
    setOtpTestTransportForTests({
      smtpSend: async (mail) => {
        deliveredEmails.push({
          to: mail.to,
          otp: mail.otp,
          from: mail.from,
          host: mail.host,
          port: mail.port,
        });
      },
    });

    const regEmail = `pwreg.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const pw1 = 'TradePilot#Reg1';
    const pw2 = 'TradePilot#Reg2';
    createdEmails.push(regEmail);

    const regRes = await req('POST', '/api/auth/email/register', {
      body: { name: 'Standard Registrant', email: regEmail, password: pw1, confirmPassword: pw1 },
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.otp, undefined);

    const regOtp = deliveredEmails.filter((e) => e.to === regEmail).pop()!.otp;
    const actRes = await req('POST', '/api/auth/email/activate', {
      body: { email: regEmail, otp: regOtp },
    });
    assert.equal(actRes.status, 200);
    assert.equal(actRes.data.user.role, 'user');
    assert.equal(actRes.data.user.emailVerified, true);
    createdUserIds.push(actRes.data.user.id);
    const oldToken = actRes.data.token as string;

    // Password login succeeds
    const loginRes = await req('POST', '/api/auth/login', {
      body: { email: regEmail, password: pw1 },
    });
    assert.equal(loginRes.status, 200);

    // Forgot Password -> Reset Password revokes sessions and accepts new password
    const forgotSend = await req('POST', '/api/auth/forgot-password/send-otp', {
      body: { channel: 'email', identifier: regEmail },
    });
    assert.equal(forgotSend.status, 200);
    const resetOtp = deliveredEmails.filter((e) => e.to === regEmail).pop()!.otp;

    const resetRes = await req('POST', '/api/auth/forgot-password/reset', {
      body: { channel: 'email', identifier: regEmail, otp: resetOtp, newPassword: pw2 },
    });
    assert.equal(resetRes.status, 200);

    const oldMe = await req('GET', '/api/auth/me', { token: oldToken });
    assert.equal(oldMe.status, 401);

    const newLogin = await req('POST', '/api/auth/login', {
      body: { email: regEmail, password: pw2 },
    });
    assert.equal(newLogin.status, 200);
  });

  it('verifies Firebase Phone REGISTRATION flow (unregistered mobile -> verify-otp -> complete-register) and rejects dev OTP preview', async () => {
    setFirebaseTokenVerifierForTests(async (idToken) => ({
      uid: `fb-uid-reg-${idToken.slice(-6)}`,
      phone_number: validFirebaseTokens.get(idToken)?.phone || '',
      auth_time: Math.floor(Date.now() / 1000),
      firebase: { sign_in_provider: 'phone' },
    }));

    const regPhoneLocal = `9${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const regPhoneE164 = `+91${regPhoneLocal}`;
    createdMobiles.push(regPhoneE164);

    const sendRes = await req('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: regPhoneLocal, countryCode: '+91', purpose: 'REGISTER_MOBILE' },
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.data.provider, 'firebase');
    assert.equal(sendRes.data.previewMode, undefined);

    const regToken = `fb-reg-token-${crypto.randomUUID()}`;
    validFirebaseTokens.set(regToken, { uid: `fb-reg-uid-${crypto.randomUUID()}`, phone: regPhoneE164 });

    const verRes = await req('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: regPhoneLocal, countryCode: '+91', idToken: regToken, purpose: 'REGISTER_MOBILE' },
    });
    assert.equal(verRes.status, 200);
    assert.ok(verRes.data.verificationToken);

    const compRes = await req('POST', '/api/auth/mobile/complete-register', {
      body: { verificationToken: verRes.data.verificationToken, name: 'Firebase Registered User' },
    });
    assert.equal(compRes.status, 201);
    assert.equal(compRes.data.user.role, 'user');
    assert.equal(compRes.data.user.mobile, regPhoneE164);
    assert.equal(compRes.data.user.mobileVerified, true);
    createdUserIds.push(compRes.data.user.id);

    // Confirm protected API route works with issued JWT
    const meRes = await req('GET', '/api/auth/me', { token: compRes.data.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.id, compRes.data.user.id);
  });

  it('initializes Firebase Admin SDK cleanly from quoted discrete vars or FIREBASE_SERVICE_ACCOUNT_JSON, detects private_key_id mistakes safely, and never leaks secrets', () => {
    setFirebaseTokenVerifierForTests(null);
    resetFirebaseAdminForTests();
    const { privateKey: ephemPem } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const prevEnv = {
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
      FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
      FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
      FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    };
    const prevCfg = { ...config.firebase };

    try {
      // 1. Detect accidental 40-char private_key_id instead of PEM private_key
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
      process.env.FIREBASE_PROJECT_ID = '"tradepilot-ai-test"';
      process.env.FIREBASE_CLIENT_EMAIL = '"firebase-adminsdk-test@tradepilot-ai-test.iam.gserviceaccount.com"';
      process.env.FIREBASE_PRIVATE_KEY = `"${'a'.repeat(40)}"`;
      config.firebase.serviceAccountJson = '';

      const badKeyDiag = initializeFirebaseAdminOnStartup();
      assert.equal(badKeyDiag.initialized, false);
      assert.equal(badKeyDiag.status, 'invalid_config');
      assert.match(badKeyDiag.detail, /private_key_id/i);
      assert.equal(badKeyDiag.detail.includes('a'.repeat(20)), false);

      // 2. Quoted discrete env vars + escaped \\n newlines succeed without duplicate-app crash
      process.env.FIREBASE_PRIVATE_KEY = `"${ephemPem.replace(/\n/g, '\\n')}"`;
      resetFirebaseAdminForTests();
      const firstInit = initializeFirebaseAdminOnStartup();
      const secondInit = initializeFirebaseAdminOnStartup();
      assert.equal(firstInit.initialized, true);
      assert.equal(firstInit.projectId, 'tradepilot-ai-test');
      assert.equal(firstInit.source, 'env_vars');
      assert.equal(secondInit.initialized, true);
      assert.equal(firstInit.detail.includes('BEGIN PRIVATE KEY'), false);

      // 2b. Quoted multiline PEM with trailing JSON comma also normalizes cleanly
      process.env.FIREBASE_PROJECT_ID = '"tradepilot-multiline-test",';
      process.env.FIREBASE_PRIVATE_KEY = `"${ephemPem}",`;
      resetFirebaseAdminForTests();
      const multiInit = initializeFirebaseAdminOnStartup();
      assert.equal(multiInit.initialized, true);
      assert.equal(multiInit.projectId, 'tradepilot-multiline-test');

      // 3. FIREBASE_SERVICE_ACCOUNT_JSON (quoted single-line JSON with escaped \\n)
      process.env.FIREBASE_PROJECT_ID = '';
      process.env.FIREBASE_CLIENT_EMAIL = '';
      process.env.FIREBASE_PRIVATE_KEY = '';
      config.firebase.projectId = '';
      config.firebase.clientEmail = '';
      config.firebase.privateKey = '';
      const jsonStr = JSON.stringify({
        type: 'service_account',
        project_id: 'tradepilot-json-test',
        client_email: 'firebase-adminsdk-json@tradepilot-json-test.iam.gserviceaccount.com',
        private_key: ephemPem,
      });
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = `'${jsonStr}'`;
      resetFirebaseAdminForTests();

      const jsonInit = initializeFirebaseAdminOnStartup();
      assert.equal(jsonInit.initialized, true);
      assert.equal(jsonInit.projectId, 'tradepilot-json-test');
      assert.equal(jsonInit.source, 'service_account_json');
      assert.equal(getFirebaseAdminConfigStatus().configured, true);
      assert.equal(jsonInit.detail.includes('BEGIN PRIVATE KEY'), false);
      assert.equal(jsonInit.detail.includes('firebase-adminsdk-json@'), false);
    } finally {
      resetFirebaseAdminForTests();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      Object.assign(config.firebase, prevCfg);
    }
  });
});
