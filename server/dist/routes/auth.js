import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config, getLiveEmailDeliveryConfig } from '../config.js';
import { db } from '../db.js';
import { hashPassword, requireAuth, validateStrongPassword, verifyPassword, verifyVerificationToken, } from '../security.js';
import { assessSignupRisk, canonicalizeEmail, evaluateAccountAbuseEscalation, } from '../services/abuseService.js';
import { createUserSession, getAuthCapabilities, issueOtpChallenge, maskIdentifier, normalizeMobile, OTP_EXPIRY_SECONDS, OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, recordSecurityAudit, retrySmsOtpChallenge, revokeAllUserSessions, revokeUserSession, verifyFirebasePhoneToken, verifyOtpChallenge, verifyOtpChallengeAsync, } from '../services/authService.js';
import { hasMsg91WidgetTransportForTests, isMsg91EmailWidgetConfigured, retryMsg91EmailOtp, sendMsg91EmailOtp, verifyMsg91EmailOtp, } from '../services/msg91Widget.js';
import { ensurePaperAccount } from '../services/paperTrading.js';
import { matchesConfiguredOwnerEmail, matchesConfiguredOwnerPhone, resolveAndSyncUserRole, } from '../services/ownerIdentity.js';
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
const emailLoginVerifySchema = z.object({
    email: z.string().trim().email().max(120),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code'),
    rememberMe: z.boolean().optional().default(true),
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
const mobileVerifySchema = z.object({
    mobile: z.string().trim().min(6).max(20),
    countryCode: z.string().trim().max(6).optional(),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code'),
    purpose: z.enum(['REGISTER_MOBILE', 'LOGIN_MOBILE']).default('LOGIN_MOBILE'),
});
const completeMobileRegSchema = z.object({
    verificationToken: z.string().min(10),
    name: z.string().trim().min(2).max(60),
    password: z.string().min(8).max(128).optional(),
});
const firebaseMobileSchema = z.object({
    idToken: z.string().min(20),
    name: z.string().trim().min(2).max(60).optional(),
    purpose: z.enum(['REGISTER_MOBILE', 'LOGIN_MOBILE']).default('LOGIN_MOBILE'),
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
    otp: z.string().trim().regex(/^\d{4,8}$/, 'OTP must be a 4 to 8 digit numeric code'),
    newPassword: z.string().min(8).max(128),
});
const linkMobileSendSchema = z.object({
    mobile: z.string().trim().min(6).max(20),
    countryCode: z.string().trim().max(6).optional(),
});
const linkMobileVerifySchema = z.object({
    mobile: z.string().trim().min(6).max(20),
    countryCode: z.string().trim().max(6).optional(),
    otp: z.string().trim().regex(/^\d{4,8}$/, 'OTP must be a 4 to 8 digit numeric code'),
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
function setSessionCookie(res, token, rememberMe = true, ttlSeconds) {
    res.cookie('tp_session', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.security.enforceHttps || process.env.NODE_ENV === 'production',
        ...(rememberMe ? { maxAge: (ttlSeconds ?? 30 * 24 * 60 * 60) * 1000 } : {}),
        path: '/',
    });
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
// OPTION A: EMAIL & PASSWORD REGISTRATION + GMAIL SMTP / RESEND EMAIL OTP (PRIMARY)
// ==========================================
function shouldUseMsg91Widget() {
    if (hasMsg91WidgetTransportForTests())
        return true;
    const emailCfg = getLiveEmailDeliveryConfig();
    if (emailCfg.emailProvider === 'smtp' || emailCfg.resendApiKey)
        return false;
    return isMsg91EmailWidgetConfigured();
}
function getOtpDeliveryErrorStatus(msg) {
    if (msg.includes('wait') || msg.includes('Maximum OTP') || msg.toLowerCase().includes('rate limit')) {
        return 429;
    }
    if (msg.includes('not configured') ||
        msg.includes('disabled on this server') ||
        msg.includes('EMAIL_FROM') ||
        msg.includes('SMTP_') ||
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
    const pwErr = validateStrongPassword(parsed.data.password);
    if (pwErr) {
        res.status(400).json({ error: pwErr });
        return;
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
    const useMsg91 = shouldUseMsg91Widget();
    let reqId = null;
    let expiresAt = new Date(nowMs + OTP_EXPIRY_SECONDS * 1000).toISOString();
    let deliveryMode = 'MSG91_WIDGET';
    try {
        if (useMsg91) {
            const sent = await sendMsg91EmailOtp(email);
            reqId = sent.reqId;
            recordSecurityAudit({
                userId: null,
                eventType: 'OTP_SENT',
                identifierMasked: maskIdentifier('email', email),
                ...meta,
                success: true,
                detail: 'Issued EMAIL OTP for REGISTER_EMAIL via MSG91_WIDGET',
            });
        }
        else {
            const issued = await issueOtpChallenge({
                channel: 'email',
                identifier: email,
                purpose: 'REGISTER_EMAIL',
                ...meta,
            });
            expiresAt = issued.expiresAt;
            deliveryMode = issued.deliveryMode;
        }
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to deliver verification email.';
        const status = getOtpDeliveryErrorStatus(msg);
        recordSecurityAudit({
            userId: null,
            eventType: 'OTP_DELIVERY_FAILED',
            identifierMasked: maskIdentifier('email', email),
            ...meta,
            success: false,
            detail: `Email OTP send failed via ${useMsg91 ? 'MSG91_WIDGET' : getLiveEmailDeliveryConfig().emailProvider.toUpperCase()}`,
        });
        res.status(status).json({ error: msg });
        return;
    }
    // Never create or activate any account in `users` before OTP verification succeeds.
    const pendingExpiresAt = new Date(nowMs + 30 * 60 * 1000).toISOString();
    db.prepare(`INSERT INTO pending_email_registrations (
       email, canonical_email, name, password_hash, provider, msg91_req_id,
       attempts, resend_count, last_sent_at, otp_expires_at,
       abuse_status, risk_score, risk_reasons_json, hold_free_credits, expires_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       canonical_email = excluded.canonical_email,
       name = excluded.name,
       password_hash = excluded.password_hash,
       provider = excluded.provider,
       msg91_req_id = excluded.msg91_req_id,
       attempts = 0,
       resend_count = pending_email_registrations.resend_count + 1,
       last_sent_at = excluded.last_sent_at,
       otp_expires_at = excluded.otp_expires_at,
       abuse_status = excluded.abuse_status,
       risk_score = excluded.risk_score,
       risk_reasons_json = excluded.risk_reasons_json,
       hold_free_credits = excluded.hold_free_credits,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`).run(email, canonicalEmail, parsed.data.name, passwordHash, useMsg91 ? 'msg91_widget' : getLiveEmailDeliveryConfig().emailProvider, reqId, (existingPending?.resend_count ?? 0) + 1, nowIso, expiresAt, risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), risk.holdFreeCredits ? 1 : 0, pendingExpiresAt, nowIso);
    res.status(201).json({
        ok: true,
        requiresVerification: true,
        email,
        expiresAt,
        expiresInSeconds: OTP_EXPIRY_SECONDS,
        cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
        deliveryMode,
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
    if (pending && pending.provider === 'msg91_widget') {
        if (!pending.msg91_req_id) {
            res.status(400).json({ error: 'Missing verification request session. Please click Resend OTP.' });
            return;
        }
        if (pending.otp_expires_at && new Date(pending.otp_expires_at).getTime() <= Date.now()) {
            res.status(400).json({ error: 'OTP has expired. Please request a new verification code.' });
            return;
        }
        if (pending.attempts >= OTP_MAX_ATTEMPTS) {
            res.status(400).json({ error: 'Too many failed OTP attempts. Please request a new verification code.' });
            return;
        }
        const alreadyReplayed = db
            .prepare('SELECT req_id FROM consumed_widget_requests WHERE req_id = ?')
            .get(pending.msg91_req_id);
        if (alreadyReplayed) {
            res.status(409).json({ error: 'This OTP verification session has already been used.' });
            return;
        }
        try {
            await verifyMsg91EmailOtp(pending.msg91_req_id, parsed.data.otp);
            recordSecurityAudit({
                userId: null,
                eventType: 'OTP_VERIFIED',
                identifierMasked: maskIdentifier('email', email),
                ...meta,
                success: true,
                detail: 'Verified EMAIL OTP via MSG91_WIDGET',
            });
        }
        catch (err) {
            const nextAttempts = pending.attempts + 1;
            db.prepare('UPDATE pending_email_registrations SET attempts = ? WHERE email = ?').run(nextAttempts, email);
            recordSecurityAudit({
                userId: null,
                eventType: 'OTP_FAILED',
                identifierMasked: maskIdentifier('email', email),
                ...meta,
                success: false,
                detail: `MSG91 Email OTP verification rejected (${nextAttempts}/${OTP_MAX_ATTEMPTS})`,
            });
            res.status(400).json({
                error: err instanceof Error ? err.message : 'Invalid or expired OTP code.',
            });
            return;
        }
    }
    else {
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
    }
    const now = new Date().toISOString();
    let finalUserId = existingActive?.id ?? '';
    if (existingActive) {
        const authMethods = mergeAuthMethods(null, ['email_password']);
        db.exec('BEGIN');
        try {
            db.prepare('UPDATE users SET email_verified = 1, is_active = 1, authentication_methods = ?, updated_at = ? WHERE id = ?').run(authMethods, now, existingActive.id);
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
        const role = matchesConfiguredOwnerEmail(email, true) || matchesConfiguredOwnerEmail(canonicalEmail, true)
            ? 'admin'
            : 'user';
        const initialFreeCredits = pending.hold_free_credits ? 0 : 10;
        finalUserId = crypto.randomUUID();
        db.exec('BEGIN IMMEDIATE');
        try {
            if (pending.msg91_req_id) {
                db.prepare('INSERT INTO consumed_widget_requests (req_id, email, consumed_at) VALUES (?, ?, ?)').run(pending.msg91_req_id, pending.email, now);
            }
            db.prepare(`INSERT INTO users (
           id, email, canonical_email, name, password_hash, role,
           email_verified, mobile_verified, authentication_methods, is_active,
           abuse_status, risk_score, risk_reasons_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, '["email_password"]', 1, ?, ?, ?, ?, ?)`).run(finalUserId, pending.email, pending.canonical_email, pending.name, pending.password_hash, role, pending.abuse_status, pending.risk_score, pending.risk_reasons_json, now, now);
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
        .prepare('SELECT email, provider, msg91_req_id, resend_count, last_sent_at FROM pending_email_registrations WHERE email = ?')
        .get(email);
    if (!row && !pending) {
        res.status(404).json({ error: 'No pending registration found for this email.' });
        return;
    }
    const meta = getReqClientMeta(req);
    if (pending && pending.provider === 'msg91_widget') {
        const nowMs = Date.now();
        if (pending.last_sent_at) {
            const elapsedSec = (nowMs - new Date(pending.last_sent_at).getTime()) / 1000;
            if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
                res.status(429).json({
                    error: `Please wait ${Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)}s before requesting another OTP.`,
                });
                return;
            }
        }
        if (pending.resend_count >= 6 &&
            pending.last_sent_at &&
            new Date(pending.last_sent_at).getTime() >= nowMs - 60 * 60 * 1000) {
            res.status(429).json({ error: 'Maximum OTP requests per hour reached. Please try again later.' });
            return;
        }
        try {
            const result = pending.msg91_req_id
                ? await retryMsg91EmailOtp(pending.msg91_req_id)
                : await sendMsg91EmailOtp(email);
            const nowIso = new Date(nowMs).toISOString();
            const expiresAt = new Date(nowMs + OTP_EXPIRY_SECONDS * 1000).toISOString();
            db.prepare(`UPDATE pending_email_registrations
         SET msg91_req_id = ?, attempts = 0, resend_count = resend_count + 1,
             last_sent_at = ?, otp_expires_at = ?, updated_at = ?
         WHERE email = ?`).run(result.reqId, nowIso, expiresAt, nowIso, email);
            recordSecurityAudit({
                userId: null,
                eventType: 'OTP_SENT',
                identifierMasked: maskIdentifier('email', email),
                ...meta,
                success: true,
                detail: 'Resent EMAIL OTP for REGISTER_EMAIL via MSG91_WIDGET',
            });
            res.json({
                ok: true,
                expiresAt,
                expiresInSeconds: OTP_EXPIRY_SECONDS,
                cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
                deliveryMode: 'MSG91_WIDGET',
                message: 'Verification code sent successfully to your email.',
            });
            return;
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to resend OTP via MSG91.';
            res.status(502).json({ error: msg });
            return;
        }
    }
    try {
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: email,
            purpose: 'REGISTER_EMAIL',
            userId: row?.id ?? null,
            ...meta,
        });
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
    const role = matchesConfiguredOwnerEmail(email, true) || matchesConfiguredOwnerEmail(canonicalEmail, true)
        ? 'admin'
        : 'user';
    const initialFreeCredits = risk.holdFreeCredits ? 0 : 10;
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(parsed.data.password);
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO users (
         id, email, canonical_email, name, password_hash, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, '["email_password"]', 1, ?, ?, ?, ?, ?)`).run(userId, email, canonicalEmail, parsed.data.name, passwordHash, role, risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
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
    const meta = getReqClientMeta(req);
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
// Optional Firebase Phone Authentication Token Verification Endpoint
authRouter.post('/mobile/firebase-verify', authStrictLimiter, async (req, res) => {
    const parsed = firebaseMobileSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid Firebase phone verification ID token is required.' });
        return;
    }
    const meta = getReqClientMeta(req);
    let verifiedPhone;
    try {
        const fb = await verifyFirebasePhoneToken(parsed.data.idToken);
        const norm = normalizeMobile(fb.phoneNumber);
        if (!norm) {
            res.status(400).json({ error: 'Verified Firebase phone number format is unsupported.' });
            return;
        }
        verifiedPhone = norm;
    }
    catch (err) {
        res.status(401).json({ error: err instanceof Error ? err.message : 'Firebase phone check failed.' });
        return;
    }
    const existing = db
        .prepare('SELECT id, role, is_active, mobile_verified, locked_until FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(verifiedPhone, verifiedPhone);
    if (parsed.data.purpose === 'REGISTER_MOBILE' && existing) {
        res.status(409).json({ error: 'This mobile number is already registered. Please sign in.' });
        return;
    }
    if (existing) {
        if (!existing.is_active) {
            res.status(403).json({ error: 'Account is inactive or suspended.' });
            return;
        }
        ensurePaperAccount(existing.id);
        const role = resolveAndSyncUserRole(existing.id);
        const { token, ttlSeconds } = createUserSession({
            userId: existing.id,
            emailOrMobile: verifiedPhone,
            role,
            ...meta,
        });
        recordSecurityAudit({
            userId: existing.id,
            eventType: 'LOGIN_MOBILE_FIREBASE',
            identifierMasked: maskIdentifier('mobile', verifiedPhone),
            ...meta,
            success: true,
            detail: 'Authenticated via Firebase Phone OTP verification',
        });
        setSessionCookie(res, token, true, ttlSeconds);
        res.json({ ok: true, user: getUserProfile(existing.id), token });
        return;
    }
    if (!parsed.data.name) {
        res.status(400).json({ error: 'Full name is required to complete mobile registration.' });
        return;
    }
    const risk = assessSignupRisk({ channel: 'mobile', rawIdentifier: verifiedPhone, ipAddress: req.ip });
    if (!risk.allowed) {
        res.status(409).json({ error: risk.blockReason || 'Mobile registration blocked.' });
        return;
    }
    const role = matchesConfiguredOwnerPhone(verifiedPhone, true) ? 'admin' : 'user';
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO users (
         id, mobile, canonical_mobile, name, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, 1, '["mobile_otp"]', 1, ?, ?, ?, ?, ?)`).run(userId, verifiedPhone, verifiedPhone, parsed.data.name, role, risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
        db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(userId, risk.holdFreeCredits ? 0 : 10, now);
        ensurePaperAccount(userId);
        seedDefaultWatchlist(userId);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    const { token, ttlSeconds } = createUserSession({
        userId,
        emailOrMobile: verifiedPhone,
        role,
        ...meta,
    });
    setSessionCookie(res, token, true, ttlSeconds);
    res.status(201).json({ ok: true, user: getUserProfile(userId), token });
});
// ==========================================
// OPTION B: MOBILE OTP REGISTRATION & LOGIN
// ==========================================
authRouter.post('/mobile/send-otp', otpSendLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'SMS OTP is disabled on this server because no SMS provider is configured. Please use Email OTP authentication.',
            code: 'SMS_DISABLED',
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
        .prepare('SELECT id, mobile_verified FROM users WHERE mobile = ? OR canonical_mobile = ?')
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
    else if (!existing) {
        // New number entering via Mobile Login: check signup abuse/rate risk before dispatching real SMS OTP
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
        const issued = await issueOtpChallenge({
            channel: 'mobile',
            identifier: mobile,
            purpose: parsed.data.purpose,
            userId: existing?.id ?? null,
            ...meta,
        });
        res.json({
            ok: true,
            mobile,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
            message: `SMS OTP sent via ${issued.deliveryMode}.`,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send SMS OTP.';
        const status = msg.includes('wait') || msg.includes('Maximum OTP')
            ? 429
            : msg.includes('not configured')
                ? 503
                : 502;
        res.status(status).json({ error: msg });
    }
});
authRouter.post('/mobile/resend-otp', otpSendLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'SMS OTP is disabled on this server because no SMS provider is configured. Please use Email OTP authentication.',
            code: 'SMS_DISABLED',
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
        .prepare('SELECT id, mobile_verified FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(mobile, mobile);
    if (parsed.data.purpose === 'REGISTER_MOBILE' && existing) {
        res.status(409).json({
            error: 'This mobile number is already registered. Please sign in with OTP.',
        });
        return;
    }
    try {
        const meta = getReqClientMeta(req);
        const retried = await retrySmsOtpChallenge({
            mobile,
            purpose: parsed.data.purpose,
            userId: existing?.id ?? null,
            ...meta,
        });
        res.json({
            ok: true,
            mobile,
            expiresAt: retried.expiresAt,
            expiresInSeconds: retried.expiresInSeconds,
            cooldownSeconds: retried.cooldownSeconds,
            deliveryMode: retried.deliveryMode,
            message: `SMS OTP resent via ${retried.deliveryMode}.`,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to resend SMS OTP.';
        const status = msg.includes('wait') || msg.includes('Maximum OTP')
            ? 429
            : msg.includes('not configured')
                ? 503
                : 502;
        res.status(status).json({ error: msg });
    }
});
authRouter.post('/mobile/verify-otp', authStrictLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'SMS OTP is disabled on this server. Please sign in or register using Email OTP.',
            code: 'SMS_DISABLED',
        });
        return;
    }
    const parsed = mobileVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid mobile OTP payload.' });
        return;
    }
    const mobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
    if (!mobile) {
        res.status(400).json({ error: 'Invalid mobile format.' });
        return;
    }
    try {
        const meta = getReqClientMeta(req);
        const existing = db
            .prepare('SELECT id, role, is_active, mobile_verified, locked_until FROM users WHERE mobile = ? OR canonical_mobile = ?')
            .get(mobile, mobile);
        const { verificationToken, isDemo } = await verifyOtpChallengeAsync({
            channel: 'mobile',
            identifier: mobile,
            purpose: parsed.data.purpose,
            otp: parsed.data.otp,
            userId: existing?.id ?? null,
            ...meta,
        });
        if (parsed.data.purpose === 'LOGIN_MOBILE') {
            if (existing) {
                if (!existing.is_active) {
                    res.status(403).json({ error: 'Account is inactive. Please contact support.' });
                    return;
                }
                if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
                    res.status(423).json({ error: 'Account temporarily locked due to failed attempts.' });
                    return;
                }
                // Demo OTPs must NEVER grant mobile_verified=1 status
                if (!isDemo) {
                    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, mobile_verified = 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.id);
                }
                else {
                    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.id);
                }
                ensurePaperAccount(existing.id);
                const effectiveRole = resolveAndSyncUserRole(existing.id);
                const { token } = createUserSession({
                    userId: existing.id,
                    emailOrMobile: mobile,
                    role: effectiveRole,
                    ...meta,
                });
                recordSecurityAudit({
                    userId: existing.id,
                    eventType: isDemo ? 'LOGIN_MOBILE_DEMO_OTP' : 'LOGIN_MOBILE_OTP',
                    identifierMasked: maskIdentifier('mobile', mobile),
                    ...meta,
                    success: true,
                    detail: isDemo ? 'Development Demo OTP login succeeded (mobile remains unverified)' : 'Mobile OTP login succeeded',
                });
                setSessionCookie(res, token);
                res.json({
                    ok: true,
                    user: getUserProfile(existing.id),
                    token,
                    isNewAccount: false,
                    demoMode: isDemo,
                });
                return;
            }
            // New mobile number: create USER account atomically; demo OTP leaves mobile_verified = 0
            const risk = assessSignupRisk({
                channel: 'mobile',
                rawIdentifier: mobile,
                ipAddress: req.ip,
            });
            if (!risk.allowed) {
                res.status(409).json({ error: risk.blockReason || 'Mobile number already registered.' });
                return;
            }
            const newUserId = crypto.randomUUID();
            const now = new Date().toISOString();
            const initialFreeCredits = risk.holdFreeCredits ? 0 : 10;
            db.exec('BEGIN IMMEDIATE');
            try {
                const dup = db
                    .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
                    .get(mobile, mobile);
                if (dup) {
                    db.exec('ROLLBACK');
                    res.status(409).json({ error: 'Mobile number already registered. Please try signing in again.' });
                    return;
                }
                db.prepare(`INSERT INTO users (
             id, mobile, canonical_mobile, name, password_hash, role,
             email_verified, mobile_verified, authentication_methods, is_active,
             abuse_status, risk_score, risk_reasons_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, NULL, 'user', 0, ?, ?, 1, ?, ?, ?, ?, ?)`).run(newUserId, mobile, mobile, `Trader ${mobile.slice(-4)}`, isDemo ? 0 : 1, JSON.stringify([isDemo ? 'mobile_demo_otp' : 'mobile_otp']), risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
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
                emailOrMobile: mobile,
                role: 'user',
                ...meta,
            });
            recordSecurityAudit({
                userId: newUserId,
                eventType: isDemo ? 'REGISTER_MOBILE_DEMO_OTP' : 'REGISTER_MOBILE',
                identifierMasked: maskIdentifier('mobile', mobile),
                ...meta,
                success: true,
                detail: isDemo
                    ? 'New USER account created via Development Demo OTP (mobile_verified=0)'
                    : 'New USER account created and logged in via verified mobile OTP',
            });
            setSessionCookie(res, token);
            res.status(201).json({
                ok: true,
                user: getUserProfile(newUserId),
                token,
                isNewAccount: true,
                demoMode: isDemo,
            });
            return;
        }
        res.json({ ok: true, verificationToken, mobile, demoMode: isDemo });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'OTP verification failed.' });
    }
});
authRouter.post('/mobile/complete-register', registerCompleteLimiter, (req, res) => {
    const parsed = completeMobileRegSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid mobile registration.' });
        return;
    }
    const vToken = verifyVerificationToken(parsed.data.verificationToken);
    if (!vToken || vToken.purpose !== 'REGISTER_MOBILE' || vToken.channel !== 'mobile') {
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
    // Mobile registration never grants admin privileges; existing admins retain role on login
    const isDemo = Boolean(vToken.isDemo);
    const mobileRole = 'user';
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
       ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?, ?, ?)`).run(userId, mobile, mobile, parsed.data.name, passwordHash, mobileRole, isDemo ? 0 : 1, JSON.stringify(passwordHash
            ? [isDemo ? 'mobile_demo_otp' : 'mobile_otp', 'password']
            : [isDemo ? 'mobile_demo_otp' : 'mobile_otp']), risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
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
    const meta = getReqClientMeta(req);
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
            ? 'Account activated via mobile OTP with password'
            : 'Account activated via mobile OTP (passwordless)',
    });
    setSessionCookie(res, token);
    res.status(201).json({ user: getUserProfile(userId), token });
});
// Optional Firebase Phone Authentication Token Verification Endpoint
authRouter.post('/mobile/firebase-verify', authStrictLimiter, async (req, res) => {
    const parsed = firebaseMobileSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid Firebase phone verification ID token is required.' });
        return;
    }
    const meta = getReqClientMeta(req);
    let verifiedPhone;
    try {
        const fb = await verifyFirebasePhoneToken(parsed.data.idToken);
        const norm = normalizeMobile(fb.phoneNumber);
        if (!norm) {
            res.status(400).json({ error: 'Verified Firebase phone number format is unsupported.' });
            return;
        }
        verifiedPhone = norm;
    }
    catch (err) {
        res.status(401).json({ error: err instanceof Error ? err.message : 'Firebase phone check failed.' });
        return;
    }
    const existing = db
        .prepare('SELECT id, role, is_active, mobile_verified, locked_until FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(verifiedPhone, verifiedPhone);
    if (parsed.data.purpose === 'REGISTER_MOBILE' && existing) {
        res.status(409).json({ error: 'This mobile number is already registered. Please sign in.' });
        return;
    }
    if (existing) {
        if (!existing.is_active) {
            res.status(403).json({ error: 'Account is inactive or suspended.' });
            return;
        }
        ensurePaperAccount(existing.id);
        const role = resolveAndSyncUserRole(existing.id);
        const { token, ttlSeconds } = createUserSession({
            userId: existing.id,
            emailOrMobile: verifiedPhone,
            role,
            ...meta,
        });
        recordSecurityAudit({
            userId: existing.id,
            eventType: 'LOGIN_MOBILE_FIREBASE',
            identifierMasked: maskIdentifier('mobile', verifiedPhone),
            ...meta,
            success: true,
            detail: 'Authenticated via Firebase Phone OTP verification',
        });
        setSessionCookie(res, token, true, ttlSeconds);
        res.json({ ok: true, user: getUserProfile(existing.id), token });
        return;
    }
    if (!parsed.data.name) {
        res.status(400).json({ error: 'Full name is required to complete mobile registration.' });
        return;
    }
    const risk = assessSignupRisk({ channel: 'mobile', rawIdentifier: verifiedPhone, ipAddress: req.ip });
    if (!risk.allowed) {
        res.status(409).json({ error: risk.blockReason || 'Mobile registration blocked.' });
        return;
    }
    const role = matchesConfiguredOwnerPhone(verifiedPhone, true) ? 'admin' : 'user';
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO users (
         id, mobile, canonical_mobile, name, role,
         email_verified, mobile_verified, authentication_methods, is_active,
         abuse_status, risk_score, risk_reasons_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, 1, '["mobile_otp"]', 1, ?, ?, ?, ?, ?)`).run(userId, verifiedPhone, verifiedPhone, parsed.data.name, role, risk.abuseStatus, risk.riskScore, JSON.stringify(risk.reasons), now, now);
        db.prepare(`INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         free_credits_total, free_credits_used, updated_at
       ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`).run(userId, risk.holdFreeCredits ? 0 : 10, now);
        ensurePaperAccount(userId);
        seedDefaultWatchlist(userId);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    const { token, ttlSeconds } = createUserSession({
        userId,
        emailOrMobile: verifiedPhone,
        role,
        ...meta,
    });
    setSessionCookie(res, token, true, ttlSeconds);
    res.status(201).json({ ok: true, user: getUserProfile(userId), token });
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
    const email = parsed.data.email.toLowerCase();
    const masked = maskIdentifier('email', email);
    const meta = getReqClientMeta(req);
    const row = db
        .prepare('SELECT id, email, role, password_hash, email_verified, is_active, abuse_status, failed_login_attempts, locked_until FROM users WHERE email = ?')
        .get(email);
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
    if (!row.is_active && row.email_verified) {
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
    if (!row.email_verified || !row.is_active) {
        res.status(403).json({
            error: 'Your email address is not verified yet. Please verify your 6-digit email OTP before signing in.',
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
// LOGIN VIA HTTPS EMAIL OTP (RESEND PRIMARY)
// ==========================================
authRouter.post('/email/login/send-otp', otpSendLimiter, async (req, res) => {
    const parsed = emailOtpSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email address is required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const meta = getReqClientMeta(req);
    const masked = maskIdentifier('email', email);
    const row = db
        .prepare('SELECT id, email, email_verified, is_active, abuse_status, locked_until FROM users WHERE email = ? OR canonical_email = ?')
        .get(email, canonicalEmail);
    if (!row) {
        recordSecurityAudit({
            userId: null,
            eventType: 'LOGIN_EMAIL_OTP_UNKNOWN',
            identifierMasked: masked,
            ...meta,
            success: false,
            detail: 'Email OTP login requested for unregistered email',
        });
        res.status(404).json({
            error: 'No verified account found for this email address. Please create an account first.',
        });
        return;
    }
    if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
        const minsLeft = Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 60000);
        res.status(423).json({
            error: `Account temporarily locked. Try again in ${minsLeft} minute(s) or reset your password via Email OTP.`,
        });
        return;
    }
    if ((!row.is_active && row.email_verified) || row.abuse_status === 'SUSPENDED') {
        res.status(403).json({
            error: 'This account has been suspended due to security policy violations. Contact support.',
            code: 'ACCOUNT_SUSPENDED',
        });
        return;
    }
    if (!row.email_verified || !row.is_active) {
        res.status(403).json({
            error: 'Your email address is not verified yet. Please verify your registration OTP first.',
            code: 'EMAIL_NOT_VERIFIED',
            email: row.email,
        });
        return;
    }
    try {
        const issued = await issueOtpChallenge({
            channel: 'email',
            identifier: row.email.toLowerCase(),
            purpose: 'LOGIN_EMAIL',
            userId: row.id,
            ...meta,
        });
        res.json({
            ok: true,
            email: row.email,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
            message: 'Verification code sent successfully to your email.',
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send login verification email.';
        res.status(getOtpDeliveryErrorStatus(msg)).json({ error: msg });
    }
});
authRouter.post('/email/login/verify-otp', authStrictLimiter, (req, res) => {
    const parsed = emailLoginVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email and 6-digit OTP required.' });
        return;
    }
    const email = parsed.data.email.toLowerCase();
    const canonicalEmail = canonicalizeEmail(email);
    const meta = getReqClientMeta(req);
    const masked = maskIdentifier('email', email);
    const row = db
        .prepare('SELECT id, email, role, email_verified, is_active, abuse_status, authentication_methods, locked_until FROM users WHERE email = ? OR canonical_email = ?')
        .get(email, canonicalEmail);
    if (!row) {
        res.status(404).json({ error: 'Account not found. Please register first.' });
        return;
    }
    if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
        const minsLeft = Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 60000);
        res.status(423).json({ error: `Account temporarily locked. Try again in ${minsLeft} minute(s).` });
        return;
    }
    if ((!row.is_active && row.email_verified) || row.abuse_status === 'SUSPENDED') {
        res.status(403).json({
            error: 'This account has been suspended due to security policy violations. Contact support.',
            code: 'ACCOUNT_SUSPENDED',
        });
        return;
    }
    if (!row.email_verified || !row.is_active) {
        res.status(403).json({
            error: 'Your email address is not verified yet.',
            code: 'EMAIL_NOT_VERIFIED',
            email: row.email,
        });
        return;
    }
    try {
        verifyOtpChallenge({
            channel: 'email',
            identifier: row.email.toLowerCase(),
            purpose: 'LOGIN_EMAIL',
            otp: parsed.data.otp,
            userId: row.id,
            ...meta,
        });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid or expired OTP.' });
        return;
    }
    const methods = mergeAuthMethods(row.authentication_methods, ['email_otp']);
    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, authentication_methods = ?, updated_at = ? WHERE id = ?').run(methods, new Date().toISOString(), row.id);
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
        eventType: 'LOGIN_EMAIL_OTP',
        identifierMasked: masked,
        ...meta,
        success: true,
        detail: `Signed in via verified Email OTP (rememberMe=${rememberMe})`,
    });
    setSessionCookie(res, token, rememberMe, ttlSeconds);
    res.json({ ok: true, user: getUserProfile(row.id), token });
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
        user = db
            .prepare('SELECT id FROM users WHERE (email = ? AND email_verified = 1) OR recovery_email = ?')
            .get(identifier, identifier);
    }
    else {
        if (!getAuthCapabilities().smsOtpEnabled) {
            res.status(503).json({
                error: 'SMS OTP is disabled on this server. Please reset your password via Email OTP.',
                code: 'SMS_DISABLED',
            });
            return;
        }
        const norm = normalizeMobile(identifier, parsed.data.countryCode);
        if (!norm) {
            res.status(400).json({ error: 'Invalid mobile format.' });
            return;
        }
        identifier = norm;
        user = db
            .prepare('SELECT id FROM users WHERE mobile = ? AND mobile_verified = 1')
            .get(identifier);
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
        const issued = await issueOtpChallenge({
            channel: parsed.data.channel,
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
        if (!getAuthCapabilities().smsOtpEnabled) {
            res.status(503).json({
                error: 'SMS OTP is disabled on this server. Please reset your password via Email OTP.',
                code: 'SMS_DISABLED',
            });
            return;
        }
        const norm = normalizeMobile(identifier, parsed.data.countryCode);
        if (!norm) {
            res.status(400).json({ error: 'Invalid mobile format.' });
            return;
        }
        identifier = norm;
    }
    const user = parsed.data.channel === 'email'
        ? db
            .prepare('SELECT id, authentication_methods FROM users WHERE (email = ? AND email_verified = 1) OR recovery_email = ?')
            .get(identifier, identifier)
        : db.prepare('SELECT id, authentication_methods FROM users WHERE mobile = ? AND mobile_verified = 1').get(identifier);
    if (!user) {
        res.status(400).json({ error: 'Invalid OTP or recovery identifier.' });
        return;
    }
    const meta = getReqClientMeta(req);
    try {
        await verifyOtpChallengeAsync({
            channel: parsed.data.channel,
            identifier,
            purpose: 'RESET_PASSWORD',
            otp: parsed.data.otp,
            userId: user.id,
            ...meta,
        });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'OTP verification failed.' });
        return;
    }
    const newHash = hashPassword(parsed.data.newPassword);
    const updatedMethods = mergeAuthMethods(user.authentication_methods, ['password']);
    db.prepare('UPDATE users SET password_hash = ?, authentication_methods = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(newHash, updatedMethods, new Date().toISOString(), user.id);
    // Revoke all existing sessions upon password reset
    revokeAllUserSessions(user.id);
    res.clearCookie('tp_session', { path: '/' });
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
// Authenticated Mobile Number Linking (verifies ownership, never auto-merges two accounts)
authRouter.post('/link/mobile/send-otp', requireAuth, otpSendLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'SMS OTP is disabled on this server because no SMS provider is configured.',
            code: 'SMS_DISABLED',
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
        const issued = await issueOtpChallenge({
            channel: 'mobile',
            identifier: mobile,
            purpose: 'LINK_MOBILE',
            userId: req.user.userId,
            ...getReqClientMeta(req),
        });
        res.json({
            ok: true,
            mobile,
            expiresAt: issued.expiresAt,
            expiresInSeconds: issued.expiresInSeconds,
            cooldownSeconds: issued.cooldownSeconds,
            deliveryMode: issued.deliveryMode,
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send mobile OTP.';
        const status = msg.includes('wait') || msg.includes('Maximum OTP')
            ? 429
            : msg.includes('not configured') || msg.includes('disabled')
                ? 503
                : 502;
        res.status(status).json({ error: msg });
    }
});
authRouter.post('/link/mobile/verify', requireAuth, authStrictLimiter, async (req, res) => {
    if (!getAuthCapabilities().smsOtpEnabled) {
        res.status(503).json({
            error: 'SMS OTP is disabled on this server because no SMS provider is configured.',
            code: 'SMS_DISABLED',
        });
        return;
    }
    const parsed = linkMobileVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid mobile number and OTP required.' });
        return;
    }
    const mobile = normalizeMobile(parsed.data.mobile, parsed.data.countryCode);
    if (!mobile) {
        res.status(400).json({ error: 'Invalid mobile format.' });
        return;
    }
    const collision = db
        .prepare('SELECT id FROM users WHERE (mobile = ? OR canonical_mobile = ?) AND id != ?')
        .get(mobile, mobile, req.user.userId);
    if (collision) {
        res.status(409).json({
            error: 'This mobile number belongs to a separate account. Separate accounts are never automatically merged.',
        });
        return;
    }
    const meta = getReqClientMeta(req);
    let verifiedIsDemo = false;
    try {
        const result = await verifyOtpChallengeAsync({
            channel: 'mobile',
            identifier: mobile,
            purpose: 'LINK_MOBILE',
            otp: parsed.data.otp,
            userId: req.user.userId,
            ...meta,
        });
        verifiedIsDemo = result.isDemo;
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Mobile verification failed.' });
        return;
    }
    if (verifiedIsDemo) {
        res.status(400).json({
            error: 'Demo OTP cannot grant verified mobile-number status. Configure live SMS delivery for real mobile verification.',
        });
        return;
    }
    const current = db
        .prepare('SELECT authentication_methods FROM users WHERE id = ?')
        .get(req.user.userId);
    const methods = mergeAuthMethods(current?.authentication_methods, ['mobile_otp']);
    db.prepare('UPDATE users SET mobile = ?, canonical_mobile = ?, mobile_verified = 1, authentication_methods = ?, updated_at = ? WHERE id = ?').run(mobile, mobile, methods, new Date().toISOString(), req.user.userId);
    resolveAndSyncUserRole(req.user.userId);
    recordSecurityAudit({
        userId: req.user.userId,
        eventType: 'MOBILE_LINKED',
        identifierMasked: maskIdentifier('mobile', mobile),
        ...meta,
        success: true,
        detail: 'Verified and linked mobile number to existing account',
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
    res.clearCookie('tp_session', { path: '/' });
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
    res.clearCookie('tp_session', { path: '/' });
    res.json({ ok: true });
});
authRouter.get('/me', requireAuth, (req, res) => {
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
