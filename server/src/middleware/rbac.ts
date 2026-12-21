import type { NextFunction, Response } from 'express';
import { db } from '../db.js';
import {
  requireAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from '../security.js';
import { hasCompletedRegistrationAuth } from '../services/ownerIdentity.js';
import { getSubscriptionSnapshot } from '../services/subscriptions.js';

/**
 * Reusable RBAC Middleware Exports (authenticateUser, authorizeAdmin, checkAnalysisAccess)
 * Strictly validates verified session identity and live DB roles/permissions.
 */
export const authenticateUser = requireAuth;
export const authorizeAdmin = requireAdmin;

/**
 * Validates whether the authenticated user can execute AI market analysis:
 * - ADMIN role (`role === 'admin'`): Always granted unlimited bypass with zero subscription/credit checks.
 * - USER role (`role === 'user'`): Requires verified account + remaining free credits OR active non-expired premium subscription.
 */
export function checkAnalysisAccess(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({
      error: 'Authentication required',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  const user = db
    .prepare(
      'SELECT role, email_verified, mobile_verified, authentication_methods, is_active, abuse_status FROM users WHERE id = ?'
    )
    .get(req.user.userId) as
    | {
        role: string;
        email_verified: number;
        mobile_verified: number;
        authentication_methods: string | null;
        is_active: number;
        abuse_status?: string;
      }
    | undefined;

  if (!user || !user.is_active || user.abuse_status === 'SUSPENDED') {
    res.status(403).json({
      error: 'Account is inactive or suspended.',
      code: 'ACCOUNT_INACTIVE',
    });
    return;
  }

  // Admin role always bypasses limits and subscription requirements
  if (user.role.toLowerCase() === 'admin') {
    next();
    return;
  }

  if (!hasCompletedRegistrationAuth(user)) {
    res.status(403).json({
      error: 'Verify your email or mobile OTP to unlock your 10 lifetime free AI analyses.',
      code: 'ACCOUNT_UNVERIFIED',
    });
    return;
  }

  const snapshot = getSubscriptionSnapshot(req.user.userId);
  if (!snapshot.credits.canRunAnalysis) {
    const isExpired = snapshot.status === 'expired';
    res.status(402).json({
      error:
        snapshot.credits.blockedReason ||
        (isExpired
          ? 'Your premium subscription has expired. Renew Monthly (₹1,999) or Yearly (₹23,599) to continue AI analysis.'
          : 'All 10 lifetime free AI analyses have been used. Purchase Monthly Premium (₹1,999) or Yearly Premium (₹23,599) to continue AI analysis.'),
      code: snapshot.credits.freeTotal === 0 ? 'CREDITS_HELD_FOR_REVIEW' : 'FREE_CREDITS_EXHAUSTED',
      creditDeducted: false,
      subscription: snapshot,
    });
    return;
  }

  next();
}
