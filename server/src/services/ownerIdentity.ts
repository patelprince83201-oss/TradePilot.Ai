import { config, isWebsiteOtpPreviewEnabled, normalizeOwnerPhone } from '../config.js';
import { db } from '../db.js';

export function normalizeOwnerEmail(raw: string | null | undefined): string {
  const clean = (raw || '').trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return clean;
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const base = local.split('+')[0].replace(/\./g, '');
    return `${base}@gmail.com`;
  }
  return `${local.split('+')[0]}@${domain}`;
}

export function normalizeOwnerPhoneNumber(raw: string | null | undefined): string {
  return normalizeOwnerPhone(raw || '');
}

export function matchesConfiguredOwnerEmail(
  email: string | null | undefined,
  emailVerified: boolean | number | undefined,
  overrideEmails?: string[]
): boolean {
  if (!email || !emailVerified) return false;
  const list = overrideEmails ?? config.security.adminEmails;
  if (list.length === 0) return false;
  const norm = normalizeOwnerEmail(email);
  const rawLower = email.trim().toLowerCase();
  return list.some((configured) => {
    const cLower = configured.trim().toLowerCase();
    return cLower === rawLower || normalizeOwnerEmail(cLower) === norm;
  });
}

export function matchesConfiguredOwnerPhone(
  mobile: string | null | undefined,
  mobileVerified: boolean | number | undefined,
  overridePhones?: string[]
): boolean {
  if (!mobile || !mobileVerified) return false;
  const list = overridePhones ?? config.security.ownerPhones;
  if (list.length === 0) return false;
  const norm = normalizeOwnerPhoneNumber(mobile);
  if (!norm) return false;
  return list.some((configured) => normalizeOwnerPhoneNumber(configured) === norm);
}

function hasPreviewAuthMethod(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return (
      Array.isArray(parsed) &&
      (parsed.includes('website_otp_preview') ||
        parsed.includes('in_app_otp') ||
        parsed.includes('demo_otp'))
    );
  } catch {
    return false;
  }
}

/**
 * Centralized backend admin identification function.
 * Never trusts client-provided role claims.
 * Assigns 'admin' strictly when verified email or verified mobile (or authorized
 * non-production website OTP preview completion) matches configured backend
 * ADMIN_EMAIL / ADMIN_PHONE. Never downgrades an existing 'admin'.
 */
export function resolveOwnerRole(
  params: {
    email?: string | null;
    canonicalEmail?: string | null;
    emailVerified?: boolean | number;
    phone?: string | null;
    mobile?: string | null;
    canonicalMobile?: string | null;
    mobileVerified?: boolean | number;
    authenticationMethods?: string | null;
    existingRole?: string | null;
    allowWebsitePreview?: boolean;
  },
  overrides?: { ownerEmails?: string[]; ownerPhones?: string[] }
): 'admin' | 'user' {
  if (params.existingRole && params.existingRole.trim().toLowerCase() === 'admin') {
    return 'admin';
  }

  const canUsePreview =
    isWebsiteOtpPreviewEnabled() &&
    (Boolean(params.allowWebsitePreview) || hasPreviewAuthMethod(params.authenticationMethods));

  const emailTrusted = Boolean(params.emailVerified) || canUsePreview;
  const mobileTrusted = Boolean(params.mobileVerified) || canUsePreview;
  const effectivePhone = params.mobile ?? params.phone ?? null;

  const emailMatched =
    matchesConfiguredOwnerEmail(params.email, emailTrusted, overrides?.ownerEmails) ||
    matchesConfiguredOwnerEmail(params.canonicalEmail, emailTrusted, overrides?.ownerEmails);

  const phoneMatched =
    matchesConfiguredOwnerPhone(effectivePhone, mobileTrusted, overrides?.ownerPhones) ||
    matchesConfiguredOwnerPhone(
      params.canonicalMobile,
      mobileTrusted,
      overrides?.ownerPhones
    );

  return emailMatched || phoneMatched ? 'admin' : 'user';
}

export const resolveUserRole = resolveOwnerRole;

export function isVerifiedOwnerAccount(
  user: {
    email?: string | null;
    canonical_email?: string | null;
    email_verified?: number | boolean;
    mobile?: string | null;
    canonical_mobile?: string | null;
    mobile_verified?: number | boolean;
  },
  overrides?: { ownerEmails?: string[]; ownerPhones?: string[] }
): boolean {
  const emailMatched =
    matchesConfiguredOwnerEmail(user.email, user.email_verified, overrides?.ownerEmails) ||
    matchesConfiguredOwnerEmail(user.canonical_email, user.email_verified, overrides?.ownerEmails);

  const phoneMatched =
    matchesConfiguredOwnerPhone(user.mobile, user.mobile_verified, overrides?.ownerPhones) ||
    matchesConfiguredOwnerPhone(
      user.canonical_mobile,
      user.mobile_verified,
      overrides?.ownerPhones
    );

  return emailMatched || phoneMatched;
}

export function hasCompletedRegistrationAuth(user: {
  email_verified?: number | boolean;
  mobile_verified?: number | boolean;
  authentication_methods?: string | null;
}): boolean {
  if (user.email_verified || user.mobile_verified) return true;
  return hasPreviewAuthMethod(user.authentication_methods);
}

function mergeMethodList(raw: string | null | undefined, additions: string[]): string {
  let existing: string[] = [];
  if (raw) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) existing = arr.filter((x): x is string => typeof x === 'string');
    } catch {
      existing = [];
    }
  }
  return JSON.stringify(Array.from(new Set([...existing, ...additions])));
}

/**
 * Lists all existing active verified owner accounts matching configured
 * ADMIN_EMAIL/OWNER_ADMIN_EMAIL or ADMIN_PHONE/OWNER_ADMIN_PHONE.
 */
export function findAllVerifiedOwnerAccounts(
  overrides?: {
    ownerEmails?: string[];
    ownerPhones?: string[];
  },
  allowDevPreviewAdmins = false
) {
  const canMatchPreview = allowDevPreviewAdmins && isWebsiteOtpPreviewEnabled();
  const candidates = db
    .prepare(
      `SELECT id, email, canonical_email, email_verified, mobile, canonical_mobile, mobile_verified,
              password_hash, authentication_methods, role, is_active
       FROM users
       WHERE is_active = 1
         AND (
           email_verified = 1
           OR mobile_verified = 1
           ${
             canMatchPreview
               ? "OR authentication_methods LIKE '%website_otp_preview%' OR authentication_methods LIKE '%in_app_otp%'"
               : ''
           }
         )
       ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC`
    )
    .all() as Array<{
    id: string;
    email: string | null;
    canonical_email: string | null;
    email_verified: number;
    mobile: string | null;
    canonical_mobile: string | null;
    mobile_verified: number;
    password_hash: string | null;
    authentication_methods: string | null;
    role: string;
    is_active: number;
  }>;

  return candidates.filter((row) => {
    if (isVerifiedOwnerAccount(row, overrides)) return true;
    if (!canMatchPreview || !hasPreviewAuthMethod(row.authentication_methods)) return false;
    return (
      matchesConfiguredOwnerEmail(row.email, true, overrides?.ownerEmails) ||
      matchesConfiguredOwnerEmail(row.canonical_email, true, overrides?.ownerEmails) ||
      matchesConfiguredOwnerPhone(row.mobile, true, overrides?.ownerPhones) ||
      matchesConfiguredOwnerPhone(row.canonical_mobile, true, overrides?.ownerPhones)
    );
  });
}

export function findExistingVerifiedOwnerAccount(
  overrides?: {
    ownerEmails?: string[];
    ownerPhones?: string[];
  },
  allowDevPreviewAdmins = false
) {
  return findAllVerifiedOwnerAccounts(overrides, allowDevPreviewAdmins)[0] ?? null;
}

/**
 * Ensures both owner email (ADMIN_EMAIL) and owner phone (ADMIN_PHONE)
 * map to ONE single admin account rather than creating two separate admin accounts.
 */
export function consolidateVerifiedOwnerCredential(
  params: {
    verifiedEmail?: string | null;
    verifiedCanonicalEmail?: string | null;
    verifiedMobile?: string | null;
    passwordHash?: string | null;
    name?: string | null;
    authMethods?: string[];
    allowDevPreview?: boolean;
  },
  overrides?: { ownerEmails?: string[]; ownerPhones?: string[] }
): string | null {
  const canDevPreview = Boolean(params.allowDevPreview && isWebsiteOtpPreviewEnabled());
  const emailMatch =
    params.verifiedEmail &&
    matchesConfiguredOwnerEmail(params.verifiedEmail, true, overrides?.ownerEmails);
  const phoneMatch =
    params.verifiedMobile &&
    matchesConfiguredOwnerPhone(params.verifiedMobile, true, overrides?.ownerPhones);

  if (!emailMatch && !phoneMatch) return null;

  const ownerRows = findAllVerifiedOwnerAccounts(overrides, canDevPreview);
  if (ownerRows.length === 0) return null;

  const now = new Date().toISOString();
  const normEmail = emailMatch && params.verifiedEmail ? params.verifiedEmail.trim().toLowerCase() : null;
  const canonEmail = normEmail ? (params.verifiedCanonicalEmail || normEmail).trim().toLowerCase() : null;
  const normPhone = phoneMatch && params.verifiedMobile ? normalizeOwnerPhoneNumber(params.verifiedMobile) || null : null;

  const existingEmailOwner = normEmail
    ? ownerRows.find(
        (r) =>
          (r.email && normalizeOwnerEmail(r.email) === normalizeOwnerEmail(normEmail)) ||
          (r.canonical_email && normalizeOwnerEmail(r.canonical_email) === normalizeOwnerEmail(normEmail))
      ) ?? null
    : null;
  const existingPhoneOwner = normPhone
    ? ownerRows.find(
        (r) =>
          (r.mobile && normalizeOwnerPhoneNumber(r.mobile) === normPhone) ||
          (r.canonical_mobile && normalizeOwnerPhoneNumber(r.canonical_mobile) === normPhone)
      ) ?? null
    : null;

  if (existingEmailOwner && existingPhoneOwner && existingEmailOwner.id !== existingPhoneOwner.id) {
    console.warn(
      '[TradePilot Owner Identity Conflict] Configured owner email and phone already belong to separate accounts. Refusing automatic merge.'
    );
    return null;
  }

  const existingEmailInDb = normEmail
    ? (db
        .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(canonical_email) = LOWER(?)')
        .get(normEmail, canonEmail || normEmail) as { id: string } | undefined)
    : undefined;
  const existingPhoneInDb = normPhone
    ? (db
        .prepare('SELECT id FROM users WHERE mobile = ? OR canonical_mobile = ?')
        .get(normPhone, normPhone) as { id: string } | undefined)
    : undefined;

  if (emailMatch && normEmail && canonEmail) {
    const targetOwner =
      existingEmailOwner ??
      existingPhoneOwner ??
      ownerRows.find((r) => !r.email) ??
      null;
    if (!targetOwner) return null;
    if (existingEmailInDb && existingEmailInDb.id !== targetOwner.id) {
      console.warn(
        '[TradePilot Owner Identity Conflict] Configured owner email belongs to another account. Refusing automatic merge.'
      );
      return null;
    }
    if (
      normPhone &&
      targetOwner.mobile &&
      normalizeOwnerPhoneNumber(targetOwner.mobile) !== normPhone
    ) {
      console.warn(
        '[TradePilot Owner Identity Conflict] Existing owner account already has a different phone linked. Refusing silent overwrite.'
      );
      return null;
    }
    if (existingPhoneInDb && existingPhoneInDb.id !== targetOwner.id) {
      console.warn(
        '[TradePilot Owner Identity Conflict] Configured owner phone belongs to another account. Refusing automatic attach.'
      );
      return null;
    }
    const nextMethods = mergeMethodList(targetOwner.authentication_methods, params.authMethods || []);
    const markVerified = canDevPreview ? targetOwner.email_verified : 1;
    const attachPhone =
      normPhone && !targetOwner.mobile && (!existingPhoneOwner || existingPhoneOwner.id === targetOwner.id)
        ? normPhone
        : null;
    const markPhoneVerified = attachPhone && !canDevPreview ? 1 : targetOwner.mobile_verified;
    db.prepare(
      `UPDATE users
       SET email = COALESCE(email, ?),
           canonical_email = COALESCE(canonical_email, ?),
           email_verified = ?,
           mobile = COALESCE(mobile, ?),
           canonical_mobile = COALESCE(canonical_mobile, ?),
           mobile_verified = ?,
           password_hash = COALESCE(password_hash, ?),
           authentication_methods = ?,
           role = 'admin',
           updated_at = ?
       WHERE id = ?`
    ).run(
      normEmail,
      canonEmail,
      markVerified,
      attachPhone,
      attachPhone,
      markPhoneVerified,
      params.passwordHash ?? null,
      nextMethods,
      now,
      targetOwner.id
    );
    return targetOwner.id;
  }

  if (phoneMatch && normPhone) {
    const targetOwner =
      existingPhoneOwner ??
      ownerRows.find((r) => !r.mobile) ??
      null;
    if (!targetOwner) return null;
    if (existingPhoneInDb && existingPhoneInDb.id !== targetOwner.id) {
      console.warn(
        '[TradePilot Owner Identity Conflict] Configured owner phone belongs to another account. Refusing automatic merge.'
      );
      return null;
    }
    const nextMethods = mergeMethodList(targetOwner.authentication_methods, params.authMethods || []);
    const markVerified = canDevPreview ? targetOwner.mobile_verified : 1;
    db.prepare(
      `UPDATE users
       SET mobile = COALESCE(mobile, ?),
           canonical_mobile = COALESCE(canonical_mobile, ?),
           mobile_verified = ?,
           password_hash = COALESCE(password_hash, ?),
           authentication_methods = ?,
           role = 'admin',
           updated_at = ?
       WHERE id = ?`
    ).run(normPhone, normPhone, markVerified, params.passwordHash ?? null, nextMethods, now, targetOwner.id);
    return targetOwner.id;
  }

  return null;
}

/**
 * Resolves the authoritative role for a user at login / session verification time.
 * If the account has a verified owner email or verified owner mobile (or completed
 * non-production website OTP preview), ensures `role = 'admin'` permanently in DB
 * and revokes stale non-admin tokens if promoted.
 */
export function resolveAndSyncUserRole(
  userId: string,
  overrides?: { ownerEmails?: string[]; ownerPhones?: string[] }
): 'admin' | 'user' {
  const row = db
    .prepare(
      `SELECT id, email, canonical_email, email_verified, mobile, canonical_mobile, mobile_verified, authentication_methods, role
       FROM users WHERE id = ?`
    )
    .get(userId) as
    | {
        id: string;
        email: string | null;
        canonical_email: string | null;
        email_verified: number;
        mobile: string | null;
        canonical_mobile: string | null;
        mobile_verified: number;
        authentication_methods: string | null;
        role: string;
      }
    | undefined;

  if (!row) return 'user';

  const resolved = resolveUserRole(
    {
      email: row.email,
      canonicalEmail: row.canonical_email,
      emailVerified: row.email_verified,
      mobile: row.mobile,
      canonicalMobile: row.canonical_mobile,
      mobileVerified: row.mobile_verified,
      authenticationMethods: row.authentication_methods,
      existingRole: row.role,
    },
    overrides
  );

  if (resolved === 'admin' && row.role !== 'admin') {
    const now = new Date().toISOString();
    db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?").run(now, row.id);
    // Invalidate prior USER sessions so a fresh ADMIN session token is issued
    db.prepare(
      'UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
    ).run(now, row.id);
  }

  return resolved;
}
