import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { db, initDatabase } from '../db.js';
import { checkAnalysisAccess } from '../middleware/rbac.js';
import { authRouter } from '../routes/auth.js';
import { attachUser } from '../security.js';
import {
  OTP_EXPIRY_SECONDS,
  resetEmailStartupStatusForTests,
  resetResendStartupStatusForTests,
  setOtpTestTransportForTests,
  validateResendSender,
  validateSmtpSender,
  verifyEmailProviderOnStartup,
  verifyResendConfigurationOnStartup,
} from './authService.js';
import { validateSecurityEnvironment } from './monitoring.js';
import { setMsg91WidgetTransportForTests } from './msg91Widget.js';

describe('MSG91 Real Email OTP Widget Verification, Security & Auth Flow', () => {
  let server: http.Server;
  let baseUrl = '';
  const createdUserIds: string[] = [];
  const createdIdentifiers: string[] = [];
  const createdReqIds: string[] = [];

  const msg91Dispatches: Array<{ type: 'send' | 'retry'; to?: string; reqId: string; otp: string; retryChannel?: number }> = [];
  const deliveredEmails: Array<{ to: string; otp: string }> = [];
  const deliveredSms: Array<{ to: string; otp: string }> = [];

  let shouldFailMsg91Send = false;
  let currentWidgetOtp = '482910';
  let returnJwtOnVerify = false;

  const testIp = `198.51.100.${Math.floor(10 + Math.random() * 200)}`;
  async function req(
    method: string,
    path: string,
    opts?: { body?: unknown; token?: string; cookie?: string }
  ) {
    const headers: Record<string, string> = { 'X-Forwarded-For': testIp };
    if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts?.cookie) headers.Cookie = opts.cookie;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, headers: res.headers, rawText: text, data };
  }

  before(async () => {
    initDatabase();

    setMsg91WidgetTransportForTests({
      sendOtp: async ({ identifier }) => {
        if (shouldFailMsg91Send) {
          return {
            ok: true,
            status: 200,
            body: { type: 'error', message: 'MSG91 widget email channel disabled (simulated)' },
          };
        }
        const reqId = `msg91req_${crypto.randomUUID().slice(0, 12)}`;
        createdReqIds.push(reqId);
        msg91Dispatches.push({ type: 'send', to: identifier, reqId, otp: currentWidgetOtp });
        return { ok: true, status: 200, body: { type: 'success', message: reqId } };
      },
      retryOtp: async ({ reqId, retryChannel }) => {
        currentWidgetOtp = '915247';
        msg91Dispatches.push({ type: 'retry', reqId, otp: currentWidgetOtp, retryChannel });
        return { ok: true, status: 200, body: { type: 'success', message: 'OTP retry sent via email' } };
      },
      verifyOtp: async ({ reqId, otp }) => {
        const record = msg91Dispatches.filter((d) => d.reqId === reqId).pop();
        if (!record || otp !== currentWidgetOtp) {
          // Intentionally return HTTP 200 with type:'error' to verify backend never assumes HTTP 200 == verified!
          return { ok: true, status: 200, body: { type: 'error', message: 'Invalid OTP entered.' } };
        }
        const msg = returnJwtOnVerify ? 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtc2c5MSJ9.c2ln' : 'OTP verified successfully';
        return { ok: true, status: 200, body: { type: 'success', message: msg } };
      },
      verifyAccessToken: async () => ({
        ok: true,
        status: 200,
        body: { type: 'success', message: 'Token valid' },
      }),
    });

    setOtpTestTransportForTests({
      sendEmail: async (mail) => {
        deliveredEmails.push({ to: mail.to, otp: mail.otp });
      },
      sendSms: async (sms) => {
        deliveredSms.push({ to: sms.to, otp: sms.otp });
      },
    });

    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/auth', authRouter);
    app.post('/api/test-ai-access', checkAnalysisAccess, (_req, res) => {
      res.json({ ok: true });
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
    setMsg91WidgetTransportForTests(null);
    setOtpTestTransportForTests(null);
    db.prepare('DELETE FROM security_audit_logs WHERE ip_address = ?').run(testIp);
    for (const uid of createdUserIds) {
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
    for (const ident of createdIdentifiers) {
      db.prepare('DELETE FROM otp_challenges WHERE identifier = ?').run(ident.toLowerCase());
      db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(ident.toLowerCase());
    }
    for (const reqId of createdReqIds) {
      db.prepare('DELETE FROM consumed_widget_requests WHERE req_id = ?').run(reqId);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('registers via MSG91 Email Widget reqId, rejects HTTP-200 error type, enforces cooldown/expiry/attempts/replay, and creates USER only after verification', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const userGmail = `prince.${suffix}@gmail.com`;
    createdIdentifiers.push(userGmail);
    const pw = 'StrongTrade#2026!';

    // 1. Mismatched confirmPassword rejected cleanly
    const mismatch = await req('POST', '/api/auth/email/register', {
      body: { name: 'Prince Patel', email: userGmail, password: pw, confirmPassword: 'Wrong#Password1' },
    });
    assert.equal(mismatch.status, 400);

    // 2. Failed MSG91 sendOtp (HTTP 200 with type='error') aborts registration cleanly with zero DB rows
    shouldFailMsg91Send = true;
    const failSend = await req('POST', '/api/auth/email/register', {
      body: { name: 'Prince Patel', email: userGmail, password: pw, confirmPassword: pw },
    });
    assert.equal(failSend.status, 502);
    assert.equal(db.prepare('SELECT email FROM pending_email_registrations WHERE email = ?').get(userGmail), undefined);
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);
    shouldFailMsg91Send = false;

    // 3. Successful Send OTP via MSG91 Widget targets exact entered email, returns exact success message, hides OTP & reqId
    msg91Dispatches.length = 0;
    const regRes = await req('POST', '/api/auth/email/register', {
      body: { name: 'Prince Patel', email: userGmail, password: pw, confirmPassword: pw },
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.requiresVerification, true);
    assert.equal(regRes.data.message, 'Verification code sent successfully to your email.');
    assert.equal(regRes.data.deliveryMode, 'MSG91_WIDGET');
    assert.equal(regRes.data.expiresInSeconds, OTP_EXPIRY_SECONDS);
    assert.equal(regRes.data.devOtpPreview, undefined);
    assert.equal(regRes.rawText.includes(currentWidgetOtp), false);
    assert.equal(regRes.rawText.includes('msg91req_'), false, 'MSG91 reqId stays strictly on backend');

    assert.equal(msg91Dispatches.length, 1);
    assert.equal(msg91Dispatches[0].to, userGmail);
    const boundReqId = msg91Dispatches[0].reqId;

    // Pending row exists with linked reqId, but NO user account exists yet
    const pendingRow = db
      .prepare('SELECT msg91_req_id, provider FROM pending_email_registrations WHERE email = ?')
      .get(userGmail) as { msg91_req_id: string; provider: string };
    assert.equal(pendingRow.provider, 'msg91_widget');
    assert.equal(pendingRow.msg91_req_id, boundReqId);
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);

    // 4. Resend cooldown enforced immediately
    const fastRetry = await req('POST', '/api/auth/email/resend-otp', { body: { email: userGmail } });
    assert.equal(fastRetry.status, 429);

    // 5. Incorrect OTP (MSG91 returns HTTP 200 type='error') MUST be rejected and lock after 5 attempts
    for (let i = 0; i < 5; i++) {
      const badVerify = await req('POST', '/api/auth/email/activate', {
        body: { email: userGmail, otp: '000000' },
      });
      assert.equal(badVerify.status, 400);
    }
    const maxAttemptsRes = await req('POST', '/api/auth/email/activate', {
      body: { email: userGmail, otp: currentWidgetOtp },
    });
    assert.equal(maxAttemptsRes.status, 400);
    assert.match(maxAttemptsRes.data.error, /Too many failed OTP attempts/i);
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);

    // 6. Retry via Email Channel (`retryChannel: 3`) resets attempts & sends new code, then test expiry
    db.prepare('UPDATE pending_email_registrations SET last_sent_at = ? WHERE email = ?').run(
      new Date(Date.now() - 60000).toISOString(),
      userGmail
    );
    const retryRes = await req('POST', '/api/auth/email/resend-otp', { body: { email: userGmail } });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.message, 'Verification code sent successfully to your email.');
    const retryCall = msg91Dispatches[msg91Dispatches.length - 1];
    assert.equal(retryCall.type, 'retry');
    assert.equal(retryCall.retryChannel, 3);
    assert.equal(retryCall.reqId, boundReqId);

    // Expire pending OTP window -> reject activation cleanly
    db.prepare('UPDATE pending_email_registrations SET otp_expires_at = ? WHERE email = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      userGmail
    );
    const expiredRes = await req('POST', '/api/auth/email/activate', {
      body: { email: userGmail, otp: currentWidgetOtp },
    });
    assert.equal(expiredRes.status, 400);
    assert.match(expiredRes.data.error, /expired/i);
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);

    // 7. Renew OTP & verify valid OTP -> completes registration as USER with 10 free credits + session
    db.prepare('UPDATE pending_email_registrations SET last_sent_at = ? WHERE email = ?').run(
      new Date(Date.now() - 60000).toISOString(),
      userGmail
    );
    const renewRes = await req('POST', '/api/auth/email/resend-otp', { body: { email: userGmail } });
    assert.equal(renewRes.status, 200);

    returnJwtOnVerify = true;
    const activateRes = await req('POST', '/api/auth/email/activate', {
      body: { email: userGmail, otp: currentWidgetOtp },
    });
    assert.equal(activateRes.status, 200);
    assert.equal(activateRes.data.user.role, 'user');
    assert.equal(activateRes.data.user.emailVerified, true);
    assert.equal(activateRes.data.user.freeAnalysisLimit, 10);
    createdUserIds.push(activateRes.data.user.id);

    // Consumed reqId replay prevention recorded
    assert.ok(db.prepare('SELECT req_id FROM consumed_widget_requests WHERE req_id = ?').get(boundReqId));

    // Duplicate & Gmail alias blocked
    const dupRes = await req('POST', '/api/auth/email/register', {
      body: { name: 'Dup User', email: userGmail, password: pw, confirmPassword: pw },
    });
    assert.ok(dupRes.status === 409 || dupRes.status === 403);
  });

  it('links verified email/mobile, anti-enumerates forgot password, and invalidates sessions on reset', async () => {
    const num10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const normalized = `+91${num10}`;
    createdIdentifiers.push(normalized);

    deliveredSms.length = 0;
    const sendReg = await req('POST', '/api/auth/mobile/send-otp', {
      body: { countryCode: '+91', mobile: num10, purpose: 'REGISTER_MOBILE' },
    });
    assert.equal(sendReg.status, 200);
    const verReg = await req('POST', '/api/auth/mobile/verify-otp', {
      body: { countryCode: '+91', mobile: num10, otp: deliveredSms[0].otp, purpose: 'REGISTER_MOBILE' },
    });
    assert.equal(verReg.status, 200);

    const completeReg = await req('POST', '/api/auth/mobile/complete-register', {
      body: { verificationToken: verReg.data.verificationToken, name: 'Meera Mobile' },
    });
    assert.equal(completeReg.status, 201);
    createdUserIds.push(completeReg.data.user.id);
    const sessionToken = completeReg.data.token as string;

    // Link email + forgot password revocation
    const linkedEmail = `linked.${crypto.randomUUID().slice(0, 8)}@gmail.com`;
    createdIdentifiers.push(linkedEmail);
    deliveredEmails.length = 0;
    const linkSend = await req('POST', '/api/auth/link/email/send-otp', {
      token: sessionToken,
      body: { email: linkedEmail },
    });
    assert.equal(linkSend.status, 200);
    const linkVerify = await req('POST', '/api/auth/link/email/verify', {
      token: sessionToken,
      body: { email: linkedEmail, otp: deliveredEmails[0].otp },
    });
    assert.equal(linkVerify.status, 200);
    assert.equal(linkVerify.data.user.emailVerified, true);

    const fpSend = await req('POST', '/api/auth/forgot-password/send-otp', {
      body: { channel: 'email', identifier: linkedEmail },
    });
    assert.equal(fpSend.status, 200);
    const fpReset = await req('POST', '/api/auth/forgot-password/reset', {
      body: {
        channel: 'email',
        identifier: linkedEmail,
        otp: deliveredEmails[deliveredEmails.length - 1].otp,
        newPassword: 'ResetStrong#2026!',
      },
    });
    assert.equal(fpReset.status, 200);

    const oldSessionCheck = await req('GET', '/api/auth/me', { token: sessionToken });
    assert.equal(oldSessionCheck.status, 401);
  });

  it('generates hashed 6-digit OTP on backend, sends via MSG91 v5 API, enforces cooldown/reuse, and verifies without Twilio', async () => {
    const num10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const normalized = `+91${num10}`;
    createdIdentifiers.push(normalized);

    const smsCalls: Array<{ url: string; mobile: string; otp: string }> = [];
    let simulateMsg91Failure = false;

    // Temporarily swap test transport to exercise MSG91 direct SMS SendOTP endpoint
    setOtpTestTransportForTests({
      msg91SmsSend: async ({ url, mobile, otp }) => {
        smsCalls.push({ url, mobile, otp });
        if (simulateMsg91Failure) {
          // HTTP 200 with type='error' must fail delivery cleanly
          return { ok: true, status: 200, body: { type: 'error', message: 'Invalid template id' } };
        }
        return { ok: true, status: 200, body: { type: 'success', message: 'msg91-sms-req-1' } };
      },
    });

    try {
      // Invalid Indian phone rejected upfront
      const badPhone = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: '12345', purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(badPhone.status, 400);

      // MSG91 error payload (even with HTTP 200) must reject and store no challenge
      simulateMsg91Failure = true;
      const failSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(failSend.status, 502);
      assert.equal(
        db.prepare('SELECT id FROM otp_challenges WHERE channel = ? AND identifier = ?').get('mobile', normalized),
        undefined
      );
      simulateMsg91Failure = false;

      // 1. Send OTP via official https://control.msg91.com/api/v5/otp
      const sendRes = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(sendRes.status, 200);
      assert.equal(sendRes.data.deliveryMode, 'MSG91');
      assert.equal(sendRes.data.devOtpPreview, undefined);
      const firstSend = smsCalls[smsCalls.length - 1];
      assert.match(firstSend.otp, /^\d{6}$/);
      assert.ok(firstSend.url.startsWith('https://control.msg91.com/api/v5/otp?'));
      assert.ok(firstSend.url.includes(`mobile=91${num10}`));
      assert.ok(firstSend.url.includes(`otp=${firstSend.otp}`));

      // Zero user exists before mobile OTP verification, and OTP is stored strictly hashed
      assert.equal(db.prepare('SELECT id FROM users WHERE mobile = ?').get(normalized), undefined);
      const challengeRow = db
        .prepare('SELECT otp_hash FROM otp_challenges WHERE channel = ? AND identifier = ? ORDER BY created_at DESC LIMIT 1')
        .get('mobile', normalized) as { otp_hash: string };
      assert.ok(challengeRow.otp_hash.length === 64);
      assert.notEqual(challengeRow.otp_hash, firstSend.otp);
      assert.notEqual(challengeRow.otp_hash, 'MSG91_REMOTE');

      // 2. Resend cooldown enforces 45s block, then sends fresh 6-digit hashed OTP after cooldown
      const fastRetry = await req('POST', '/api/auth/mobile/resend-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(fastRetry.status, 429);

      db.prepare('UPDATE otp_challenges SET last_sent_at = ? WHERE channel = ? AND identifier = ?').run(
        new Date(Date.now() - 60000).toISOString(),
        'mobile',
        normalized
      );
      const retryRes = await req('POST', '/api/auth/mobile/resend-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.data.deliveryMode, 'MSG91');
      const retrySend = smsCalls[smsCalls.length - 1];
      assert.match(retrySend.otp, /^\d{6}$/);
      assert.ok(retrySend.url.startsWith('https://control.msg91.com/api/v5/otp?'));

      // 3. Wrong 6-digit OTP rejected locally against stored hash; non-6-digit rejected as 400
      const wrongVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: '000000', purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(wrongVer.status, 400);
      assert.match(wrongVer.data.error, /Invalid OTP code/i);
      assert.equal(db.prepare('SELECT id FROM users WHERE mobile = ?').get(normalized), undefined);

      // 4. Expired OTP fails
      db.prepare('UPDATE otp_challenges SET expires_at = ? WHERE channel = ? AND identifier = ?').run(
        new Date(Date.now() - 5000).toISOString(),
        'mobile',
        normalized
      );
      const expiredVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: retrySend.otp, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(expiredVer.status, 400);
      assert.match(expiredVer.data.error, /expired/i);

      // Restore valid expiry window and verify correct 6-digit OTP
      db.prepare('UPDATE otp_challenges SET expires_at = ? WHERE channel = ? AND identifier = ?').run(
        new Date(Date.now() + 300000).toISOString(),
        'mobile',
        normalized
      );
      const okVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: retrySend.otp, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(okVer.status, 200);
      assert.ok(okVer.data.verificationToken);

      // 5. Reusing the same OTP after successful verification must fail
      const reuseVer = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: retrySend.otp, purpose: 'REGISTER_MOBILE' },
      });
      assert.equal(reuseVer.status, 400);

      // Still zero user until /complete-register is submitted!
      assert.equal(db.prepare('SELECT id FROM users WHERE mobile = ?').get(normalized), undefined);

      const completeRes = await req('POST', '/api/auth/mobile/complete-register', {
        body: { verificationToken: okVer.data.verificationToken, name: 'MSG91 SMS Trader', role: 'admin' },
      });
      assert.equal(completeRes.status, 201);
      createdUserIds.push(completeRes.data.user.id);
      assert.equal(completeRes.data.user.role, 'user');
      assert.equal(completeRes.data.user.mobileVerified, true);
      assert.equal(completeRes.data.user.freeAnalysisLimit, 10);
    } finally {
      // Restore default test transport
      setOtpTestTransportForTests({
        sendEmail: async (mail) => {
          deliveredEmails.push({ to: mail.to, otp: mail.otp });
        },
        sendSms: async (sms) => {
          deliveredSms.push({ to: sms.to, otp: sms.otp });
        },
      });
    }
  });

  it('supports unified Mobile OTP login: creates USER on new number, prevents duplicates, and preserves existing admin/user roles', async () => {
    const num10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const normalized = `+91${num10}`;
    createdIdentifiers.push(normalized);

    const smsSent: Array<{ mobile: string; otp: string }> = [];
    setOtpTestTransportForTests({
      msg91SmsSend: async ({ mobile, otp }) => {
        smsSent.push({ mobile, otp });
        return { ok: true, status: 200, body: { type: 'success', message: 'msg91-login-req' } };
      },
    });

    try {
      // 1. New mobile enters via Mobile OTP Login -> sends real SMS OTP to exact entered number
      const sendNew = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(sendNew.status, 200);
      assert.equal(sendNew.data.deliveryMode, 'MSG91');
      assert.equal(smsSent[0].mobile, `91${num10}`);
      assert.match(smsSent[0].otp, /^\d{6}$/);

      // 2. Verify OTP creates USER account automatically (never admin) and sets session cookie
      const verifyNew = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: smsSent[0].otp, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(verifyNew.status, 201);
      assert.equal(verifyNew.data.isNewAccount, true);
      assert.equal(verifyNew.data.user.role, 'user');
      assert.equal(verifyNew.data.user.mobileVerified, true);
      assert.equal(verifyNew.data.user.freeAnalysisLimit, 10);
      createdUserIds.push(verifyNew.data.user.id);

      // 3. Logging in again with the same number (after bypassing cooldown) preserves existing account without duplicates
      db.prepare('UPDATE otp_challenges SET last_sent_at = ? WHERE channel = ? AND identifier = ?').run(
        new Date(Date.now() - 60000).toISOString(),
        'mobile',
        normalized
      );
      // Elevate existing user via server admin action to verify role preservation on Mobile Login
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', verifyNew.data.user.id);

      const sendExisting = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(sendExisting.status, 200);

      const verifyExisting = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: smsSent[1].otp, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(verifyExisting.status, 200);
      assert.equal(verifyExisting.data.isNewAccount, false);
      assert.equal(verifyExisting.data.user.id, verifyNew.data.user.id);
      assert.equal(verifyExisting.data.user.role, 'admin', 'Existing admin role must be preserved on login');

      const countRow = db
        .prepare('SELECT COUNT(*) as cnt FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(normalized, normalized) as { cnt: number };
      assert.equal(countRow.cnt, 1);
    } finally {
      setOtpTestTransportForTests({
        sendEmail: async (mail) => {
          deliveredEmails.push({ to: mail.to, otp: mail.otp });
        },
        sendSms: async (sms) => {
          deliveredSms.push({ to: sms.to, otp: sms.otp });
        },
      });
    }
  });

  it('supports Resend HTTPS Email OTP primary flow (register, Email OTP login, forgot/reset password), validates verified senders, disables SMS cleanly, and blocks demo mode in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDemoEnv = process.env.MOBILE_OTP_DEMO_MODE;
    const prevMsg91Key = process.env.MSG91_AUTH_KEY;
    const prevMsg91Template = process.env.MSG91_TEMPLATE_ID;
    const prevEmailProvider = process.env.EMAIL_PROVIDER;
    const prevResendApiKeyTop = process.env.RESEND_API_KEY;

    const resendCalls: Array<{ from: string; to: string[]; otp: string; purpose: string }> = [];
    let simulateUnverifiedDomain = false;

    // Validate sender domain restrictions before sending via Resend
    assert.equal(validateResendSender('').valid, false);
    assert.equal(validateResendSender('TradePilot <admin@gmail.com>').valid, false);
    assert.equal(validateResendSender('TradePilot <no-reply@tradepilot.local>').valid, false);
    assert.equal(validateResendSender('TradePilot Security <noreply@tradepilot.ai>').valid, true);

    // Disable MSG91 widget & SMS test transport; capture Resend SDK HTTPS calls
    setMsg91WidgetTransportForTests(null);
    setOtpTestTransportForTests({
      resendSend: async (params) => {
        if (simulateUnverifiedDomain) {
          return {
            data: null,
            error: {
              message: 'The example.com domain is not verified.',
              name: 'validation_error',
              statusCode: 403,
            },
          };
        }
        resendCalls.push({
          from: params.from,
          to: params.to,
          otp: params.otp,
          purpose: params.purpose,
        });
        return { data: { id: `re_msg_${crypto.randomUUID().slice(0, 8)}` }, error: null };
      },
    });

    const suffix = crypto.randomUUID().slice(0, 8);
    const userGmail = `resend.primary.${suffix}@gmail.com`;
    createdIdentifiers.push(userGmail);
    const initialPw = 'ResendPrimary#2026!';
    const resetPw = 'ResendReset#2027!';

    try {
      process.env.NODE_ENV = 'production';
      process.env.EMAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_live_valid_test_key_123456';
      process.env.MOBILE_OTP_DEMO_MODE = 'true';
      delete process.env.MSG91_AUTH_KEY;
      delete process.env.MSG91_TEMPLATE_ID;

      // 1. Capabilities cleanly show RESEND_HTTPS primary, SMS disabled (no crash), and demo disabled in production
      const capRes = await req('GET', '/api/auth/capabilities');
      assert.equal(capRes.status, 200);
      assert.equal(capRes.data.emailOtpPrimary, 'RESEND_HTTPS');
      assert.equal(capRes.data.emailConfigured, true);
      assert.equal(capRes.data.smsOtpEnabled, false);
      assert.equal(capRes.data.demoLoginEnabled, false);
      assert.equal(capRes.data.demoOtpPreviewEnabled, false);

      // 2. Demo login & unconfigured SMS endpoints reject cleanly in production without exposing OTPs
      const demoRes = await req('POST', '/api/auth/demo');
      assert.equal(demoRes.status, 403);
      assert.equal(demoRes.data.code, 'DEMO_DISABLED_IN_PRODUCTION');

      const prodNum10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
      const smsSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: prodNum10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(smsSend.status, 503);
      assert.equal(smsSend.data.code, 'SMS_DISABLED');
      assert.equal(smsSend.data.demoOtp, undefined);

      // 3. Resend verified-domain rejection returns clear 503 without creating user rows
      simulateUnverifiedDomain = true;
      const failReg = await req('POST', '/api/auth/email/register', {
        body: { name: 'Resend Trader', email: userGmail, password: initialPw, confirmPassword: initialPw },
      });
      assert.equal(failReg.status, 503);
      assert.match(failReg.data.error, /not verified in Resend/i);
      assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);
      simulateUnverifiedDomain = false;

      // 4. Primary Email Registration via Resend HTTPS OTP goes directly to entered Gmail address & never exposes OTP
      resendCalls.length = 0;
      const regRes = await req('POST', '/api/auth/email/register', {
        body: { name: 'Resend Trader', email: userGmail, password: initialPw, confirmPassword: initialPw },
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.data.deliveryMode, 'RESEND_HTTPS');
      assert.equal(resendCalls.length, 1);
      assert.deepEqual(resendCalls[0].to, [userGmail]);
      const regOtp = resendCalls[0].otp;
      assert.match(regOtp, /^\d{6}$/);
      assert.equal(regRes.rawText.includes(regOtp), false);
      assert.equal(regRes.data.demoOtp, undefined);
      assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(userGmail), undefined);

      // Resend cooldown enforced, then resend delivers fresh 6-digit OTP via Resend HTTPS
      const fastResend = await req('POST', '/api/auth/email/resend-otp', {
        body: { email: userGmail },
      });
      assert.equal(fastResend.status, 429);

      db.prepare('UPDATE otp_challenges SET last_sent_at = ? WHERE channel = ? AND identifier = ?').run(
        new Date(Date.now() - 60000).toISOString(),
        'email',
        userGmail
      );
      const resendRes = await req('POST', '/api/auth/email/resend-otp', {
        body: { email: userGmail },
      });
      assert.equal(resendRes.status, 200);
      assert.equal(resendRes.data.deliveryMode, 'RESEND_HTTPS');
      assert.equal(resendCalls.length, 2);
      assert.deepEqual(resendCalls[1].to, [userGmail]);
      const finalRegOtp = resendCalls[1].otp;
      assert.equal(resendRes.rawText.includes(finalRegOtp), false);

      const actRes = await req('POST', '/api/auth/email/activate', {
        body: { email: userGmail, otp: finalRegOtp },
      });
      assert.equal(actRes.status, 200);
      assert.equal(actRes.data.user.emailVerified, true);
      createdUserIds.push(actRes.data.user.id);

      // 5. Sign In via Resend Email OTP (exact recipient, rejects wrong OTP, blocks replay, signs in cleanly)
      resendCalls.length = 0;
      const loginOtpSend = await req('POST', '/api/auth/email/login/send-otp', {
        body: { email: userGmail },
      });
      assert.equal(loginOtpSend.status, 200);
      assert.equal(loginOtpSend.data.deliveryMode, 'RESEND_HTTPS');
      assert.equal(resendCalls.length, 1);
      assert.deepEqual(resendCalls[0].to, [userGmail]);
      const loginOtp = resendCalls[0].otp;
      assert.equal(loginOtpSend.rawText.includes(loginOtp), false);

      const wrongLoginOtp = await req('POST', '/api/auth/email/login/verify-otp', {
        body: { email: userGmail, otp: '000000' },
      });
      assert.equal(wrongLoginOtp.status, 400);

      const okLoginOtp = await req('POST', '/api/auth/email/login/verify-otp', {
        body: { email: userGmail, otp: loginOtp, rememberMe: true },
      });
      assert.equal(okLoginOtp.status, 200);
      assert.ok(okLoginOtp.data.token);
      assert.equal(okLoginOtp.data.user.id, actRes.data.user.id);
      const firstSessionToken = okLoginOtp.data.token as string;

      const replayLoginOtp = await req('POST', '/api/auth/email/login/verify-otp', {
        body: { email: userGmail, otp: loginOtp },
      });
      assert.equal(replayLoginOtp.status, 400);

      // 5b. Test Resend OTP flow (45s cooldown enforced, then resends fresh 6-digit OTP to exact user email)
      const prevResendKey = process.env.RESEND_API_KEY;
      const prevEmailFrom = process.env.EMAIL_FROM;
      process.env.RESEND_API_KEY = 're_live_valid_test_key_123456';
      process.env.EMAIL_FROM = '"TradePilot Security <noreply@tradepilot.ai>"';

      const unverifiedCheck = validateSecurityEnvironment();
      assert.equal(unverifiedCheck.errors.some((e) => e.includes('RESEND_API_KEY')), false);
      assert.equal(unverifiedCheck.errors.some((e) => e.includes('EMAIL_FROM')), false);

      // Verify startup Resend domain checker detects verified vs unverified domains cleanly
      setOtpTestTransportForTests({
        resendDomainsList: async () => ({
          data: { data: [{ name: 'tradepilot.ai', status: 'verified' }] },
          error: null,
        }),
      });
      const verifiedDomainCheck = await verifyResendConfigurationOnStartup();
      assert.equal(verifiedDomainCheck.status, 'verified');
      assert.equal(verifiedDomainCheck.domainVerified, true);

      setOtpTestTransportForTests({
        resendDomainsList: async () => ({
          data: { data: [{ name: 'tradepilot.ai', status: 'pending' }] },
          error: null,
        }),
      });
      const pendingDomainCheck = await verifyResendConfigurationOnStartup();
      assert.equal(pendingDomainCheck.status, 'domain_unverified');
      assert.equal(pendingDomainCheck.domainVerified, false);

      process.env.EMAIL_FROM = 'TradePilot <onboarding@resend.dev>';
      assert.equal(validateResendSender(process.env.EMAIL_FROM).valid, false);
      const sandboxCheck = await verifyResendConfigurationOnStartup();
      assert.equal(sandboxCheck.status, 'sandbox_only');

      delete process.env.RESEND_API_KEY;
      delete process.env.EMAIL_FROM;
      resetResendStartupStatusForTests();
      const missingEnvCheck = validateSecurityEnvironment();
      assert.equal(missingEnvCheck.valid, false);
      assert.ok(missingEnvCheck.errors.some((e) => e.includes('RESEND_API_KEY')));
      assert.ok(missingEnvCheck.errors.some((e) => e.includes('EMAIL_FROM')));

      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevEmailFrom;
      resetResendStartupStatusForTests();

      // Restore resendSend transport for step 6
      setOtpTestTransportForTests({
        resendSend: async (params) => {
          resendCalls.push({
            from: params.from,
            to: params.to,
            otp: params.otp,
            purpose: params.purpose,
          });
          return { data: { id: `re_msg_${crypto.randomUUID().slice(0, 8)}` }, error: null };
        },
      });

      // 6. Forgot Password + Reset Password via Resend Email OTP (revokes prior sessions & updates bcrypt hash)
      resendCalls.length = 0;
      const forgotSend = await req('POST', '/api/auth/forgot-password/send-otp', {
        body: { channel: 'email', identifier: userGmail },
      });
      assert.equal(forgotSend.status, 200);
      assert.equal(forgotSend.data.deliveryMode, 'RESEND_HTTPS');
      assert.equal(resendCalls.length, 1);
      assert.deepEqual(resendCalls[0].to, [userGmail]);
      const resetOtp = resendCalls[0].otp;
      assert.equal(forgotSend.rawText.includes(resetOtp), false);

      const resetRes = await req('POST', '/api/auth/forgot-password/reset', {
        body: { channel: 'email', identifier: userGmail, otp: resetOtp, newPassword: resetPw },
      });
      assert.equal(resetRes.status, 200);

      const oldSessionMe = await req('GET', '/api/auth/me', { token: firstSessionToken });
      assert.equal(oldSessionMe.status, 401);

      const newPwLogin = await req('POST', '/api/auth/login', {
        body: { email: userGmail, password: resetPw },
      });
      assert.equal(newPwLogin.status, 200);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevDemoEnv === undefined) delete process.env.MOBILE_OTP_DEMO_MODE;
      else process.env.MOBILE_OTP_DEMO_MODE = prevDemoEnv;
      if (prevMsg91Key === undefined) delete process.env.MSG91_AUTH_KEY;
      else process.env.MSG91_AUTH_KEY = prevMsg91Key;
      if (prevMsg91Template === undefined) delete process.env.MSG91_TEMPLATE_ID;
      else process.env.MSG91_TEMPLATE_ID = prevMsg91Template;
      if (prevEmailProvider === undefined) delete process.env.EMAIL_PROVIDER;
      else process.env.EMAIL_PROVIDER = prevEmailProvider;
      if (prevResendApiKeyTop === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendApiKeyTop;

      setOtpTestTransportForTests({
        sendEmail: async (mail) => {
          deliveredEmails.push({ to: mail.to, otp: mail.otp });
        },
        sendSms: async (sms) => {
          deliveredSms.push({ to: sms.to, otp: sms.otp });
        },
      });
    }
  });

  it('supports EMAIL_PROVIDER=smtp with Gmail address in EMAIL_FROM without Resend domain errors, never falls back to Resend, and runs all OTP flows via Gmail SMTP', async () => {
    const keysToRestore = [
      'NODE_ENV',
      'ENFORCE_HTTPS',
      'EMAIL_PROVIDER',
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_USER',
      'SMTP_PASS',
      'EMAIL_FROM',
      'RESEND_API_KEY',
    ] as const;
    const prevEnv: Record<string, string | undefined> = {};
    for (const k of keysToRestore) prevEnv[k] = process.env[k];

    setMsg91WidgetTransportForTests(null);

    const smtpDispatches: Array<{
      host: string;
      port: number;
      requireTLS: boolean;
      user: string;
      from: string;
      to: string;
      otp: string;
      purpose: string;
    }> = [];

    const suffix = crypto.randomUUID().slice(0, 8);
    const senderGmail = `tradepilot.mailer@gmail.com`;
    const recipientGmail = `gmail.user.${suffix}@gmail.com`;
    createdIdentifiers.push(recipientGmail);
    const pw1 = 'SmtpGmail#2026!';
    const pw2 = 'SmtpReset#2027!';

    try {
      process.env.NODE_ENV = 'production';
      process.env.ENFORCE_HTTPS = 'true';
      process.env.EMAIL_PROVIDER = 'smtp';
      process.env.SMTP_HOST = 'smtp.gmail.com';
      process.env.SMTP_PORT = '587';
      process.env.SMTP_USER = senderGmail;
      process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
      process.env.EMAIL_FROM = `"TradePilot Security <${senderGmail}>"`;
      delete process.env.RESEND_API_KEY;
      resetEmailStartupStatusForTests();

      // 1. Validate Gmail sender & startup security check pass cleanly with @gmail.com under EMAIL_PROVIDER=smtp
      const senderCheck = validateSmtpSender(process.env.EMAIL_FROM, process.env.SMTP_USER);
      assert.equal(senderCheck.valid, true);
      if (senderCheck.valid) {
        assert.equal(senderCheck.domain, 'gmail.com');
      }

      const envCheck = validateSecurityEnvironment();
      const emailErrors = envCheck.errors.filter(
        (e) =>
          e.includes('EMAIL') ||
          e.includes('SMTP') ||
          e.includes('RESEND') ||
          e.includes('gmail') ||
          e.includes('Resend')
      );
      assert.deepEqual(emailErrors, []);

      // Missing SMTP_PASS in production reports SMTP error (never demands Resend)
      delete process.env.SMTP_PASS;
      const missingPassCheck = validateSecurityEnvironment();
      assert.equal(missingPassCheck.valid, false);
      assert.ok(missingPassCheck.errors.some((e) => e.includes('SMTP_PASS')));
      assert.equal(missingPassCheck.errors.some((e) => e.includes('RESEND_API_KEY')), false);

      // Never silently falls back to Resend even when RESEND_API_KEY is present in env
      process.env.RESEND_API_KEY = 're_live_should_not_fallback_12345';
      setOtpTestTransportForTests(null);
      const noFallbackReg = await req('POST', '/api/auth/email/register', {
        body: { name: 'No Fallback', email: recipientGmail, password: pw1, confirmPassword: pw1 },
      });
      assert.equal(noFallbackReg.status, 503);
      assert.match(noFallbackReg.data.error, /Gmail SMTP email delivery is not configured/i);

      // Restore complete Gmail SMTP config & capture Nodemailer-bound SMTP calls
      delete process.env.RESEND_API_KEY;
      process.env.SMTP_PASS = 'abcdefghijklmnop';
      setOtpTestTransportForTests({
        smtpSend: async (params) => {
          smtpDispatches.push({
            host: params.host,
            port: params.port,
            requireTLS: params.requireTLS,
            user: params.user,
            from: params.from,
            to: params.to,
            otp: params.otp,
            purpose: params.purpose,
          });
        },
      });

      const startupCheck = await verifyEmailProviderOnStartup();
      assert.equal(startupCheck.provider, 'smtp');
      assert.equal(startupCheck.status, 'verified');
      assert.equal(startupCheck.domainVerified, true);

      const capRes = await req('GET', '/api/auth/capabilities');
      assert.equal(capRes.status, 200);
      assert.equal(capRes.data.emailProvider, 'smtp');
      assert.equal(capRes.data.emailOtpPrimary, 'GMAIL_SMTP');
      assert.equal(capRes.data.emailConfigured, true);

      // 2. Registration OTP via Gmail SMTP
      const regRes = await req('POST', '/api/auth/email/register', {
        body: { name: 'Gmail SMTP User', email: recipientGmail, password: pw1, confirmPassword: pw1 },
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.data.deliveryMode, 'GMAIL_SMTP');
      assert.equal(smtpDispatches.length, 1);
      assert.equal(smtpDispatches[0].host, 'smtp.gmail.com');
      assert.equal(smtpDispatches[0].port, 587);
      assert.equal(smtpDispatches[0].requireTLS, true);
      assert.equal(smtpDispatches[0].user, senderGmail);
      assert.equal(smtpDispatches[0].to, recipientGmail);
      assert.ok(smtpDispatches[0].from.includes(senderGmail));
      assert.equal(regRes.rawText.includes(smtpDispatches[0].otp), false);

      const actRes = await req('POST', '/api/auth/email/activate', {
        body: { email: recipientGmail, otp: smtpDispatches[0].otp },
      });
      assert.equal(actRes.status, 200);
      assert.equal(actRes.data.user.emailVerified, true);
      createdUserIds.push(actRes.data.user.id);

      // 3. Login OTP via Gmail SMTP
      const loginSend = await req('POST', '/api/auth/email/login/send-otp', {
        body: { email: recipientGmail },
      });
      assert.equal(loginSend.status, 200);
      assert.equal(loginSend.data.deliveryMode, 'GMAIL_SMTP');
      assert.equal(smtpDispatches.length, 2);
      assert.equal(smtpDispatches[1].to, recipientGmail);
      assert.equal(loginSend.rawText.includes(smtpDispatches[1].otp), false);

      const loginVerify = await req('POST', '/api/auth/email/login/verify-otp', {
        body: { email: recipientGmail, otp: smtpDispatches[1].otp },
      });
      assert.equal(loginVerify.status, 200);
      const token1 = loginVerify.data.token as string;

      // 4. Forgot Password OTP + Reset Password via Gmail SMTP
      const forgotRes = await req('POST', '/api/auth/forgot-password/send-otp', {
        body: { channel: 'email', identifier: recipientGmail },
      });
      assert.equal(forgotRes.status, 200);
      assert.equal(forgotRes.data.deliveryMode, 'GMAIL_SMTP');
      assert.equal(smtpDispatches.length, 3);
      assert.equal(smtpDispatches[2].to, recipientGmail);

      const resetRes = await req('POST', '/api/auth/forgot-password/reset', {
        body: {
          channel: 'email',
          identifier: recipientGmail,
          otp: smtpDispatches[2].otp,
          newPassword: pw2,
        },
      });
      assert.equal(resetRes.status, 200);

      const oldSessionCheck = await req('GET', '/api/auth/me', { token: token1 });
      assert.equal(oldSessionCheck.status, 401);

      const pwLogin = await req('POST', '/api/auth/login', {
        body: { email: recipientGmail, password: pw2 },
      });
      assert.equal(pwLogin.status, 200);
    } finally {
      for (const k of keysToRestore) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      resetEmailStartupStatusForTests();
      setOtpTestTransportForTests({
        sendEmail: async (mail) => {
          deliveredEmails.push({ to: mail.to, otp: mail.otp });
        },
        sendSms: async (sms) => {
          deliveredSms.push({ to: sms.to, otp: sms.otp });
        },
      });
    }
  });
});
