import { config, normalizeOwnerPhone } from '../config.js';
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

/**
 * Resolves the authoritative role for a user at login / session verification time.
 * If the account has a verified owner email or verified owner mobile, ensures `role = 'admin'`
 * permanently in the database and revokes stale non-admin tokens if promoted.
 */
export function resolveAndSyncUserRole(
  userId: string,
  overrides?: { ownerEmails?: string[]; ownerPhones?: string[] }
): 'admin' | 'user' {
  const row = db
    .prepare(
      `SELECT id, email, canonical_email, email_verified, mobile, canonical_mobile, mobile_verified, role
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
        role: string;
      }
    | undefined;

  if (!row) return 'user';

  const isOwner = isVerifiedOwnerAccount(row, overrides);
  if (isOwner) {
    if (row.role !== 'admin') {
      const now = new Date().toISOString();
      db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?").run(now, row.id);
      // Invalidate prior USER sessions so a fresh ADMIN session token is issued
      db.prepare(
        'UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
      ).run(now, row.id);
    }
    return 'admin';
  }

  return row.role === 'admin' ? 'admin' : 'user';
}
