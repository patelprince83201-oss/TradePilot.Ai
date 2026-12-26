import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { isOriginAllowed } from '../config.js';
import { db, initDatabase } from '../db.js';
import { authRouter } from '../routes/auth.js';
import { attachUser, hashPassword } from '../security.js';
import {
  getAuthCapabilities,
  setOtpTestTransportForTests,
} from './authService.js';
import { setFirebaseTokenVerifierForTests } from './firebaseAdminService.js';

initDatabase();

const cleanupUserIds: string[] = [];
const cleanupMobiles: string[] = [];
let server: http.Server;
let baseUrl = '';

async function reqJson(
  method: string,
  pathUrl: string,
  opts: { body?: unknown; token?: string } = {}
): Promise<{ status: number; data: Record<string, any>; cookies: string[] }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
  return { status: res.status, data, cookies };
}

function uniqueIndianMobile(prefix: '6' | '7' | '8' | '9'): { local: string; e164: string } {
  const local = `${prefix}${String(crypto.randomInt(100000000, 999999999))}`;
  const e164 = `+91${local}`;
  cleanupMobiles.push(e164);
  return { local, e164 };
}

describe('Real Multi-User SMS Phone OTP Authentication (Twilio, MSG91 & Firebase)', () => {
  const origEnv = {
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_FROM_NUMBER: process.env.TWILIO_FROM_NUMBER,
    MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY,
    MSG91_TEMPLATE_ID: process.env.MSG91_TEMPLATE_ID,
    ADMIN_PHONE: process.env.ADMIN_PHONE,
    OWNER_ADMIN_PHONE: process.env.OWNER_ADMIN_PHONE,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  };

  before(async () => {
    const app = express();
    app.use((req, res, next) =>
      cors({
        origin(origin, callback) {
          if (isOriginAllowed(origin, req.get('host'))) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
        credentials: true,
      })(req, res, next)
    );
    app.use(express.json());
    app.use(cookieParser());
    app.use(attachUser);
    app.use('/api/auth', authRouter);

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
    setFirebaseTokenVerifierForTests(null);

    for (const [key, val] of Object.entries(origEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }

    for (const mob of cleanupMobiles) {
      const users = db
        .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .all(mob, mob) as Array<{ id: string }>;
      for (const u of users) cleanupUserIds.push(u.id);
      db.prepare('DELETE FROM otp_challenges WHERE identifier = ?').run(mob);
      db.prepare('DELETE FROM consumed_firebase_tokens WHERE phone_number = ?').run(mob);
    }

    for (const uid of cleanupUserIds) {
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM watchlists WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM paper_accounts WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('1-9 (Twilio): Two users A & B receive distinct OTPs on their own phones, cross-OTP is rejected, invalid/expired/reused OTPs are rejected, sessions issued cleanly, new user = USER, existing ADMIN stays ADMIN', async () => {
    setFirebaseTokenVerifierForTests(null);
    process.env.SMS_PROVIDER = 'twilio';
    process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_TWILIO_SID_12345';
    process.env.TWILIO_AUTH_TOKEN = 'twilio_super_secret_token_987';
    process.env.TWILIO_FROM_NUMBER = '+15005550006';
    process.env.ADMIN_PHONE = '+919999000001';
    process.env.OWNER_ADMIN_PHONE = '+919999000001';

    const sentMessages: Array<{ to: string; otp: string; url: string }> = [];
    setOtpTestTransportForTests({
      twilioSmsSend: async ({ url, to, otp }) => {
        sentMessages.push({ url, to, otp });
        return { ok: true, status: 201, body: { sid: `SM_${crypto.randomUUID()}` } };
      },
    });

    const numA = uniqueIndianMobile('9');
    const numB = uniqueIndianMobile('8');

    // Capabilities reflect Twilio active without leaking secrets
    const capRes = await reqJson('GET', '/api/auth/capabilities');
    assert.equal(capRes.status, 200);
    assert.equal(capRes.data.smsOtpEnabled, true);
    assert.equal(capRes.data.smsProviderActive, 'twilio');
    assert.equal('twilioAuthToken' in capRes.data, false);

    // 1. Number A requests OTP -> receives on Number A only, OTP never in HTTP response
    const sendA = await reqJson('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: numA.local, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(sendA.status, 200);
    assert.equal(sendA.data.provider, 'twilio');
    assert.equal(sendA.data.mobile, numA.e164);
    assert.equal('otp' in sendA.data, false, 'OTP must NEVER appear in API response');

    const msgA = sentMessages.find((m) => m.to === numA.e164);
    assert.ok(msgA, 'Number A must receive SMS directly');
    assert.match(msgA.otp, /^\d{6}$/);
    assert.notEqual(msgA.to, '+919999000001', 'Must never route user OTP to admin phone');

    // 2. Number B requests OTP -> receives unique OTP on Number B only
    const sendB = await reqJson('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: numB.local, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(sendB.status, 200);
    assert.equal(sendB.data.mobile, numB.e164);
    assert.equal('otp' in sendB.data, false);

    const msgB = sentMessages.find((m) => m.to === numB.e164);
    assert.ok(msgB, 'Number B must receive SMS directly');
    assert.match(msgB.otp, /^\d{6}$/);
    assert.notEqual(msgA.otp, msgB.otp, 'Each user must get their own unique OTP');

    // Confirm SQLite otp_challenges does not store plain-text OTP
    const rawStoredA = db
      .prepare('SELECT otp_hash FROM otp_challenges WHERE channel = ? AND identifier = ?')
      .get('mobile', numA.e164) as { otp_hash: string };
    assert.ok(rawStoredA);
    assert.notEqual(rawStoredA.otp_hash, msgA.otp);

    // 3 & 4. Cross-number OTP rejection: Number B's OTP cannot verify Number A, and vice versa
    const crossA = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numA.local, countryCode: '+91', otp: msgB.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(crossA.status, 400);

    const crossB = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numB.local, countryCode: '+91', otp: msgA.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(crossB.status, 400);

    // 5. Invalid OTP is rejected (with attempt counter enforcement)
    const badOtp = msgA.otp === '123456' ? '654321' : '123456';
    const invalidRes = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numA.local, countryCode: '+91', otp: badOtp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(invalidRes.status, 400);
    assert.match(invalidRes.data.error, /Invalid OTP code/i);

    // 7 & 9. Valid OTP verifies Number A, creates USER role (201), issues working session
    const verifyA = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numA.local, countryCode: '+91', otp: msgA.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(verifyA.status, 201);
    assert.equal(verifyA.data.isNewAccount, true);
    assert.equal(verifyA.data.ok, true);
    assert.equal(verifyA.data.user.role, 'user');
    assert.equal(verifyA.data.user.mobileVerified, true);
    assert.ok(verifyA.data.token);

    const meA = await reqJson('GET', '/api/auth/me', { token: verifyA.data.token });
    assert.equal(meA.status, 200);
    assert.equal(meA.data.user.role, 'user');
    assert.equal(meA.data.user.mobile, numA.e164);

    // OTP reuse after verification is rejected
    const reuseA = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numA.local, countryCode: '+91', otp: msgA.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(reuseA.status, 400);

    // Number B verifies ONLY with its own OTP -> creates separate USER account (201)
    const verifyB = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numB.local, countryCode: '+91', otp: msgB.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(verifyB.status, 201);
    assert.equal(verifyB.data.isNewAccount, true);
    assert.equal(verifyB.data.user.role, 'user');
    assert.notEqual(verifyB.data.user.id, verifyA.data.user.id);

    // 6. Expired OTP is rejected cleanly
    const numExpired = uniqueIndianMobile('7');
    const sendExp = await reqJson('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: numExpired.local, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(sendExp.status, 200);
    const msgExp = sentMessages.find((m) => m.to === numExpired.e164)!;
    assert.ok(msgExp);
    db.prepare('UPDATE otp_challenges SET expires_at = ? WHERE identifier = ?').run(
      new Date(Date.now() - 60_000).toISOString(),
      numExpired.e164
    );
    const verifyExp = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numExpired.local, countryCode: '+91', otp: msgExp.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(verifyExp.status, 400);
    assert.match(verifyExp.data.error, /expired/i);

    // 8. Existing ADMIN account logging in via SMS OTP retains ADMIN role
    const adminMob = uniqueIndianMobile('9');
    const existingAdminId = `sms-admin-${crypto.randomUUID()}`;
    cleanupUserIds.push(existingAdminId);
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (
         id, email, canonical_email, mobile, canonical_mobile, name, password_hash,
         role, email_verified, mobile_verified, authentication_methods, is_active, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'Existing Admin', ?, 'admin', 1, 1, ?, 1, ?, ?)`
    ).run(
      existingAdminId,
      `${existingAdminId}@example.com`,
      `${existingAdminId}@example.com`,
      adminMob.e164,
      adminMob.e164,
      hashPassword('AdminPass@1234'),
      JSON.stringify(['password', 'mobile_otp']),
      nowIso,
      nowIso
    );

    const sendAdmin = await reqJson('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: adminMob.local, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(sendAdmin.status, 200);
    const msgAdmin = sentMessages.find((m) => m.to === adminMob.e164)!;
    assert.ok(msgAdmin);

    const verifyAdmin = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: adminMob.local, countryCode: '+91', otp: msgAdmin.otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(verifyAdmin.status, 200);
    assert.equal(verifyAdmin.data.user.id, existingAdminId);
    assert.equal(verifyAdmin.data.user.role, 'admin', 'Existing ADMIN must retain ADMIN role');
  });

  it('MSG91 Indian SMS delivery sends OTP directly to each entered +91 number in 91XXXXXXXXXX format and authenticates', async () => {
    setFirebaseTokenVerifierForTests(null);
    process.env.SMS_PROVIDER = 'msg91';
    process.env.MSG91_AUTH_KEY = 'msg91_secret_key_test_12345';
    process.env.MSG91_TEMPLATE_ID = 'tpl_tradepilot_otp_1';

    const msg91Calls: Array<{ mobile: string; otp: string; templateId: string }> = [];
    setOtpTestTransportForTests({
      msg91SmsSend: async ({ mobile, otp, templateId }) => {
        msg91Calls.push({ mobile, otp, templateId });
        return { ok: true, status: 200, body: { type: 'success', request_id: 'req_123' } };
      },
    });

    assert.equal(getAuthCapabilities().smsProviderActive, 'msg91');

    const numIndia = uniqueIndianMobile('8');
    const sendRes = await reqJson('POST', '/api/auth/mobile/send-otp', {
      body: { mobile: numIndia.local, countryCode: '+91', purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.data.provider, 'msg91');
    assert.equal(msg91Calls.length, 1);
    assert.equal(msg91Calls[0].mobile, `91${numIndia.local}`);
    assert.equal(msg91Calls[0].templateId, 'tpl_tradepilot_otp_1');

    const verifyRes = await reqJson('POST', '/api/auth/mobile/verify-otp', {
      body: { mobile: numIndia.local, countryCode: '+91', otp: msg91Calls[0].otp, purpose: 'LOGIN_MOBILE' },
    });
    assert.equal(verifyRes.status, 201);
    assert.equal(verifyRes.data.user.role, 'user');
    assert.equal(verifyRes.data.user.mobile, numIndia.e164);
  });

  it('Multi-Environment CORS & Cross-Site Cookies support localhost, Vercel, and Render dynamically', async () => {
    process.env.SMS_PROVIDER = 'firebase';
    process.env.ALLOWED_ORIGINS = 'https://tradepilot-ai-zeta-nine.vercel.app';
    const crossToken = `valid-cross-origin-firebase-id-token-${crypto.randomUUID()}`;
    const crossUid = `fb-cross-${crypto.randomUUID()}`;
    const crossMob = uniqueIndianMobile('9');
    setFirebaseTokenVerifierForTests(async () => ({
      uid: crossUid,
      phone_number: crossMob.e164,
      auth_time: Math.floor(Date.now() / 1000),
      firebase: { sign_in_provider: 'phone' },
    }));

    // Verify Origin allowlist helper across localhost, Vercel, Render same-host, and untrusted origins
    assert.equal(isOriginAllowed('http://localhost:5173', '127.0.0.1:4000'), true);
    assert.equal(isOriginAllowed('http://127.0.0.1:5173', 'localhost:4000'), true);
    assert.equal(isOriginAllowed('https://tradepilot-ai-zeta-nine.vercel.app', 'tradepilot-api.onrender.com'), true);
    assert.equal(isOriginAllowed('https://tradepilot-app.onrender.com', 'tradepilot-app.onrender.com'), true);
    assert.equal(isOriginAllowed('https://evil-phishing.example.com', 'tradepilot-api.onrender.com'), false);

    // Simulate cross-origin Vercel HTTPS request hitting backend over TLS proxy (x-forwarded-proto: https)
    const verifyRes = await fetch(`${baseUrl}/api/auth/mobile/verify-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://tradepilot-ai-zeta-nine.vercel.app',
        Host: 'tradepilot-api.onrender.com',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({
        mobile: crossMob.local,
        countryCode: '+91',
        idToken: crossToken,
        purpose: 'LOGIN_MOBILE',
      }),
    });
    assert.equal(verifyRes.status, 201);
    assert.equal(
      verifyRes.headers.get('access-control-allow-origin'),
      'https://tradepilot-ai-zeta-nine.vercel.app'
    );
    assert.equal(verifyRes.headers.get('access-control-allow-credentials'), 'true');
    const setCookies = (
      verifyRes.headers as unknown as { getSetCookie?: () => string[] }
    ).getSetCookie?.() || [];
    const sessionCookie = setCookies.find((c) => c.startsWith('tp_session=')) || '';
    assert.ok(sessionCookie.includes('SameSite=None'), `Expected SameSite=None on cross-origin HTTPS cookie, got: ${sessionCookie}`);
    assert.ok(sessionCookie.includes('Secure'), `Expected Secure on cross-origin HTTPS cookie, got: ${sessionCookie}`);
    const body = (await verifyRes.json()) as { token?: string; user?: { role: string } };
    assert.ok(body.token);
    assert.equal(body.user?.role, 'user');
  });
});
