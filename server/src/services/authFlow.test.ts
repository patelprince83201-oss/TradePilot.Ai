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
  const deliveredSms: Array<{ mobile: string; otp: string; url: string }> = [];
  const testIp = `198.51.100.${Math.floor(20 + Math.random() * 200)}`;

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
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects SMS and Gmail OTP sends honestly with 503 when credentials are missing instead of pretending OTP was sent', async () => {
    setOtpTestTransportForTests(null);
    const prevEnv = {
      WEBSITE_OTP_PREVIEW: process.env.WEBSITE_OTP_PREVIEW,
      EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      SMTP_PASSWORD: process.env.SMTP_PASSWORD,
      EMAIL_FROM: process.env.EMAIL_FROM,
      SMS_PROVIDER: process.env.SMS_PROVIDER,
      MSG91_TEMPLATE_ID: process.env.MSG91_TEMPLATE_ID,
    };
    const prevCfg = { ...config.authDelivery };

    try {
      process.env.WEBSITE_OTP_PREVIEW = 'false';
      process.env.EMAIL_PROVIDER = 'smtp';
      process.env.SMTP_USER = '';
      process.env.SMTP_PASS = '';
      process.env.SMTP_PASSWORD = '';
      process.env.EMAIL_FROM = '';
      config.authDelivery.smtpUser = '';
      config.authDelivery.smtpPass = '';
      config.authDelivery.emailFrom = '';
      config.authDelivery.msg91TemplateId = '';

      const removedGmailOtpLogin = await req('POST', '/api/auth/email/login/send-otp', {
        body: { email: 'patelprince83201@gmail.com' },
      });
      assert.equal(removedGmailOtpLogin.status, 404);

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
      assert.match(smsFail.data.error, /SMS OTP/i);
      assert.equal(smsFail.data.otp, undefined);

      const caps = getAuthCapabilities();
      assert.equal(caps.demoOtpPreviewEnabled, false);
      assert.equal(caps.smsOtpEnabled, false);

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
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
      Object.assign(config.authDelivery, prevCfg);
    }
  });

  it('CASES 1-10: Owner Gmail + OTP & Phone + OTP link to ONE ADMIN account (100+ unrestricted runs), while other Gmail/Phone get USER (10 free credits + 402 paywall)', async () => {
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
      msg91SmsSend: async (sms) => {
        deliveredSms.push({ mobile: sms.mobile, otp: sms.otp, url: sms.url });
        return { ok: true, status: 200, body: { type: 'success', message: 'OTP sent' } };
      },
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
      assert.equal(ownerSendEmail.data.devOtpPreview, undefined);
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

      // CASE 2 & CASE 5: Owner Phone (10 digits) + correct SMS OTP -> SAME ADMIN account (linked, not duplicate)
      const ownerSendPhone = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: ownerTestPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(ownerSendPhone.status, 200);
      assert.equal(ownerSendPhone.data.otp, undefined);
      assert.equal(ownerSendPhone.data.devOtpPreview, undefined);
      const phoneOtp = deliveredSms
        .filter((s) => s.mobile === ownerTestPhoneE164.replace(/^\+/, ''))
        .pop()!.otp;

      const ownerVerifyPhone = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: ownerTestPhoneLocal,
          countryCode: '+91',
          otp: phoneOtp,
          purpose: 'LOGIN_MOBILE',
        },
      });
      assert.equal(ownerVerifyPhone.status, 200);
      assert.equal(ownerVerifyPhone.data.user.id, singleAdminId);
      assert.equal(ownerVerifyPhone.data.user.role, 'admin');
      assert.equal(ownerVerifyPhone.data.user.emailVerified, true);
      assert.equal(ownerVerifyPhone.data.user.mobileVerified, true);
      assert.equal(ownerVerifyPhone.data.user.mobile, ownerTestPhoneE164);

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

      // CASE 4: Any other phone + correct SMS OTP -> USER (never ADMIN)
      const otherPhoneLocal = `7${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const otherPhoneE164 = `+91${otherPhoneLocal}`;
      createdMobiles.push(otherPhoneE164);

      const otherSmsSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: otherPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(otherSmsSend.status, 200);
      const otherSmsOtp = deliveredSms
        .filter((s) => s.mobile === otherPhoneE164.replace(/^\+/, ''))
        .pop()!.otp;

      const otherSmsVerify = await req('POST', '/api/auth/mobile/verify-otp', {
        body: {
          mobile: otherPhoneLocal,
          countryCode: '+91',
          otp: otherSmsOtp,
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

  it('WEBSITE OTP PREVIEW MODE: displays OTP only inside TradePilot session cookie (disabled in production), creates consolidated ADMIN for owner & 10-credit USER for others', async () => {
    setOtpTestTransportForTests(null);
    const prevPreview = process.env.WEBSITE_OTP_PREVIEW;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevEmails = [...config.security.adminEmails];
    const prevPhones = [...config.security.ownerPhones];

    function getCookie(headers: Headers, name: string): string | null {
      const setCookies =
        typeof (headers as { getSetCookie?: () => string[] }).getSetCookie === 'function'
          ? (headers as { getSetCookie: () => string[] }).getSetCookie()
          : [headers.get('set-cookie') || ''].filter(Boolean);
      for (const h of setCookies) {
        const kv = h.split(';')[0]?.trim();
        if (kv?.startsWith(`${name}=`)) return kv;
      }
      return null;
    }

    const ownerPreviewEmail = `preview.owner.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const ownerPreviewPhoneLocal = `9${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const ownerPreviewPhone = `+91${ownerPreviewPhoneLocal}`;
    const normalPreviewEmail = `preview.user.${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const normalPreviewPhoneLocal = `8${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const normalPreviewPhone = `+91${normalPreviewPhoneLocal}`;
    createdEmails.push(ownerPreviewEmail, normalPreviewEmail);
    createdMobiles.push(ownerPreviewPhone, normalPreviewPhone);

    try {
      // Production separation guard: reveal endpoint must be strictly blocked in NODE_ENV=production
      process.env.NODE_ENV = 'production';
      const prodReveal = await req('POST', '/api/auth/in-app-otp/reveal', {
        body: { challengeId: crypto.randomUUID() },
      });
      assert.equal(prodReveal.status, 403);
      assert.equal(prodReveal.data.code, 'PREVIEW_DISABLED_IN_PRODUCTION');

      // Enable dev/testing Website OTP Preview mode
      process.env.NODE_ENV = prevNodeEnv || 'test';
      process.env.WEBSITE_OTP_PREVIEW = 'true';
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(ownerPreviewEmail);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(ownerPreviewPhone);

      const caps = getAuthCapabilities();
      assert.equal(caps.websiteOtpPreviewEnabled, true);
      assert.equal(caps.smsOtpEnabled, true);

      // 1. Owner Gmail registration via Website Preview OTP -> ADMIN
      const ownerPw = 'PreviewOwner#2026!';
      const ownerReg = await req('POST', '/api/auth/email/register', {
        body: { name: 'Preview Owner', email: ownerPreviewEmail, password: ownerPw, confirmPassword: ownerPw },
      });
      assert.equal(ownerReg.status, 201);
      assert.equal(ownerReg.data.previewMode, true);
      assert.equal(ownerReg.data.deliveryMode, 'WEBSITE_PREVIEW');
      assert.equal(ownerReg.data.otp, undefined);
      assert.ok(ownerReg.data.challengeId);
      const c1 = getCookie(ownerReg.headers, 'tp_inapp_otp')!;
      assert.ok(c1);

      // Unauthorized reveal without cookie blocked with 401
      const noCookieRev = await req('POST', '/api/auth/in-app-otp/reveal', {
        body: { challengeId: ownerReg.data.challengeId },
      });
      assert.equal(noCookieRev.status, 401);

      // Authorized reveal with cookie returns 6-digit OTP
      const rev1 = await req('POST', '/api/auth/in-app-otp/reveal', {
        cookie: c1,
        body: { challengeId: ownerReg.data.challengeId },
      });
      assert.equal(rev1.status, 200);
      assert.match(rev1.data.otp, /^\d{6}$/);

      const ownerAct = await req('POST', '/api/auth/email/activate', {
        body: { email: ownerPreviewEmail, otp: rev1.data.otp },
      });
      assert.equal(ownerAct.status, 200);
      assert.equal(ownerAct.data.user.role, 'admin');
      const ownerId = ownerAct.data.user.id as string;
      createdUserIds.push(ownerId);

      // 2. Owner Phone registration via Website Preview OTP -> links to SAME ADMIN account!
      const ownerSmsSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: ownerPreviewPhoneLocal, countryCode: '+91', purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(ownerSmsSend.status, 200);
      assert.equal(ownerSmsSend.data.previewMode, true);
      assert.equal(ownerSmsSend.data.otp, undefined);
      const c2 = getCookie(ownerSmsSend.headers, 'tp_inapp_otp')!;
      const rev2 = await req('POST', '/api/auth/in-app-otp/reveal', {
        cookie: c2,
        body: { challengeId: ownerSmsSend.data.challengeId },
      });
      assert.equal(rev2.status, 200);

      const ownerSmsVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { mobile: ownerPreviewPhoneLocal, countryCode: '+91', otp: rev2.data.otp, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(ownerSmsVer.status, 200);
      const ownerMobComp = await req('POST', '/api/auth/mobile/complete-register', {
        body: { verificationToken: ownerSmsVer.data.verificationToken, name: 'Owner Mobile' },
      });
      assert.equal(ownerMobComp.status, 201);
      assert.equal(ownerMobComp.data.user.id, ownerId);
      assert.equal(ownerMobComp.data.user.role, 'admin');
      assert.equal(ownerMobComp.data.user.mobile, ownerPreviewPhone);

      const countOwner = db
        .prepare('SELECT COUNT(*) as cnt FROM users WHERE email = ? OR mobile = ?')
        .get(ownerPreviewEmail, ownerPreviewPhone) as { cnt: number };
      assert.equal(countOwner.cnt, 1);

      // Admin unlimited analysis check (100+ runs) & permanent role retention across logout + Gmail/Phone re-logins
      for (let i = 0; i < 105; i++) {
        const r = await req('POST', '/api/test-ai-gate', {
          token: ownerMobComp.data.token,
          body: { requestId: `preview-admin-${i}` },
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.chargeType, 'ADMIN_UNLIMITED');
      }

      // Logout -> re-login via Admin Gmail + password -> permanent ADMIN on SAME account
      await req('POST', '/api/auth/logout', { token: ownerMobComp.data.token });
      const adminReloginEmail = await req('POST', '/api/auth/login', {
        body: { email: ownerPreviewEmail, password: ownerPw },
      });
      assert.equal(adminReloginEmail.status, 200);
      assert.equal(adminReloginEmail.data.user.id, ownerId);
      assert.equal(adminReloginEmail.data.user.role, 'admin');

      // Logout -> re-login via Admin Phone OTP -> permanent ADMIN on SAME account
      await req('POST', '/api/auth/logout', { token: adminReloginEmail.data.token });
      db.prepare('UPDATE otp_challenges SET last_sent_at = ? WHERE identifier = ?').run(
        new Date(Date.now() - 60_000).toISOString(),
        ownerPreviewPhone.toLowerCase()
      );
      const adminSmsLoginSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: ownerPreviewPhoneLocal, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(adminSmsLoginSend.status, 200);
      const c2Login = getCookie(adminSmsLoginSend.headers, 'tp_inapp_otp')!;
      const rev2Login = await req('POST', '/api/auth/in-app-otp/reveal', {
        cookie: c2Login,
        body: { challengeId: adminSmsLoginSend.data.challengeId },
      });
      const adminSmsLoginVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { mobile: ownerPreviewPhoneLocal, countryCode: '+91', otp: rev2Login.data.otp, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(adminSmsLoginVer.status, 200);
      assert.equal(adminSmsLoginVer.data.user.id, ownerId);
      assert.equal(adminSmsLoginVer.data.user.role, 'admin');

      // 3. Other Gmail registration via Website Preview -> USER with 10 free analyses & no ADMIN access
      const otherReg = await req('POST', '/api/auth/email/register', {
        body: { name: 'Other User', email: normalPreviewEmail, password: ownerPw, confirmPassword: ownerPw },
      });
      assert.equal(otherReg.status, 201);
      const c3 = getCookie(otherReg.headers, 'tp_inapp_otp')!;
      const rev3 = await req('POST', '/api/auth/in-app-otp/reveal', {
        cookie: c3,
        body: { challengeId: otherReg.data.challengeId },
      });
      const otherAct = await req('POST', '/api/auth/email/activate', {
        body: { email: normalPreviewEmail, otp: rev3.data.otp },
      });
      assert.equal(otherAct.status, 200);
      assert.equal(otherAct.data.user.role, 'user');
      createdUserIds.push(otherAct.data.user.id);

      for (let i = 0; i < 10; i++) {
        const okRun = await req('POST', '/api/test-ai-gate', {
          token: otherAct.data.token,
          body: { requestId: `preview-user-${i}` },
        });
        assert.equal(okRun.status, 200);
        assert.equal(okRun.data.chargeType, 'FREE_LIFETIME_CREDIT');
      }
      const paywall = await req('POST', '/api/test-ai-gate', {
        token: otherAct.data.token,
        body: { requestId: 'preview-user-11' },
      });
      assert.equal(paywall.status, 402);

      const deniedAdmin = await req('GET', '/api/admin/overview', { token: otherAct.data.token });
      assert.equal(deniedAdmin.status, 403);

      // 4. Other Phone registration via Website Preview -> USER
      const otherSms = await req('POST', '/api/auth/mobile/send-otp', {
        body: { mobile: normalPreviewPhoneLocal, countryCode: '+91', purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(otherSms.status, 200);
      const c4 = getCookie(otherSms.headers, 'tp_inapp_otp')!;
      const rev4 = await req('POST', '/api/auth/in-app-otp/reveal', {
        cookie: c4,
        body: { challengeId: otherSms.data.challengeId },
      });
      const otherSmsVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { mobile: normalPreviewPhoneLocal, countryCode: '+91', otp: rev4.data.otp, purpose: 'REGISTER_MOBILE' },
      });
      const otherMobComp = await req('POST', '/api/auth/mobile/complete-register', {
        body: { verificationToken: otherSmsVer.data.verificationToken, name: 'Other Mobile' },
      });
      assert.equal(otherMobComp.status, 201);
      assert.equal(otherMobComp.data.user.role, 'user');
      assert.notEqual(otherMobComp.data.user.id, ownerId);
      createdUserIds.push(otherMobComp.data.user.id);
    } finally {
      if (prevPreview === undefined) delete process.env.WEBSITE_OTP_PREVIEW;
      else process.env.WEBSITE_OTP_PREVIEW = prevPreview;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      config.security.adminEmails.length = 0;
      config.security.adminEmails.push(...prevEmails);
      config.security.ownerPhones.length = 0;
      config.security.ownerPhones.push(...prevPhones);
    }
  });
});
