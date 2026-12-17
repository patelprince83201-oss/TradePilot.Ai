import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { db } from './db.js';

const ENCRYPTION_KEY = crypto.scryptSync(config.encryptionSecret, 'tradepilot-key-wrap-v1', 32);

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 12);
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    return bcrypt.compareSync(password, stored);
  }
  // Backwards compatibility for existing scrypt hashes
  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashOtp(otp: string, identifier: string, purpose: string): string {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`${purpose}:${identifier.toLowerCase()}:${otp}`)
    .digest('hex');
}

export function verifyOtpHash(
  otp: string,
  identifier: string,
  purpose: string,
  storedHash: string
): boolean {
  const computed = hashOtp(otp, identifier, purpose);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function validateStrongPassword(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(password)) return 'Password must contain at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must contain at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must contain at least one number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must contain at least one special character.';
  return null;
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Malformed encrypted payload');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    ENCRYPTION_KEY,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface SessionPayload {
  userId: string;
  sessionId?: string;
  email: string;
  role: string;
  exp: number;
}

export function signSessionToken(
  payload: Omit<SessionPayload, 'exp'>,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface VerificationTokenPayload {
  purpose: string;
  channel: 'email' | 'mobile';
  identifier: string;
  isDemo?: boolean;
  exp: number;
}

export function signVerificationToken(
  payload: Omit<VerificationTokenPayload, 'exp'>,
  ttlSeconds = 900
): string {
  const full: VerificationTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`verify:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyVerificationToken(token: string): VerificationTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`verify:${encoded}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as VerificationTokenPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

export function attachUser(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const cookieToken = req.cookies?.tp_session as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const token = cookieToken || bearerToken;
  if (token) {
    const verified = verifySessionToken(token);
    if (verified) {
      if (verified.sessionId) {
        const sess = db
          .prepare(
            'SELECT id, revoked_at, expires_at FROM user_sessions WHERE id = ? AND user_id = ?'
          )
          .get(verified.sessionId, verified.userId) as
          | { id: string; revoked_at: string | null; expires_at: string }
          | undefined;
        if (!sess || sess.revoked_at || new Date(sess.expires_at).getTime() <= Date.now()) {
          next();
          return;
        }
        db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          sess.id
        );
      }

      // Live account & role check ensures suspended users and role changes take effect immediately
      const userRow = db
        .prepare('SELECT role, is_active, abuse_status FROM users WHERE id = ?')
        .get(verified.userId) as
        | { role: string; is_active: number; abuse_status?: string }
        | undefined;
      if (!userRow || !userRow.is_active || userRow.abuse_status === 'SUSPENDED') {
        next();
        return;
      }

      // Invalidate token immediately if role changed since token issuance
      if (verified.role && verified.role.toLowerCase() !== userRow.role.toLowerCase()) {
        next();
        return;
      }

      req.user = {
        ...verified,
        role: userRow.role,
      };
    }
  }
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({
      error: 'Authentication required',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  next();
}

export function requireRole(...allowedRoles: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Forbidden: requires ${allowedRoles.join(' or ')} role.`,
        code: 'FORBIDDEN_ROLE',
      });
      return;
    }
    next();
  };
}

export const requireAdmin = requireRole('admin');
