import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config, getLiveEmailDeliveryConfig, getPublicFirebaseWebConfig } from '../config.js';
import { db } from '../db.js';
import { hashPassword, requireAuth, signVerificationToken, validateStrongPassword, verifyPassword, verifyVerificationToken, } from '../security.js';
import { assessSignupRisk, canonicalizeEmail, evaluateAccountAbuseEscalation, } from '../services/abuseService.js';
import { createUserSession, getActiveSmsProviderStatus, getAuthCapabilities, issueOtpChallenge, issueSmsOtpChallenge, maskIdentifier, normalizeMobile, OTP_EXPIRY_SECONDS, OTP_RESEND_COOLDOWN_SECONDS, recordFirebasePhoneInit, recordSecurityAudit, revokeAllUserSessions, revokeUserSession, verifyOtpChallenge, verifySmsOtpChallenge, } from '../services/authService.js';
import { FirebaseTokenError, verifyFirebasePhoneIdToken, } from '../services/firebaseAdminService.js';
import { ensurePaperAccount } from '../services/paperTrading.js';
import { consolidateVerifiedOwnerCredential, matchesConfiguredOwnerEmail, matchesConfiguredOwnerPhone, resolveAndSyncUserRole, resolveOwnerRole, } from '../services/ownerIdentity.js';
import { getSubscriptionSnapshot } from '../services/subscriptions.js';
export const authRouter = Router();
const authStrictLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please wait before trying again.' },
});
const otpSendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 25,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many OTP requests. Please wait before requesting another verification code.' },
});
const registerCompleteLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Registration rate limit reached. Please try again later.' },
});
const emailOtpSchema = z.object({
    email: z.string().trim().email().max(120),
});
const emailRegisterSchema = z
    .object({
    name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(60),
    email: z.string().trim().email('Valid email address is required').max(120),
    phone: z.string().trim().min(10, 'Valid 10-digit Indian phone number is required').max(20).optional(),
    mobile: z.string().trim().min(10, 'Valid 10-digit Indian phone number is required').max(20).optional(),
    password: z.string().min(8).max(128),
    confirmPassword: z.string().min(8).max(128),
})
    .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
});
const emailVerifySchema = z.object({
    email: z.string().trim().email().max(120),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});
const emailActivateSchema = z.object({
    email: z.string().trim().email().max(120),
    otp: z.string().trim().regex(/^\d{4,8}$/, 'OTP must be a 4 to 8 digit numeric code'),
});
const completeEmailRegSchema = z.object({
    verificationToken: z.string().min(10),
    name: z.string().trim().min(2).max(60),
    password: z.string().min(8).max(128),
});
const mobileSendSchema = z.object({
    mobile: z.string().trim().min(6).max(20),
    countryCode: z.string().trim().max(6).optional(),
    purpose: z.enum(['REGISTER_MOBILE', 'LOGIN_MOBILE']).default('REGISTER_MOBILE'),
});
const mobileVerifySchema = z
    .object({
    mobile: z.string().trim().min(6).max(20).optional(),
    countryCode: z.string().trim().max(6).optional(),
    idToken: z.string().min(20).optional(),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code').optional(),
    name: z.string().trim().min(2).max(60).optional(),
    purpose: z.enum(['REGISTER_MOBILE', 'LOGIN_MOBILE']).default('LOGIN_MOBILE'),
})
    .refine((data) => Boolean(data.idToken || data.otp), {
    message: 'Verification OTP or Firebase verification ID token is required.',
});
const completeMobileRegSchema = z.object({
    verificationToken: z.string().min(10),
    name: z.string().trim().min(2).max(60),
    password: z.string().min(8).max(128).optional(),
});
const loginSchema = z.object({
    email: z.string().trim().email(),
    password: z.string().min(1),
    rememberMe: z.boolean().optional().default(true),
});
const forgotSendSchema = z.object({
    channel: z.enum(['email', 'mobile']),
    identifier: z.string().trim().min(4).max(120),
    countryCode: z.string().trim().max(6).optional(),
});
const forgotResetSchema = z.object({
    channel: z.enum(['email', 'mobile']),
    identifier: z.string().trim().min(4).max(120),
    countryCode: z.string().trim().max(6).optional(),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code').optional(),
    idToken: z.string().min(20).optional(),
    newPassword: z.string().min(8).max(128),
});
const linkMobileSendSchema = z.object({
    mobile: z.string().trim().min(6).max(20),
    countryCode: z.string().trim().max(6).optional(),
});
const linkMobileVerifySchema = z
    .object({
    mobile: z.string().trim().min(6).max(20).optional(),
    countryCode: z.string().trim().max(6).optional(),
    idToken: z.string().min(20).optional(),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code').optional(),
})
    .refine((data) => Boolean(data.idToken || data.otp), {
    message: 'Verification OTP or Firebase verification ID token is required.',
});
function parseAuthMethods(raw) {
    if (!raw)
        return [];
    try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    }
    catch {
        return [];
    }
}
function mergeAuthMethods(existingRaw, additions) {
    const merged = Array.from(new Set([...parseAuthMethods(existingRaw), ...additions]));
    return JSON.stringify(merged);
}
function isLoginEligibleUser(row) {
    if (!row.is_active)
        return false;
    return Boolean(row.email_verified || row.mobile_verified);
}
function buildSessionCookieOptions(req, res, rememberMe = true, ttlSeconds) {
    void res;
    const originHeader = req.get('origin');
    const hostHeader = req.get('host');
    let isCrossSite = false;
    if (originHeader && hostHeader) {
        try {
            isCrossSite = new URL(originHeader).host.toLowerCase() !== hostHeader.toLowerCase();
        }
        catch {
            isCrossSite = false;
        }
    }
    const isHttps = req.secure ||
        req.get('x-forwarded-proto') === 'https' ||
        config.security.enforceHttps ||
        process.env.NODE_ENV === 'production';
    const sameSite = isCrossSite && isHttps ? 'none' : 'lax';
    return {
        httpOnly: true,
        sameSite,
        secure: sameSite === 'none' ? true : isHttps,
        ...(rememberMe ? { maxAge: (ttlSeconds ?? 30 * 24 * 60 * 60) * 1000 } : {}),
        path: '/',
    };
}
function setSessionCookie(res, token, rememberMe = true, ttlSeconds) {
    const req = res.req;
    const opts = req
        ? buildSessionCookieOptions(req, res, rememberMe, ttlSeconds)
        : {
            httpOnly: true,
            sameSite: 'lax',
            secure: config.security.enforceHttps || process.env.NODE_ENV === 'production',
            ...(rememberMe ? { maxAge: (ttlSeconds ?? 30 * 24 * 60 * 60) * 1000 } : {}),
            path: '/',
        };
    res.cookie('tp_session', token, opts);
}
function clearSessionCookie(res) {
    const req = res.req;
    if (req) {
        const { maxAge: _omit, ...clearOpts } = buildSessionCookieOptions(req, res, false);
        res.clearCookie('tp_session', clearOpts);
    }
    else {
        res.clearCookie('tp_session', { path: '/' });
    }
}
function seedDefaultWatchlist(userId) {
    const now = new Date().toISOString();
    const defaults = [
        ['BTCUSDT', 'CRYPTO'],
        ['ETHUSDT', 'CRYPTO'],
        ['SOLUSDT', 'CRYPTO'],
        ['NIFTY50', 'INDIA_INDEX'],
        ['RELIANCE.NSE', 'NSE_STOCK'],
        ['TCS.NSE', 'NSE_STOCK'],
    ];
    const stmt = db.prepare('INSERT OR IGNORE INTO watchlists (id, user_id, symbol, market, added_at) VALUES (?, ?, ?, ?, ?)');
    for (const [symbol, market] of defaults) {
        stmt.run(crypto.randomUUID(), userId, symbol, market, now);
    }
}
export function getUserProfile(userId) {
    const user = db
        .prepare('SELECT id, email, mobile, name, role, email_verified, mobile_verified, authentication_methods, recovery_email, is_active, created_at, updated_at FROM users WHERE id = ?')
        .get(userId);
    if (!user)
        return null;
    const subscription = getSubscriptionSnapshot(userId);
    const completedRow = db
        .prepare("SELECT COUNT(*) as cnt FROM ai_analysis_credits_log WHERE user_id = ? AND status = 'COMPLETED'")
        .get(userId);
    const analysisUsed = Number(completedRow?.cnt ?? 0);
    const isAdmin = user.role === 'admin';
    const authMethods = parseAuthMethods(user.authentication_methods);
    return {
        id: user.id,
        email: user.email || user.mobile || '',
        mobile: user.mobile,
        phone: user.mobile,
        name: user.name,
        role: user.role,
        isActive: Boolean(user.is_active),
        emailVerified: Boolean(user.email_verified),
        mobileVerified: Boolean(user.mobile_verified),
        phoneVerified: Boolean(user.mobile_verified),
        authenticationMethods: authMethods,
        recoveryEmail: user.recovery_email,
        freeAnalysisLimit: isAdmin ? null : subscription.credits.freeTotal,
        analysisUsed,
        subscriptionPlan: subscription.planId,
        subscriptionStatus: subscription.status,
        subscriptionStartDate: subscription.currentPeriodStart,
        subscriptionExpiryDate: subscription.currentPeriodEnd,
        createdAt: user.created_at,
        updatedAt: user.updated_at || user.created_at,
        subscription,
    };
}
function getReqClientMeta(req) {
    return {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
    };
}
// Public authentication delivery capabilities (no secrets exposed)
authRouter.get('/capabilities', (_req, res) => {
    res.json({ ok: true, ...getAuthCapabilities() });
});
// ==========================================
// OPTION A: EMAIL & PASSWORD REGISTRATION + GMAIL SMTP / RESEND OTP
// ==========================================
function getOtpDeliveryErrorStatus(msg) {
    if (msg.includes('wait') || msg.includes('Maximum OTP') || msg.toLowerCase().includes('rate limit')) {
        return 429;
    }
    if (msg.includes('not configured') ||
        msg.includes('disabled on this server') ||
        msg.includes('disabled on the server') ||
        msg.includes('EMAIL_FROM') ||
        msg.includes('SMTP_') ||
        msg.includes('RESEND_API_KEY') ||
        msg.includes('FIREBASE_') ||
        msg.includes('TWILIO_') ||
        msg.includes('MSG91_') ||
        msg.includes('not verified') ||
        msg.includes('sandbox sender')) {
        return 503;
    }
    return 502;
}
authRouter.post('/email/register', otpSendLimiter, async (req, res) => {
    const parsed = emailRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const rawPhone = (parsed.data.phone ?? parsed.data.mobile ?? '').trim();
    let indianPhone = null;
    if (rawPhone) {
        indianPhone = normalizeMobile(rawPhone, '+91');
        if (!indianPhone || !/^\+91[6-9]\d{9}$/.test(indianPhone)) {
            res.status(400).json({
                error: 'Enter a valid 10-digit Indian mobile number starting with 6-9.',
            });
            return;
        }
    }
    const pwErr = validateStrongPassword(parsed.data.password);
    if (pwErr) {
        res.status(400).json({ error: pwErr });
        return;
    }
    if (indianPhone) {
        const existingPhone = db
            .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(indianPhone, indianPhone);
        if (existingPhone && !matchesConfiguredOwnerPhone(indianPhone, true)) {
            res.status(409).json({
                error: 'An account with this phone number already exists. Please sign in.',
                code: 'SIGNUP_IDENTITY_BLOCKED',
            });
            return;
        }
    }
    const risk = assessSignupRisk({
        channel: 'email',
        rawIdentifier: email,
        ipAddress: req.ip,
    });
    if (!risk.allowed) {
        res.status(risk.riskScore >= 85 ? 403 : 409).json({
            error: risk.blockReason || 'An account with this email already exists.',
            code: 'SIGNUP_IDENTITY_BLOCKED',
        });
        return;
    }
    const mobileRisk = indianPhone
        ? assessSignupRisk({
            channel: 'mobile',
            rawIdentifier: indianPhone,
            ipAddress: req.ip,
        })
        : {
            allowed: true,
            riskScore: 0,
            abuseStatus: 'CLEAR',
            reasons: [],
            holdFreeCredits: false,
            blockReason: undefined,
        };
    if (!mobileRisk.allowed && !matchesConfiguredOwnerEmail(email, true)) {
        res.status(mobileRisk.riskScore >= 85 ? 403 : 409).json({
            error: mobileRisk.blockReason || 'An account with this phone number already exists.',
            code: 'SIGNUP_IDENTITY_BLOCKED',
        });
        return;
    }
    const meta = getReqClientMeta(req);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    // Check cooldown & hourly cap on repeated registration attempts for same email
    const existingPending = db
        .prepare('SELECT last_sent_at, resend_count FROM pending_email_registrations WHERE email = ?')
        .get(email);
    if (existingPending?.last_sent_at) {
        const elapsedSec = (nowMs - new Date(existingPending.last_sent_at).getTime()) / 1000;
        if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
            res.status(429).json({
                error: `Please wait ${Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)}s before requesting another OTP.`,
            });
            return;
        }
        if (existingPending.resend_count >= 6 &&
            new Date(existingPending.last_sent_at).getTime() >= nowMs - 60 * 60 * 1000) {
            res.status(429).json({ error: 'Maximum OTP requests per hour reached. Please try again later.' });
            return;
        }
    }
    const passwordHash = hashPassword(parsed.data.password);
    const emailCfg = getLiveEmailDeliveryConfig();
    let issued;
    try {
        issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'REGISTER_EMAIL',
            ...meta,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to deliver verification email.';
        const status = getOtpDeliveryErrorStatus(msg);
        res.status(status).json({ error: msg });
        return;
    }
    const mergedReasons = Array.from(new Set([...risk.reasons, ...mobileRisk.reasons]));
    const combinedRiskScore = Math.max(risk.riskScore, mobileRisk.riskScore);
    const combinedAbuseStatus = risk.abuseStatus !== 'CLEAR' ? risk.abuseStatus : mobileRisk.abuseStatus;
    const combinedHoldCredits = risk.holdFreeCredits || mobileRisk.holdFreeCredits ? 1 : 0;
    // Never create or activate any account in `users` before OTP verification succeeds.
    const pendingExpiresAt = new Date(nowMs + 30 * 60 * 1000).toISOString();
    db.prepare(`INSERT INTO pending_email_registrations (
       email, canonical_email, mobile, canonical_mobile, name, password_hash, provider, msg91_req_id,
       attempts, resend_count, last_sent_at, otp_expires_at,
       abuse_status, risk_score, risk_reasons_json, hold_free_credits, expires_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       canonical_email = excluded.canonical_email,
       mobile = excluded.mobile,
       canonical_mobile = excluded.canonical_mobile,
       name = excluded.name,
       password_hash = excluded.password_hash,
       provider = excluded.provider,
       msg91_req_id = NULL,
       attempts = 0,
       resend_count = pending_email_registrations.resend_count + 1,
       last_sent_at = excluded.last_sent_at,
       otp_expires_at = excluded.otp_expires_at,
       abuse_status = excluded.abuse_status,
       risk_score = excluded.risk_score,
       risk_reasons_json = excluded.risk_reasons_json,
       hold_free_credits = excluded.hold_free_credits,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`).run(email, canonicalEmail, indianPhone, indianPhone, parsed.data.name, passwordHash, emailCfg.emailProvider, (existingPending?.resend_count ?? 0) + 1, nowIso, issued.expiresAt, combinedAbuseStatus, combinedRiskScore, JSON.stringify(mergedReasons), combinedHoldCredits, pendingExpiresAt, nowIso);
    res.status(201).json({
        ok: true,
        requiresVerification: true,
        email,
        ...(indianPhone ? { phone: indianPhone } : {}),
        expiresAt: issued.expiresAt,
        expiresInSeconds: issued.expiresInSeconds,
        cooldownSeconds: issued.cooldownSeconds,
        deliveryMode: issued.deliveryMode,
        message: 'Verification code sent successfully to your email.',
    });
});
authRouter.post('/email/activate', authStrictLimiter, async (req, res) => {
    const parsed = emailActivateSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email and OTP required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const meta = getReqClientMeta(req);
    const existingActive = db
        .prepare('SELECT id, email_verified, is_active FROM users WHERE email = ? OR canonical_email = ?')
        .get(email, canonicalEmail);
    if (existingActive && existingActive.email_verified && existingActive.is_active) {
        res.status(409).json({ error: 'Email is already verified. Please sign in.' });
        return;
    }
    const pending = db
        .prepare('SELECT * FROM pending_email_registrations WHERE email = ?')
        .get(email);
    if (!pending && !existingActive) {
        res.status(404).json({ error: 'No pending registration found for this email. Please start registration again.' });
        return;
    }
    if (pending && new Date(pending.expires_at).getTime() <= Date.now()) {
        db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
        res.status(410).json({ error: 'Pending registration expired. Please submit the registration form again.' });
        return;
    }
    try {
        verifyOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'REGISTER_EMAIL',
            otp: parsed.data.otp,
            userId: existingActive?.id ?? null,
            ...meta,
        });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'OTP verification failed.' });
        return;
    }
    const baseMethods = ['email_password'];
    const now = new Date().toISOString();
    let finalUserId = existingActive?.id ?? '';
    if (existingActive) {
        const authMethods = mergeAuthMethods(null, baseMethods);
        const nextRole = resolveOwnerRole({
            email,
            canonicalEmail,
            emailVerified: 1,
        });
        db.exec('BEGIN');
        try {
            db.prepare("UPDATE users SET email_verified = 1, is_active = 1, role = CASE WHEN ? = 'admin' THEN 'admin' ELSE role END, authentication_methods = ?, updated_at = ? WHERE id = ?").run(nextRole, authMethods, now, existingActive.id);
            ensurePaperAccount(existingActive.id);
            seedDefaultWatchlist(existingActive.id);
            db.exec('COMMIT');
        }
        catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
    }
    else if (pending) {
        const collision = db
            .prepare('SELECT id FROM users WHERE email = ? OR canonical_email = ?')
            .get(email, canonicalEmail);
        if (collision) {
            db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
            res.status(409).json({ error: 'An account with this email already exists.' });
            return;
        }
        // Check if an existing owner account exists (e.g. phone-first owner) -> consolidate into ONE admin account
        const consolidatedId = consolidateVerifiedOwnerCredential({
            verifiedEmail: email,
            verifiedCanonicalEmail: canonicalEmail,
            passwordHash: pending.password_hash,
            authMethods: baseMethods,
        });
        if (consolidatedId) {
            finalUserId = consolidatedId;
            ensurePaperAccount(finalUserId);
            seedDefaultWatchlist(finalUserId);
            db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
        }
        else {
            if (pending.mobile) {
                const mobileCollision = db
                    .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
                    .get(pending.mobile, pending.canonical_mobile || pending.mobile);
                if (mobileCollision) {
                    db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
                    res.status(409).json({ error: 'An account with this phone number already exists.' });
                    return;
                }
            }
            const role = resolveOwnerRole({
                email: pending.email,
                canonicalEmail: pending.canonical_email,
                emailVerified: 1,
            });
            const initialFreeCredits = pending.hold_free_credits ? 0 : 10;
            finalUserId = crypto.randomUUID();
            db.exec('BEGIN IMMEDIATE');
            try {
                db.prepare(`INSERT INTO users (
             id, email, canonical_email, mobile, canonical_mobile, name, password_hash, role,
             email_verified, mobile_verified, authentication_methods, is_active,
             abuse_status, risk_score, risk_reasons_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, 1, ?, ?, ?, ?, ?)`).run(finalUserId, pending.email, pending.canonical_email, pending.mobile ?? null, pending.canonical_mobile ?? null, pending.name, pending.password_hash, role, JSON.stringify(baseMethods), pending.abuse_status, pending.risk_score, pending.risk_reasons_json, now, now);
                db.prepare(`INSERT INTO subscriptions (
             user_id, plan_id, status, billing_cycle, is_simulated_billing,
             free_credits_total, free_credits_used, updated_at
           ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(finalUserId, initialFreeCredits, now);
                ensurePaperAccount(finalUserId);
                seedDefaultWatchlist(finalUserId);
                db.prepare('DELETE FROM pending_email_registrations WHERE email = ?').run(email);
                db.exec('COMMIT');
            }
            catch (err) {
                db.exec('ROLLBACK');
                throw err;
            }
        }
    }
    const effectiveRole = resolveAndSyncUserRole(finalUserId);
    const { token, ttlSeconds } = createUserSession({
        userId: finalUserId,
        emailOrMobile: email,
        role: effectiveRole,
        ...meta,
        rememberMe: true,
    });
    recordSecurityAudit({
        userId: finalUserId,
        eventType: 'REGISTER_EMAIL',
        identifierMasked: maskIdentifier('email', email),
        ...meta,
        success: true,
        detail: 'Email OTP verified and account created/activated',
    });
    setSessionCookie(res, token, true, ttlSeconds);
    res.json({ ok: true, user: getUserProfile(finalUserId), token });
});
authRouter.post('/email/resend-otp', otpSendLimiter, async (req, res) => {
    const parsed = emailOtpSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid email is required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const row = db
        .prepare('SELECT id, email_verified, is_active FROM users WHERE email = ? OR canonical_email = ?')
        .get(email, canonicalEmail);
    if (row && row.email_verified && row.is_active) {
        res.status(409).json({ error: 'This email is already verified. Please sign in.' });
        return;
    }
    const pending = db
        .prepare('SELECT email, resend_count, last_sent_at FROM pending_email_registrations WHERE email = ?')
        .get(email);
    if (!row && !pending) {
        res.status(404).json({ error: 'No pending registration found for this email.' });
        return;
    }
    const meta = getReqClientMeta(req);
    try {
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'REGISTER_EMAIL',
            userId: row?.id ?? null,
            ...meta,
        });
        if (pending) {
            const nowIso = new Date().toISOString();
            db.prepare(`UPDATE pending_email_registrations
         SET attempts = 0, resend_count = resend_count + 1,
             last_sent_at = ?, otp_expires_at = ?, updated_at = ?
         WHERE email = ?`).run(nowIso, issued.expiresAt, nowIso, email);
        }
        res.json({
            ok: true,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
            message: 'Verification code sent successfully to your email.',
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to resend OTP.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
});
authRouter.post('/email/send-otp', otpSendLimiter, async (req, res) => {
    const parsed = emailOtpSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email is required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const risk = assessSignupRisk({
        channel: 'email',
        rawIdentifier: email,
        ipAddress: req.ip,
    });
    if (!risk.allowed) {
        res.status(risk.riskScore >= 85 ? 403 : 409).json({
            error: risk.blockReason || 'Registration blocked for this email identity.',
            code: 'SIGNUP_IDENTITY_BLOCKED',
        });
        return;
    }
    try {
        const meta = getReqClientMeta(req);
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'REGISTER_EMAIL',
            ...meta,
        });
        res.json({
            ok: true,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
            message: 'Verification OTP sent to your email address.',
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send OTP.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
});
authRouter.post('/email/verify-otp', authStrictLimiter, (req, res) => {
    const parsed = emailVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP payload.' });
        return;
    }
    try {
        const meta = getReqClientMeta(req);
        const result = verifyOtpChallenge({
            channel: 'email',
            identifier: parsed.data.email.toLowerCase(),
            purpose: 'REGISTER_EMAIL',
            otp: parsed.data.otp,
            ...meta,
        });
        res.json({ ok: true, verificationToken: result.verificationToken });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'OTP verification failed.' });
    }
});
authRouter.post('/email/complete-register', registerCompleteLimiter, (req, res) => {
    const parsed = completeEmailRegSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
        return;
    }
    const vToken = verifyVerificationToken(parsed.data.verificationToken);
    if (!vToken || vToken.purpose !== 'REGISTER_EMAIL' || vToken.channel !== 'email') {
        res.status(401).json({ error: 'Invalid or expired email verification token.' });
        return;
    }
    const pwErr = validateStrongPassword(parsed.data.password);
    if (pwErr) {
        res.status(400).json({ error: pwErr });
        return;
    }
    const email = vToken.identifier.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const risk = assessSignupRisk({
        channel: 'email',
        rawIdentifier: email,
        ipAddress: req.ip,
    });
    if (!risk.allowed) {
        res.status(risk.riskScore >= 85 ? 403 : 409).json({
            error: risk.blockReason || 'Registration blocked for this email identity.',
        });
        return;
    }
    const meta = getReqClientMeta(req);
    const passwordHash = hashPassword(parsed.data.password);
    const authMethods = ['email_password'];
    const consolidatedOwnerId = consolidateVerifiedOwnerCredential({
        verifiedEmail: email,
        verifiedCanonicalEmail: canonicalEmail,
        passwordHash,
        authMethods,
    });
    if (consolidatedOwnerId) {
        ensurePaperAccount(consolidatedOwnerId);
        seedDefaultWatchlist(consolidatedOwnerId);
        const effectiveRole = resolveAndSyncUserRole(consolidatedOwnerId);
        const { token } = createUserSession({
            userId: consolidatedOwnerId,
            emailOrMobile: email,
            role: effectiveRole,
            ...meta,
        });
        recordSecurityAudit({
            userId: consolidatedOwnerId,
            eventType: 'REGISTER_EMAIL_CONSOLIDATED_ADMIN',
            identifierMasked: maskIdentifier('email', email),
            ...meta,
            success: true,
            detail: 'Verified owner email linked to existing owner admin account without duplicate creation',
        });
        setSessionCookie(res, token);
        res.status(201).json({ user: getUserProfile(consolidatedOwnerId), token });
        return;
    }
    const role = resolveOwnerRole({
        email,
        canonicalEmail,
        emailVerified: 1,
    });
    const initialFreeCredits = risk.holdFreeCredits ? 0 : 10;
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO users (
         id, email, canonical_email, name, password_hash, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, 1, ?, ?, ?, ?, ?)`).run(userId, email, canonicalEmail, parsed.data.name, passwordHash, role, JSON.stringify(authMethods), risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
        db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(userId, initialFreeCredits, now);
        ensurePaperAccount(userId);
        seedDefaultWatchlist(userId);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    const { token } = createUserSession({
        userId,
        emailOrMobile: email,
        role,
        ...meta,
    });
    recordSecurityAudit({
        userId,
        eventType: 'REGISTER_EMAIL',
        identifierMasked: maskIdentifier('email', email),
        ...meta,
        success: true,
        detail: 'Account registered and activated via verified email OTP',
    });
    setSessionCookie(res, token);
    res.status(201).json({ user: getUserProfile(userId), token });
});
// ==========================================
// OPTION B: REAL SMS PHONE OTP REGISTRATION & LOGIN (Firebase / Twilio / MSG91)
// ==========================================
async function handleFirebaseMobileInit(req, res) {
    const smsStatus = getActiveSmsProviderStatus();
    if (!smsStatus.configured || smsStatus.provider === 'none') {
        res.status(503).json({
            error: smsStatus.reason ||
                'SMS Phone authentication is not configured on the server. Configure Firebase Phone Auth, Twilio, or MSG91.',
            code: 'FIREBASE_NOT_CONFIGURED',
        });
        return;
    }
    const parsed = mobileSendSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid mobile number required (e.g. +919876543210).' });
        return;
    }
    const mobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
    if (!mobile) {
        res.status(400).json({ error: 'Invalid mobile format for selected country code.' });
        return;
    }
    const existing = db
        .prepare('SELECT id, is_active, locked_until FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(mobile, mobile);
    if (parsed.data.purpose === 'REGISTER_MOBILE') {
        const risk = assessSignupRisk({
            channel: 'mobile',
            rawIdentifier: mobile,
            ipAddress: req.ip,
        });
        if (!risk.allowed || existing) {
            res.status(409).json({
                error: risk.blockReason || 'This mobile number is already registered. Please sign in with OTP.',
            });
            return;
        }
    }
    else if (existing) {
        if (!existing.is_active) {
            res.status(403).json({ error: 'Account is inactive. Please contact support.' });
            return;
        }
        if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
            res.status(423).json({ error: 'Account temporarily locked due to failed attempts.' });
            return;
        }
    }
    else {
        const risk = assessSignupRisk({
            channel: 'mobile',
            rawIdentifier: mobile,
            ipAddress: req.ip,
        });
        if (!risk.allowed) {
            res.status(409).json({
                error: risk.blockReason || 'Mobile verification request temporarily blocked.',
            });
            return;
        }
    }
    try {
        const meta = getReqClientMeta(req);
        if (smsStatus.provider === 'firebase') {
            const init = recordFirebasePhoneInit({
                mobile,
                purpose: parsed.data.purpose,
                userId: existing?.id ?? null,
                ...meta,
            });
            res.json({
                ok: true,
                provider: 'firebase',
                mobile,
                expiresAt: init.expiresAt,
                expiresInSeconds: init.expiresInSeconds,
                cooldownSeconds: init.cooldownSeconds,
                deliveryMode: 'FIREBASE_PHONE',
                firebaseWebConfig: getPublicFirebaseWebConfig(),
                message: 'Mobile validated. Sending SMS OTP via Firebase Phone Authentication.',
            });
            return;
        }
        const issued = await issueSmsOtpChallenge({
            mobile,
            purpose: parsed.data.purpose,
            userId: existing?.id ?? null,
            ...meta,
        });
        res.json({
            ok: true,
            provider: issued.provider,
            mobile,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
            message: `SMS OTP sent to ${mobile}. Enter the 6-digit verification code.`,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to initiate SMS OTP.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
}
authRouter.post('/mobile/send-otp', otpSendLimiter, handleFirebaseMobileInit);
authRouter.post('/mobile/resend-otp', otpSendLimiter, handleFirebaseMobileInit);
async function handleFirebaseMobileVerify(req, res) {
    const parsed = mobileVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({
            error: parsed.error.issues[0]?.message || 'Valid OTP or verification token is required.',
        });
        return;
    }
    let requestedMobile = null;
    if (parsed.data.mobile) {
        requestedMobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
        if (!requestedMobile) {
            res.status(400).json({ error: 'Invalid mobile format.' });
            return;
        }
    }
    const meta = getReqClientMeta(req);
    const smsStatus = getActiveSmsProviderStatus();
    let verifiedPhone;
    let authMethodTag = 'mobile_otp';
    let detailTag = 'SMS OTP';
    if (parsed.data.idToken) {
        try {
            const verified = await verifyFirebasePhoneIdToken({
                idToken: parsed.data.idToken,
                expectedMobile: requestedMobile,
            });
            verifiedPhone = normalizeMobile(verified.phoneNumber) || verified.phoneNumber;
            authMethodTag = 'firebase_phone';
            detailTag = `Firebase Phone OTP (uid=${verified.uid.slice(0, 8)})`;
        }
        catch (err) {
            if (err instanceof FirebaseTokenError) {
                recordSecurityAudit({
                    eventType: 'FIREBASE_PHONE_VERIFY_FAILED',
                    identifierMasked: requestedMobile ? maskIdentifier('mobile', requestedMobile) : 'unknown',
                    ...meta,
                    success: false,
                    detail: `${err.code}: ${err.message}`,
                });
                res.status(err.statusCode).json({ error: err.message, code: err.code });
                return;
            }
            res.status(401).json({ error: 'Firebase phone verification failed.' });
            return;
        }
    }
    else {
        if (smsStatus.provider === 'firebase' || smsStatus.provider === 'none') {
            res.status(400).json({
                error: 'Firebase verification ID token is required. Manual OTP bypass is not allowed.',
                code: 'FIREBASE_TOKEN_REQUIRED',
            });
            return;
        }
        if (!requestedMobile) {
            res.status(400).json({ error: 'Mobile number is required to verify SMS OTP.' });
            return;
        }
        try {
            const verified = verifySmsOtpChallenge({
                mobile: requestedMobile,
                purpose: parsed.data.purpose,
                otp: parsed.data.otp,
                ...meta,
            });
            verifiedPhone = verified.mobile;
            detailTag = `${smsStatus.provider.toUpperCase()} SMS OTP`;
        }
        catch (err) {
            res.status(400).json({
                error: err instanceof Error ? err.message : 'SMS OTP verification failed.',
            });
            return;
        }
    }
    const existing = db
        .prepare('SELECT id, role, is_active, mobile_verified, locked_until, authentication_methods FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(verifiedPhone, verifiedPhone);
    if (parsed.data.purpose === 'REGISTER_MOBILE') {
        if (existing) {
            res.status(409).json({
                error: 'This mobile number is already registered. Please sign in with Mobile OTP.',
            });
            return;
        }
        const verificationToken = signVerificationToken({
            purpose: 'REGISTER_MOBILE',
            channel: 'mobile',
            identifier: verifiedPhone,
            isDemo: false,
        });
        recordSecurityAudit({
            eventType: 'FIREBASE_PHONE_VERIFIED_REGISTER',
            identifierMasked: maskIdentifier('mobile', verifiedPhone),
            ...meta,
            success: true,
            detail: `${detailTag} verified for registration`,
        });
        res.json({ ok: true, verificationToken, mobile: verifiedPhone });
        return;
    }
    // LOGIN_MOBILE
    if (existing) {
        if (!existing.is_active) {
            res.status(403).json({ error: 'Account is inactive. Please contact support.' });
            return;
        }
        if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
            res.status(423).json({ error: 'Account temporarily locked due to failed attempts.' });
            return;
        }
        const mergedMobileMethods = mergeAuthMethods(existing.authentication_methods, [
            authMethodTag,
            'mobile_otp',
        ]);
        const nextMobileRole = resolveOwnerRole({
            mobile: verifiedPhone,
            canonicalMobile: verifiedPhone,
            mobileVerified: 1,
            existingRole: existing.role,
        });
        db.prepare("UPDATE users SET failed_login_attempts = 0, locked_until = NULL, mobile_verified = 1, role = CASE WHEN ? = 'admin' THEN 'admin' ELSE role END, authentication_methods = ?, updated_at = ? WHERE id = ?").run(nextMobileRole, mergedMobileMethods, new Date().toISOString(), existing.id);
        ensurePaperAccount(existing.id);
        const effectiveRole = resolveAndSyncUserRole(existing.id);
        const { token } = createUserSession({
            userId: existing.id,
            emailOrMobile: verifiedPhone,
            role: effectiveRole,
            ...meta,
        });
        recordSecurityAudit({
            userId: existing.id,
            eventType: authMethodTag === 'firebase_phone' ? 'LOGIN_MOBILE_FIREBASE' : 'LOGIN_MOBILE_SMS',
            identifierMasked: maskIdentifier('mobile', verifiedPhone),
            ...meta,
            success: true,
            detail: `${detailTag} login succeeded`,
        });
        setSessionCookie(res, token);
        res.json({
            ok: true,
            user: getUserProfile(existing.id),
            token,
            isNewAccount: false,
        });
        return;
    }
    // New mobile number via LOGIN_MOBILE
    const risk = assessSignupRisk({
        channel: 'mobile',
        rawIdentifier: verifiedPhone,
        ipAddress: req.ip,
    });
    if (!risk.allowed) {
        res.status(409).json({ error: risk.blockReason || 'Mobile number already registered.' });
        return;
    }
    if (matchesConfiguredOwnerPhone(verifiedPhone, true)) {
        const consolidatedOwnerId = consolidateVerifiedOwnerCredential({
            verifiedMobile: verifiedPhone,
            authMethods: [authMethodTag, 'mobile_otp'],
        });
        if (consolidatedOwnerId) {
            ensurePaperAccount(consolidatedOwnerId);
            seedDefaultWatchlist(consolidatedOwnerId);
            const effectiveRole = resolveAndSyncUserRole(consolidatedOwnerId);
            const { token } = createUserSession({
                userId: consolidatedOwnerId,
                emailOrMobile: verifiedPhone,
                role: effectiveRole,
                ...meta,
            });
            recordSecurityAudit({
                userId: consolidatedOwnerId,
                eventType: 'LOGIN_MOBILE_CONSOLIDATED_ADMIN',
                identifierMasked: maskIdentifier('mobile', verifiedPhone),
                ...meta,
                success: true,
                detail: 'Owner verified mobile consolidated into existing owner admin account',
            });
            setSessionCookie(res, token);
            res.json({
                ok: true,
                user: getUserProfile(consolidatedOwnerId),
                token,
                isNewAccount: false,
            });
            return;
        }
    }
    const newUserId = crypto.randomUUID();
    const now = new Date().toISOString();
    const initialFreeCredits = risk.holdFreeCredits ? 0 : 10;
    const mobileLoginRole = resolveOwnerRole({
        mobile: verifiedPhone,
        canonicalMobile: verifiedPhone,
        mobileVerified: 1,
    });
    db.exec('BEGIN IMMEDIATE');
    try {
        const dup = db
            .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(verifiedPhone, verifiedPhone);
        if (dup) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'Mobile number already registered. Please try signing in again.' });
            return;
        }
        db.prepare(`INSERT INTO users (
         id, mobile, canonical_mobile, name, password_hash, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, 0, 1, ?, 1, ?, ?, ?, ?, ?)`).run(newUserId, verifiedPhone, verifiedPhone, parsed.data.name || `Trader ${verifiedPhone.slice(-4)}`, mobileLoginRole, JSON.stringify([authMethodTag, 'mobile_otp']), risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
        db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(newUserId, initialFreeCredits, now);
        ensurePaperAccount(newUserId);
        seedDefaultWatchlist(newUserId);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    const { token } = createUserSession({
        userId: newUserId,
        emailOrMobile: verifiedPhone,
        role: mobileLoginRole,
        ...meta,
    });
    recordSecurityAudit({
        userId: newUserId,
        eventType: authMethodTag === 'firebase_phone' ? 'REGISTER_MOBILE_FIREBASE' : 'REGISTER_MOBILE_SMS',
        identifierMasked: maskIdentifier('mobile', verifiedPhone),
        ...meta,
        success: true,
        detail: `New ${mobileLoginRole.toUpperCase()} account created via ${detailTag}`,
    });
    setSessionCookie(res, token);
    res.status(201).json({
        ok: true,
        user: getUserProfile(newUserId),
        token,
        isNewAccount: true,
    });
}
authRouter.post('/mobile/verify-otp', authStrictLimiter, handleFirebaseMobileVerify);
authRouter.post('/mobile/firebase-verify', authStrictLimiter, handleFirebaseMobileVerify);
authRouter.post('/mobile/complete-register', registerCompleteLimiter, (req, res) => {
    const parsed = completeMobileRegSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid mobile registration.' });
        return;
    }
    const vToken = verifyVerificationToken(parsed.data.verificationToken);
    if (!vToken || vToken.purpose !== 'REGISTER_MOBILE' || vToken.channel !== 'mobile' || vToken.isDemo) {
        res.status(401).json({ error: 'Invalid or expired mobile verification token.' });
        return;
    }
    let passwordHash = null;
    if (parsed.data.password) {
        const pwErr = validateStrongPassword(parsed.data.password);
        if (pwErr) {
            res.status(400).json({ error: pwErr });
            return;
        }
        passwordHash = hashPassword(parsed.data.password);
    }
    const mobile = normalizeMobile(vToken.identifier) || vToken.identifier;
    const risk = assessSignupRisk({
        channel: 'mobile',
        rawIdentifier: mobile,
        ipAddress: req.ip,
    });
    if (!risk.allowed) {
        res.status(409).json({ error: risk.blockReason || 'Mobile number already registered.' });
        return;
    }
    const meta = getReqClientMeta(req);
    if (matchesConfiguredOwnerPhone(mobile, true)) {
        const consolidatedOwnerId = consolidateVerifiedOwnerCredential({
            verifiedMobile: mobile,
            passwordHash,
            authMethods: passwordHash
                ? ['firebase_phone', 'mobile_otp', 'password']
                : ['firebase_phone', 'mobile_otp'],
        });
        if (consolidatedOwnerId) {
            ensurePaperAccount(consolidatedOwnerId);
            seedDefaultWatchlist(consolidatedOwnerId);
            const effectiveRole = resolveAndSyncUserRole(consolidatedOwnerId);
            const { token } = createUserSession({
                userId: consolidatedOwnerId,
                emailOrMobile: mobile,
                role: effectiveRole,
                ...meta,
            });
            recordSecurityAudit({
                userId: consolidatedOwnerId,
                eventType: 'REGISTER_MOBILE_CONSOLIDATED_ADMIN',
                identifierMasked: maskIdentifier('mobile', mobile),
                ...meta,
                success: true,
                detail: 'Owner Firebase-verified mobile linked to existing owner admin account without duplicate creation',
            });
            setSessionCookie(res, token);
            res.status(201).json({ user: getUserProfile(consolidatedOwnerId), token });
            return;
        }
    }
    const mobileRole = resolveOwnerRole({
        mobile,
        canonicalMobile: mobile,
        mobileVerified: 1,
    });
    const initialFreeCredits = risk.holdFreeCredits ? 0 : 10;
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
        const dup = db
            .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(mobile, mobile);
        if (dup) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'This mobile number is already registered. Please sign in with OTP.' });
            return;
        }
        db.prepare(`INSERT INTO users (
         id, mobile, canonical_mobile, name, password_hash, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, 1, ?, ?, ?, ?, ?)`).run(userId, mobile, mobile, parsed.data.name, passwordHash, mobileRole, JSON.stringify(passwordHash
            ? ['firebase_phone', 'mobile_otp', 'password']
            : ['firebase_phone', 'mobile_otp']), risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
        db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(userId, initialFreeCredits, now);
        ensurePaperAccount(userId);
        seedDefaultWatchlist(userId);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    const { token } = createUserSession({
        userId,
        emailOrMobile: mobile,
        role: mobileRole,
        ...meta,
    });
    recordSecurityAudit({
        userId,
        eventType: 'REGISTER_MOBILE',
        identifierMasked: maskIdentifier('mobile', mobile),
        ...meta,
        success: true,
        detail: passwordHash
            ? 'Account activated via Firebase mobile OTP with password'
            : 'Account activated via Firebase mobile OTP (passwordless)',
    });
    setSessionCookie(res, token);
    res.status(201).json({ user: getUserProfile(userId), token });
});
// ==========================================
// LOGIN (VERIFIED EMAIL + PASSWORD) + LOCKOUT
// ==========================================
authRouter.post('/login', authStrictLimiter, (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid email and password are required.' });
        return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const masked = maskIdentifier('email', email);
    const meta = getReqClientMeta(req);
    const row = db
        .prepare(`SELECT id, email, role, password_hash, email_verified, mobile_verified, authentication_methods, is_active, abuse_status, failed_login_attempts, locked_until
       FROM users
       WHERE LOWER(email) = LOWER(?) OR LOWER(canonical_email) = LOWER(?)
       ORDER BY CASE WHEN LOWER(email) = LOWER(?) THEN 0 ELSE 1 END
       LIMIT 1`)
        .get(email, canonicalEmail, email);
    if (!row) {
        recordSecurityAudit({
            userId: null,
            eventType: 'LOGIN_FAILED',
            identifierMasked: masked,
            ...meta,
            success: false,
            detail: 'Unknown email login attempt',
        });
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
    }
    if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
        const minsLeft = Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 60000);
        recordSecurityAudit({
            userId: row.id,
            eventType: 'LOGIN_BLOCKED_LOCKED',
            identifierMasked: masked,
            ...meta,
            success: false,
            detail: `Blocked login while account locked (${minsLeft}m remaining)`,
        });
        res.status(423).json({
            error: `Account temporarily locked after repeated failed attempts. Try again in ${minsLeft} minute(s) or reset your password via OTP.`,
        });
        return;
    }
    if (!row.is_active && isLoginEligibleUser({ ...row, is_active: 1 })) {
        res.status(403).json({
            error: 'This account has been suspended due to security policy violations. Contact support.',
            code: 'ACCOUNT_SUSPENDED',
        });
        return;
    }
    if (row.abuse_status === 'SUSPENDED') {
        res.status(403).json({
            error: 'This account has been suspended due to security policy violations. Contact support.',
            code: 'ACCOUNT_SUSPENDED',
        });
        return;
    }
    if (!verifyPassword(parsed.data.password, row.password_hash)) {
        const nextFails = (row.failed_login_attempts || 0) + 1;
        const lockUntil = nextFails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(nextFails, lockUntil, row.id);
        recordSecurityAudit({
            userId: row.id,
            eventType: lockUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
            identifierMasked: masked,
            ...meta,
            success: false,
            detail: lockUntil
                ? 'Account locked for 15 minutes after 5 failed password attempts'
                : `Failed password attempt (${nextFails}/5)`,
        });
        if (lockUntil) {
            evaluateAccountAbuseEscalation({
                userId: row.id,
                eventType: 'LOGIN_BRUTE_FORCE',
                identifierMasked: masked,
                detail: 'Repeated failed password login attempts triggered temporary account lock',
            });
        }
        res.status(lockUntil ? 423 : 401).json({
            error: lockUntil
                ? 'Too many failed login attempts. Account locked for 15 minutes.'
                : 'Invalid email or password.',
        });
        return;
    }
    if (!isLoginEligibleUser(row)) {
        res.status(403).json({
            error: 'Your account is not verified yet. Please complete OTP verification before signing in.',
            code: 'EMAIL_NOT_VERIFIED',
            email: row.email,
        });
        return;
    }
    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(row.id);
    ensurePaperAccount(row.id);
    const effectiveRole = resolveAndSyncUserRole(row.id);
    const rememberMe = parsed.data.rememberMe !== false;
    const { token, ttlSeconds } = createUserSession({
        userId: row.id,
        emailOrMobile: row.email,
        role: effectiveRole,
        ...meta,
        rememberMe,
    });
    recordSecurityAudit({
        userId: row.id,
        eventType: 'LOGIN_SUCCESS',
        identifierMasked: masked,
        ...meta,
        success: true,
        detail: `Signed in with verified email and password (rememberMe=${rememberMe})`,
    });
    setSessionCookie(res, token, rememberMe, ttlSeconds);
    res.json({ user: getUserProfile(row.id), token });
});
// ==========================================
// FORGOT PASSWORD & ACCOUNT RECOVERY WITH OTP
// ==========================================
authRouter.post('/forgot-password/send-otp', authStrictLimiter, async (req, res) => {
    const parsed = forgotSendSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid channel and email/mobile required.' });
        return;
    }
    const meta = getReqClientMeta(req);
    let identifier = parsed.data.identifier.trim().toLowerCase();
    let user;
    if (parsed.data.channel === 'email') {
        const canonicalEmail = canonicalizeEmail(identifier);
        const candidate = db
            .prepare('SELECT id, email_verified, recovery_email, is_active FROM users WHERE email = ? OR canonical_email = ? OR recovery_email = ?')
            .get(identifier, canonicalEmail, identifier);
        if (candidate &&
            candidate.is_active &&
            (candidate.email_verified || candidate.recovery_email === identifier)) {
            user = { id: candidate.id };
        }
    }
    else {
        if (!getAuthCapabilities().smsOtpEnabled) {
            res.status(503).json({
                error: 'Firebase Phone OTP is not configured on this server. Please reset your password via Email OTP.',
                code: 'FIREBASE_NOT_CONFIGURED',
            });
            return;
        }
        const norm = normalizeMobile(identifier, parsed.data.countryCode || '+91');
        if (!norm) {
            res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
            return;
        }
        identifier = norm;
        const candidate = db
            .prepare('SELECT id, mobile_verified, is_active FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(identifier, identifier);
        if (candidate && candidate.is_active && candidate.mobile_verified) {
            user = { id: candidate.id };
        }
    }
    if (!user) {
        // Anti-enumeration: never disclose whether an unlinked email/mobile is registered
        res.json({
            ok: true,
            expiresAt: new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000).toISOString(),
            expiresInSeconds: OTP_EXPIRY_SECONDS,
            cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
            deliveryMode: 'ENUMERATION_PROTECTED',
            message: 'If a verified account matches that identifier, a reset OTP has been sent.',
        });
        return;
    }
    try {
        if (parsed.data.channel === 'mobile') {
            const smsStatus = getActiveSmsProviderStatus();
            if (smsStatus.provider === 'firebase') {
                const init = recordFirebasePhoneInit({
                    mobile: identifier,
                    purpose: 'RESET_PASSWORD',
                    userId: user.id,
                    ...meta,
                });
                res.json({
                    ok: true,
                    provider: 'firebase',
                    expiresAt: init.expiresAt,
                    expiresInSeconds: init.expiresInSeconds,
                    cooldownSeconds: init.cooldownSeconds,
                    deliveryMode: 'FIREBASE_PHONE',
                    firebaseWebConfig: getPublicFirebaseWebConfig(),
                });
                return;
            }
            const issued = await issueSmsOtpChallenge({
                mobile: identifier,
                purpose: 'RESET_PASSWORD',
                userId: user.id,
                ...meta,
            });
            res.json({
                ok: true,
                provider: issued.provider,
                expiresAt: issued.expiresAt,
                expiresInSeconds: issued.expiresInSeconds,
                cooldownSeconds: issued.cooldownSeconds,
                deliveryMode: issued.deliveryMode,
            });
            return;
        }
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier,
            purpose: 'RESET_PASSWORD',
            userId: user.id,
            ...meta,
        });
        res.json({
            ok: true,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send reset OTP.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
});
authRouter.post('/forgot-password/reset', authStrictLimiter, async (req, res) => {
    const parsed = forgotResetSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request.' });
        return;
    }
    const pwErr = validateStrongPassword(parsed.data.newPassword);
    if (pwErr) {
        res.status(400).json({ error: pwErr });
        return;
    }
    let identifier = parsed.data.identifier.trim().toLowerCase();
    if (parsed.data.channel === 'mobile') {
        const smsStatus = getActiveSmsProviderStatus();
        if (!smsStatus.configured || smsStatus.provider === 'none') {
            res.status(503).json({
                error: smsStatus.reason || 'SMS Phone OTP is not configured on this server. Please reset your password via Email OTP.',
                code: 'FIREBASE_NOT_CONFIGURED',
            });
            return;
        }
        if (smsStatus.provider === 'firebase' && !parsed.data.idToken) {
            res.status(400).json({ error: 'Firebase verification ID token is required for phone reset.' });
            return;
        }
        if (smsStatus.provider !== 'firebase' && !parsed.data.idToken && !parsed.data.otp) {
            res.status(400).json({ error: '6-digit SMS OTP is required for phone reset.' });
            return;
        }
        const norm = normalizeMobile(identifier, parsed.data.countryCode || '+91');
        if (!norm) {
            res.status(400).json({ error: 'Invalid mobile format.' });
            return;
        }
        identifier = norm;
    }
    else if (!parsed.data.otp) {
        res.status(400).json({ error: '6-digit email OTP is required.' });
        return;
    }
    let user;
    if (parsed.data.channel === 'email') {
        const canonicalEmail = canonicalizeEmail(identifier);
        const candidate = db
            .prepare('SELECT id, email_verified, recovery_email, is_active, authentication_methods FROM users WHERE email = ? OR canonical_email = ? OR recovery_email = ?')
            .get(identifier, canonicalEmail, identifier);
        if (candidate &&
            candidate.is_active &&
            (candidate.email_verified || candidate.recovery_email === identifier)) {
            user = { id: candidate.id, authentication_methods: candidate.authentication_methods };
        }
    }
    else {
        const candidate = db
            .prepare('SELECT id, mobile_verified, is_active, authentication_methods FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(identifier, identifier);
        if (candidate && candidate.is_active && candidate.mobile_verified) {
            user = { id: candidate.id, authentication_methods: candidate.authentication_methods };
        }
    }
    if (!user) {
        res.status(400).json({ error: 'Invalid verification or recovery identifier.' });
        return;
    }
    const meta = getReqClientMeta(req);
    try {
        if (parsed.data.channel === 'mobile') {
            if (parsed.data.idToken) {
                await verifyFirebasePhoneIdToken({
                    idToken: parsed.data.idToken,
                    expectedMobile: identifier,
                });
            }
            else {
                verifySmsOtpChallenge({
                    mobile: identifier,
                    purpose: 'RESET_PASSWORD',
                    otp: parsed.data.otp,
                    userId: user.id,
                    ...meta,
                });
            }
        }
        else {
            verifyOtpChallenge({
                channel: 'email',
                identifier,
                purpose: 'RESET_PASSWORD',
                otp: parsed.data.otp,
                userId: user.id,
                ...meta,
            });
        }
    }
    catch (err) {
        const status = err instanceof FirebaseTokenError ? err.statusCode : 400;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
        return;
    }
    const newHash = hashPassword(parsed.data.newPassword);
    const updatedMethods = mergeAuthMethods(user.authentication_methods, ['email_password']);
    db.prepare('UPDATE users SET password_hash = ?, authentication_methods = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(newHash, updatedMethods, new Date().toISOString(), user.id);
    // Revoke all existing sessions upon password reset
    revokeAllUserSessions(user.id);
    clearSessionCookie(res);
    recordSecurityAudit({
        userId: user.id,
        eventType: 'PASSWORD_RESET',
        identifierMasked: maskIdentifier(parsed.data.channel, identifier),
        ...meta,
        success: true,
        detail: 'Password reset via OTP and all existing sessions revoked',
    });
    res.json({ ok: true, message: 'Password updated and all prior sessions revoked. Please sign in.' });
});
// Authenticated Primary Email Linking (verifies ownership, never auto-merges two accounts)
authRouter.post('/link/email/send-otp', requireAuth, otpSendLimiter, async (req, res) => {
    const parsed = emailOtpSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid email address is required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const collision = db
        .prepare('SELECT id FROM users WHERE (email = ? OR canonical_email = ?) AND id != ?')
        .get(email, canonicalEmail, req.user.userId);
    if (collision) {
        res.status(409).json({
            error: 'This email address is already linked to another verified TradePilot account.',
        });
        return;
    }
    const risk = assessSignupRisk({ channel: 'email', rawIdentifier: email, ipAddress: req.ip });
    if (!risk.allowed && !risk.reasons.includes('Duplicate canonical mailbox')) {
        res.status(403).json({ error: risk.blockReason || 'Email cannot be linked.' });
        return;
    }
    try {
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'LINK_EMAIL',
            userId: req.user.userId,
            ...getReqClientMeta(req),
        });
        res.json({
            ok: true,
            email,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
        });
    }
    catch (err) {
        res.status(429).json({ error: err instanceof Error ? err.message : 'Unable to send email OTP.' });
    }
});
authRouter.post('/link/email/verify', requireAuth, authStrictLimiter, (req, res) => {
    const parsed = emailVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid email and 6-digit OTP required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const meta = getReqClientMeta(req);
    const collision = db
        .prepare('SELECT id FROM users WHERE (email = ? OR canonical_email = ?) AND id != ?')
        .get(email, canonicalEmail, req.user.userId);
    if (collision) {
        res.status(409).json({
            error: 'This email belongs to a separate account. Separate accounts are never automatically merged.',
        });
        return;
    }
    try {
        verifyOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'LINK_EMAIL',
            otp: parsed.data.otp,
            userId: req.user.userId,
            ...meta,
        });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Email verification failed.' });
        return;
    }
    const current = db
        .prepare('SELECT authentication_methods FROM users WHERE id = ?')
        .get(req.user.userId);
    const methods = mergeAuthMethods(current?.authentication_methods, ['email_otp']);
    db.prepare('UPDATE users SET email = ?, canonical_email = ?, email_verified = 1, authentication_methods = ?, updated_at = ? WHERE id = ?').run(email, canonicalEmail, methods, new Date().toISOString(), req.user.userId);
    resolveAndSyncUserRole(req.user.userId);
    recordSecurityAudit({
        userId: req.user.userId,
        eventType: 'EMAIL_LINKED',
        identifierMasked: maskIdentifier('email', email),
        ...meta,
        success: true,
        detail: 'Verified and linked primary email to existing account',
    });
    res.json({ ok: true, user: getUserProfile(req.user.userId) });
});
// Authenticated Mobile Number Linking via Firebase Phone OTP (never auto-merges two accounts)
authRouter.post('/link/mobile/send-otp', requireAuth, otpSendLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'Firebase Phone OTP is not configured on this server.',
            code: 'FIREBASE_NOT_CONFIGURED',
        });
        return;
    }
    const parsed = linkMobileSendSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid mobile number is required.' });
        return;
    }
    const mobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
    if (!mobile) {
        res.status(400).json({ error: 'Invalid mobile format for selected country code.' });
        return;
    }
    const collision = db
        .prepare('SELECT id FROM users WHERE (mobile = ? OR canonical_mobile = ?) AND id != ?')
        .get(mobile, mobile, req.user.userId);
    if (collision) {
        res.status(409).json({
            error: 'This mobile number is already linked to another verified TradePilot account.',
        });
        return;
    }
    try {
        const smsStatus = getActiveSmsProviderStatus();
        if (smsStatus.provider === 'firebase') {
            const init = recordFirebasePhoneInit({
                mobile,
                purpose: 'LINK_MOBILE',
                userId: req.user.userId,
                ...getReqClientMeta(req),
            });
            res.json({
                ok: true,
                provider: 'firebase',
                mobile,
                expiresAt: init.expiresAt,
                expiresInSeconds: init.expiresInSeconds,
                cooldownSeconds: init.cooldownSeconds,
                deliveryMode: 'FIREBASE_PHONE',
                firebaseWebConfig: getPublicFirebaseWebConfig(),
            });
            return;
        }
        const issued = await issueSmsOtpChallenge({
            mobile,
            purpose: 'LINK_MOBILE',
            userId: req.user.userId,
            ...getReqClientMeta(req),
        });
        res.json({
            ok: true,
            provider: issued.provider,
            mobile,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send mobile OTP.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
});
authRouter.post('/link/mobile/verify', requireAuth, authStrictLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'Firebase Phone OTP is not configured on this server.',
            code: 'FIREBASE_NOT_CONFIGURED',
        });
        return;
    }
    const parsed = linkMobileVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid Firebase verification ID token is required.' });
        return;
    }
    let requestedMobile = null;
    if (parsed.data.mobile) {
        requestedMobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
        if (!requestedMobile) {
            res.status(400).json({ error: 'Invalid mobile format.' });
            return;
        }
    }
    const meta = getReqClientMeta(req);
    const smsStatus = getActiveSmsProviderStatus();
    let verifiedPhone;
    try {
        if (parsed.data.idToken) {
            const verified = await verifyFirebasePhoneIdToken({
                idToken: parsed.data.idToken,
                expectedMobile: requestedMobile,
            });
            verifiedPhone = normalizeMobile(verified.phoneNumber) || verified.phoneNumber;
        }
        else if (smsStatus.provider !== 'firebase' && requestedMobile && parsed.data.otp) {
            const verified = verifySmsOtpChallenge({
                mobile: requestedMobile,
                purpose: 'LINK_MOBILE',
                otp: parsed.data.otp,
                userId: req.user.userId,
                ...meta,
            });
            verifiedPhone = verified.mobile;
        }
        else {
            res.status(400).json({ error: 'Valid Firebase verification ID token or SMS OTP is required.' });
            return;
        }
    }
    catch (err) {
        const status = err instanceof FirebaseTokenError ? err.statusCode : 400;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Mobile verification failed.' });
        return;
    }
    const collision = db
        .prepare('SELECT id FROM users WHERE (mobile = ? OR canonical_mobile = ?) AND id != ?')
        .get(verifiedPhone, verifiedPhone, req.user.userId);
    if (collision) {
        res.status(409).json({
            error: 'This mobile number belongs to a separate account. Separate accounts are never automatically merged.',
        });
        return;
    }
    const current = db
        .prepare('SELECT authentication_methods FROM users WHERE id = ?')
        .get(req.user.userId);
    const methods = mergeAuthMethods(current?.authentication_methods, [
        'firebase_phone',
        'mobile_otp',
    ]);
    db.prepare('UPDATE users SET mobile = ?, canonical_mobile = ?, mobile_verified = 1, authentication_methods = ?, updated_at = ? WHERE id = ?').run(verifiedPhone, verifiedPhone, methods, new Date().toISOString(), req.user.userId);
    resolveAndSyncUserRole(req.user.userId);
    recordSecurityAudit({
        userId: req.user.userId,
        eventType: 'MOBILE_LINKED',
        identifierMasked: maskIdentifier('mobile', verifiedPhone),
        ...meta,
        success: true,
        detail: 'Verified and linked mobile number via Firebase Phone Authentication',
    });
    res.json({ ok: true, user: getUserProfile(req.user.userId) });
});
// Authenticated Recovery Email Linking
authRouter.post('/recovery/send-otp', requireAuth, async (req, res) => {
    const parsed = emailOtpSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid recovery email is required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const meta = getReqClientMeta(req);
    try {
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'RECOVERY_LINK',
            userId: req.user.userId,
            ...meta,
        });
        res.json({
            ok: true,
            expiresAt: issued.expiresAt,
            deliveryMode: issued.deliveryMode,
        });
    }
    catch (err) {
        res.status(429).json({ error: err instanceof Error ? err.message : 'Failed to send recovery OTP.' });
    }
});
authRouter.post('/recovery/verify', requireAuth, (req, res) => {
    const parsed = emailVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid recovery email and 6-digit OTP required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const meta = getReqClientMeta(req);
    try {
        verifyOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'RECOVERY_LINK',
            otp: parsed.data.otp,
            userId: req.user.userId,
            ...meta,
        });
        db.prepare('UPDATE users SET recovery_email = ? WHERE id = ?').run(email, req.user.userId);
        recordSecurityAudit({
            userId: req.user.userId,
            eventType: 'RECOVERY_LINKED',
            identifierMasked: maskIdentifier('email', email),
            ...meta,
            success: true,
            detail: 'Verified secondary recovery email linked',
        });
        res.json({ ok: true, recoveryEmail: email });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Recovery verification failed.' });
    }
});
// ==========================================
// SANDBOX DEMO LOGIN + SESSION & AUDIT MANAGEMENT
// ==========================================
authRouter.post('/demo', (req, res) => {
    const isProdRuntime = process.env.NODE_ENV === 'production' || config.nodeEnv === 'production';
    if (isProdRuntime || process.env.ALLOW_DEV_DEMO_LOGIN === 'false') {
        res.status(403).json({
            error: 'Demo authentication mode is disabled in production. Please sign in with a verified Email account.',
            code: 'DEMO_DISABLED_IN_PRODUCTION',
        });
        return;
    }
    const demoEmail = 'sandbox-trader@tradepilot.local';
    let row = db
        .prepare('SELECT id, email, role FROM users WHERE email = ?')
        .get(demoEmail);
    if (!row) {
        const userId = crypto.randomUUID();
        const now = new Date().toISOString();
        const randomPw = `${crypto.randomBytes(16).toString('hex')}Aa1!`;
        db.exec('BEGIN');
        try {
            db.prepare('INSERT INTO users (id, email, name, password_hash, role, email_verified, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?)').run(userId, demoEmail, 'Sandbox Paper Trader', hashPassword(randomPw), 'user', now);
            db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, 10, 0, ?)`).run(userId, now);
            ensurePaperAccount(userId);
            seedDefaultWatchlist(userId);
            db.exec('COMMIT');
        }
        catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
        row = { id: userId, email: demoEmail, role: 'user' };
    }
    else {
        db.prepare('UPDATE users SET email_verified = 1, is_active = 1 WHERE id = ?').run(row.id);
    }
    const meta = getReqClientMeta(req);
    const { token } = createUserSession({
        userId: row.id,
        emailOrMobile: row.email,
        role: row.role,
        ...meta,
    });
    setSessionCookie(res, token);
    res.json({ user: getUserProfile(row.id), token });
});
authRouter.post('/logout', (req, res) => {
    if (req.user?.sessionId) {
        revokeUserSession(req.user.sessionId, req.user.userId);
        recordSecurityAudit({
            userId: req.user.userId,
            eventType: 'LOGOUT',
            identifierMasked: req.user.email,
            ...getReqClientMeta(req),
            success: true,
            detail: 'User signed out and session revoked',
        });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
});
authRouter.post('/logout-all', requireAuth, (req, res) => {
    revokeAllUserSessions(req.user.userId);
    recordSecurityAudit({
        userId: req.user.userId,
        eventType: 'LOGOUT_ALL',
        identifierMasked: req.user.email,
        ...getReqClientMeta(req),
        success: true,
        detail: 'All active sessions revoked by user',
    });
    clearSessionCookie(res);
    res.json({ ok: true });
});
authRouter.get('/me', requireAuth, (req, res) => {
    resolveAndSyncUserRole(req.user.userId);
    const profile = getUserProfile(req.user.userId);
    if (!profile) {
        res.status(404).json({ error: 'User not found' });
        return;
    }
    res.json({ user: profile });
});
authRouter.get('/sessions', requireAuth, (req, res) => {
    const rows = db
        .prepare('SELECT id, ip_address, user_agent, expires_at, revoked_at, last_seen_at, created_at FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC')
        .all(req.user.userId);
    res.json({
        sessions: rows.map((r) => ({
            id: r.id,
            ipAddress: r.ip_address || 'Local',
            userAgent: r.user_agent || 'Browser / API Client',
            lastSeenAt: r.last_seen_at,
            createdAt: r.created_at,
            expiresAt: r.expires_at,
            isCurrent: r.id === req.user.sessionId,
        })),
    });
});
authRouter.delete('/sessions/:id', requireAuth, (req, res) => {
    const revoked = revokeUserSession(String(req.params.id), req.user.userId);
    if (!revoked) {
        res.status(404).json({ error: 'Active session not found.' });
        return;
    }
    recordSecurityAudit({
        userId: req.user.userId,
        eventType: 'SESSION_REVOKED',
        identifierMasked: req.user.email,
        ...getReqClientMeta(req),
        success: true,
        detail: `Revoked session ${String(req.params.id).slice(0, 8)}`,
    });
    res.json({ ok: true });
});
authRouter.get('/audit-logs', requireAuth, (req, res) => {
    const logs = db
        .prepare('SELECT id, event_type, identifier_masked, ip_address, user_agent, success, detail, created_at FROM security_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
        .all(req.user.userId);
    res.json({ logs });
});
