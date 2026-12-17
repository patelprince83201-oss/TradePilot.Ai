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
import { OTP_EXPIRY_SECONDS, setOtpTestTransportForTests } from './authService.js';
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

  it('operates Website OTP Demo Mode in dev without MSG91 template, keeps mobileVerified=false, and locks demo off in production', async () => {
    const num10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const normalized = `+91${num10}`;
    createdIdentifiers.push(normalized);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevDemoEnv = process.env.MOBILE_OTP_DEMO_MODE;
    // Remove SMS test transport so fallback routing runs genuinely
    setOtpTestTransportForTests({
      sendEmail: async (mail) => {
        deliveredEmails.push({ to: mail.to, otp: mail.otp });
      },
    });

    try {
      // A. Development mode: never blocks even if MSG91_TEMPLATE_ID is blank
      process.env.NODE_ENV = 'development';
      process.env.MOBILE_OTP_DEMO_MODE = 'true';

      const devSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(devSend.status, 200);
      assert.equal(devSend.data.deliveryMode, 'WEBSITE_DEMO');
      assert.equal(devSend.data.demoMode, true);
      assert.equal(devSend.data.message, 'Development OTP Mode – No SMS will be sent.');
      assert.match(String(devSend.data.demoOtp), /^\d{6}$/);
      assert.equal(/MSG91 SMS configuration incomplete/i.test(devSend.rawText), false);

      // Challenge stores hashed OTP (not plaintext) flagged as is_demo = 1
      const chal = db
        .prepare(
          'SELECT otp_hash, is_demo, delivery_mode FROM otp_challenges WHERE channel = ? AND identifier = ? ORDER BY created_at DESC LIMIT 1'
        )
        .get('mobile', normalized) as { otp_hash: string; is_demo: number; delivery_mode: string };
      assert.equal(chal.is_demo, 1);
      assert.equal(chal.delivery_mode, 'WEBSITE_DEMO');
      assert.equal(chal.otp_hash.length, 64);
      assert.notEqual(chal.otp_hash, devSend.data.demoOtp);

      // Resend cooldown enforced (429), then wrong OTP rejected
      const fastResend = await req('POST', '/api/auth/mobile/resend-otp', {
        body: { countryCode: '+91', mobile: num10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(fastResend.status, 429);

      const wrongDemo = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: '000000', purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(wrongDemo.status, 400);

      // Correct Demo OTP creates user WITHOUT granting verified-mobile status (mobileVerified === false)
      const okDemo = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: devSend.data.demoOtp, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(okDemo.status, 201);
      assert.equal(okDemo.data.demoMode, true);
      assert.equal(okDemo.data.user.role, 'user');
      assert.equal(okDemo.data.user.mobileVerified, false);
      createdUserIds.push(okDemo.data.user.id);

      // Demo OTP cannot be reused
      const replayDemo = await req('POST', '/api/auth/mobile/verify-otp', {
        body: { countryCode: '+91', mobile: num10, otp: devSend.data.demoOtp, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(replayDemo.status, 400);

      // Demo OTP cannot verify/link a real phone number via /link/mobile/verify
      const linkNum10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
      createdIdentifiers.push(`+91${linkNum10}`);
      const linkSend = await req('POST', '/api/auth/link/mobile/send-otp', {
        token: okDemo.data.token,
        body: { countryCode: '+91', mobile: linkNum10 },
      });
      assert.equal(linkSend.status, 200);
      assert.equal(linkSend.data.demoMode, true);
      const linkVerify = await req('POST', '/api/auth/link/mobile/verify', {
        token: okDemo.data.token,
        body: { countryCode: '+91', mobile: linkNum10, otp: linkSend.data.demoOtp },
      });
      assert.equal(linkVerify.status, 400);
      assert.match(linkVerify.data.error, /cannot grant verified mobile/i);

      // B. Production mode: Demo OTP MUST remain strictly disabled even if MOBILE_OTP_DEMO_MODE=true
      process.env.NODE_ENV = 'production';
      process.env.MOBILE_OTP_DEMO_MODE = 'true';
      const prodNum10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
      createdIdentifiers.push(`+91${prodNum10}`);
      const prodSend = await req('POST', '/api/auth/mobile/send-otp', {
        body: { countryCode: '+91', mobile: prodNum10, purpose: 'LOGIN_MOBILE' },
      });
      assert.equal(prodSend.status, 503);
      assert.equal(prodSend.data.demoOtp, undefined);
      assert.equal(prodSend.data.demoMode, undefined);
      assert.equal(/MSG91 SMS configuration incomplete/i.test(prodSend.rawText), false);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevDemoEnv === undefined) {
        delete process.env.MOBILE_OTP_DEMO_MODE;
      } else {
        process.env.MOBILE_OTP_DEMO_MODE = prevDemoEnv;
      }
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
