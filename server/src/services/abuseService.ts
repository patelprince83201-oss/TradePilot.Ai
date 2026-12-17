import crypto from 'node:crypto';
import { db } from '../db.js';
import { maskIdentifier, normalizeMobile, recordSecurityAudit } from './authService.js';
import { logStructured } from './monitoring.js';

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'dispostable.com',
  'fakeinbox.com',
  'getnada.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'maildrop.cc',
  'mailinator.com',
  'mintemail.com',
  'mohmal.com',
  'sharklasers.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'throwawaymail.com',
  'trashmail.com',
  'yopmail.com',
  'yopmail.fr',
]);

/**
 * Canonicalizes an email address to enforce one verified account per unique mailbox:
 * - Normalizes case & whitespace
 * - Strips +subaddressing tags (e.g., alice+promo@domain.com -> alice@domain.com)
 * - Normalizes Gmail/Googlemail dot-insensitivity & domain alias
 */
export function canonicalizeEmail(rawEmail: string): string {
  const cleaned = rawEmail.trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx <= 0) return cleaned;
  let local = cleaned.slice(0, atIdx);
  let domain = cleaned.slice(atIdx + 1);

  if (domain === 'googlemail.com') {
    domain = 'gmail.com';
  }

  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) {
    local = local.slice(0, plusIdx);
  }

  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }

  return `${local}@${domain}`;
}

export function isDisposableEmail(rawEmail: string): boolean {
  const domain = rawEmail.trim().toLowerCase().split('@')[1] || '';
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export function createSecurityIncident(params: {
  userId?: string | null;
  incidentType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  identifierMasked: string;
  signals: string[];
}): string {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO security_incidents (
       id, user_id, incident_type, severity, identifier_masked,
       signals_json, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
  ).run(
    id,
    params.userId ?? null,
    params.incidentType,
    params.severity,
    params.identifierMasked,
    JSON.stringify(params.signals),
    now,
    now
  );

  logStructured(params.severity === 'CRITICAL' || params.severity === 'HIGH' ? 'warn' : 'info', 'SECURITY_INCIDENT', {
    incidentId: id,
    incidentType: params.incidentType,
    severity: params.severity,
    identifierMasked: params.identifierMasked,
    signalCount: params.signals.length,
  });

  return id;
}

export interface SignupRiskAssessment {
  allowed: boolean;
  blockReason: string | null;
  riskScore: number;
  abuseStatus: 'CLEAR' | 'FLAGGED';
  reasons: string[];
  holdFreeCredits: boolean;
}

/**
 * Multi-signal privacy-preserving signup risk assessment.
 * Avoids relying solely on IP address or collecting invasive browser/device fingerprints.
 */
export function assessSignupRisk(params: {
  channel: 'email' | 'mobile';
  rawIdentifier: string;
  ipAddress?: string;
}): SignupRiskAssessment {
  const reasons: string[] = [];
  let riskScore = 0;

  if (params.channel === 'email') {
    const rawEmail = params.rawIdentifier.trim().toLowerCase();
    const canonical = canonicalizeEmail(rawEmail);
    const masked = maskIdentifier('email', rawEmail);

    if (isDisposableEmail(rawEmail)) {
      createSecurityIncident({
        incidentType: 'DISPOSABLE_EMAIL',
        severity: 'MEDIUM',
        identifierMasked: masked,
        signals: ['Disposable/throwaway email domain rejected before credit issuance'],
      });
      return {
        allowed: false,
        blockReason:
          'Disposable or temporary email addresses are not permitted. Please use a permanent personal or work email.',
        riskScore: 95,
        abuseStatus: 'FLAGGED',
        reasons: ['Disposable email domain'],
        holdFreeCredits: true,
      };
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? OR canonical_email = ?')
      .get(rawEmail, canonical);
    if (existing) {
      if (rawEmail !== canonical) {
        createSecurityIncident({
          incidentType: 'ALIAS_ABUSE',
          severity: 'HIGH',
          identifierMasked: masked,
          signals: ['Blocked sub-addressing (+alias/dot variant) signup colliding with verified mailbox'],
        });
      }
      return {
        allowed: false,
        blockReason:
          rawEmail !== canonical
            ? 'An account already exists for this mailbox identity. Only one verified account per email mailbox is permitted.'
            : 'An account with this email already exists.',
        riskScore: rawEmail !== canonical ? 85 : 10,
        abuseStatus: rawEmail !== canonical ? 'FLAGGED' : 'CLEAR',
        reasons: ['Duplicate canonical mailbox'],
        holdFreeCredits: true,
      };
    }

    if (rawEmail !== canonical) {
      riskScore += 20;
      reasons.push('Normalized email alias variant (+tag or dot formatting)');
    }
  } else {
    const canonicalMobile = normalizeMobile(params.rawIdentifier);
    if (!canonicalMobile) {
      return {
        allowed: false,
        blockReason: 'Invalid mobile number format.',
        riskScore: 40,
        abuseStatus: 'CLEAR',
        reasons: ['Invalid mobile format'],
        holdFreeCredits: true,
      };
    }
    const existing = db
      .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
      .get(canonicalMobile, canonicalMobile);
    if (existing) {
      return {
        allowed: false,
        blockReason: 'This verified mobile number is already associated with an account.',
        riskScore: 20,
        abuseStatus: 'CLEAR',
        reasons: ['Duplicate canonical mobile'],
        holdFreeCredits: true,
      };
    }
  }

  // Signal 2: Behavioral velocity across the last 30 minutes (IP used ONLY as supporting signal alongside OTP failures)
  const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const masked = maskIdentifier(params.channel, params.rawIdentifier);

  const recentOtpFailures = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM security_audit_logs WHERE identifier_masked = ? AND event_type IN ('OTP_FAILED', 'OTP_RATE_LIMITED') AND created_at >= ?"
    )
    .get(masked, thirtyMinsAgo) as { cnt: number };
  if (recentOtpFailures.cnt >= 3) {
    riskScore += 35;
    reasons.push(`Multiple failed/rate-limited OTP events (${recentOtpFailures.cnt}) in last 30m`);
  }

  if (params.ipAddress) {
    const sameSourceSignups = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM security_audit_logs WHERE ip_address = ? AND event_type IN ('REGISTER_EMAIL', 'REGISTER_MOBILE') AND success = 1 AND created_at >= ?"
      )
      .get(params.ipAddress, thirtyMinsAgo) as { cnt: number };

    // Shared networks (mobile carrier NAT/campus Wi-Fi) can legitimately have multiple users;
    // therefore IP velocity alone never hard-blocks and carries weighted risk only when elevated.
    if (sameSourceSignups.cnt >= 5) {
      riskScore += 45;
      reasons.push(`Elevated registration velocity (${sameSourceSignups.cnt} accounts in 30m)`);
    } else if (sameSourceSignups.cnt >= 3) {
      riskScore += 20;
      reasons.push(`Moderate shared-network registration activity (${sameSourceSignups.cnt} in 30m)`);
    }
  }

  const holdFreeCredits = riskScore >= 75;
  const abuseStatus: 'CLEAR' | 'FLAGGED' = riskScore >= 50 ? 'FLAGGED' : 'CLEAR';

  if (abuseStatus === 'FLAGGED') {
    createSecurityIncident({
      incidentType: 'SIGNUP_VELOCITY',
      severity: holdFreeCredits ? 'HIGH' : 'MEDIUM',
      identifierMasked: masked,
      signals: reasons,
    });
  }

  return {
    allowed: true,
    blockReason: null,
    riskScore,
    abuseStatus,
    reasons,
    holdFreeCredits,
  };
}

/**
 * Flags repeated security violations on an existing user account and suspends severe abuse automatically.
 */
export function evaluateAccountAbuseEscalation(params: {
  userId: string;
  eventType: 'LOGIN_BRUTE_FORCE' | 'PAYMENT_TAMPERING' | 'OTP_ABUSE';
  identifierMasked: string;
  detail: string;
}): void {
  const windowIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const failCountRow = db
    .prepare(
      'SELECT COUNT(*) as cnt FROM security_audit_logs WHERE user_id = ? AND success = 0 AND created_at >= ?'
    )
    .get(params.userId, windowIso) as { cnt: number };

  const count = failCountRow.cnt;
  if (count < 4) return;

  const severe = count >= 10 || (params.eventType === 'PAYMENT_TAMPERING' && count >= 4);
  const nextStatus = severe ? 'SUSPENDED' : 'FLAGGED';
  const nextScore = Math.min(100, count * 10);

  db.prepare(
    `UPDATE users
     SET abuse_status = CASE WHEN abuse_status = 'SUSPENDED' THEN 'SUSPENDED' ELSE ? END,
         is_active = CASE WHEN ? = 'SUSPENDED' THEN 0 ELSE is_active END,
         risk_score = MAX(risk_score, ?),
         risk_reasons_json = ?
     WHERE id = ?`
  ).run(
    nextStatus,
    nextStatus,
    nextScore,
    JSON.stringify([params.detail]),
    params.userId
  );

  if (severe) {
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      new Date().toISOString(),
      params.userId
    );
  }

  createSecurityIncident({
    userId: params.userId,
    incidentType: params.eventType,
    severity: severe ? 'CRITICAL' : 'HIGH',
    identifierMasked: params.identifierMasked,
    signals: [params.detail, `${count} failed security events recorded within 60 minutes`],
  });

  recordSecurityAudit({
    userId: params.userId,
    eventType: severe ? 'ACCOUNT_AUTO_SUSPENDED' : 'ACCOUNT_FLAGGED',
    identifierMasked: params.identifierMasked,
    success: false,
    detail: `${nextStatus}: ${params.detail}`,
  });
}
