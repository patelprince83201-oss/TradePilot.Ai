import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { authorizeAdmin } from '../middleware/rbac.js';
import { type AuthenticatedRequest } from '../security.js';
import { maskIdentifier, recordSecurityAudit, revokeAllUserSessions } from '../services/authService.js';
import { getMonitoringSnapshot, logStructured } from '../services/monitoring.js';
import { isVerifiedOwnerAccount } from '../services/ownerIdentity.js';
import {
  ensureSubscriptionRow,
  FREE_LIFETIME_AI_CREDITS,
  getSubscriptionSnapshot,
} from '../services/subscriptions.js';

export const adminRouter = Router();

// Enforce authentication + strict RBAC ('admin' role required on all routes)
adminRouter.use(authorizeAdmin);

const updateUserStatusSchema = z.object({
  abuseStatus: z.enum(['CLEAR', 'FLAGGED', 'SUSPENDED']).optional(),
  isActive: z.boolean().optional(),
  role: z.enum(['user', 'admin']).optional(),
  subscriptionPlan: z.enum(['free', 'monthly', 'annual']).optional(),
  subscriptionStatus: z.enum(['active', 'expired', 'cancelled']).optional(),
  restoreFreeCreditsIfVerified: z.boolean().optional(),
  reason: z.string().trim().min(3).max(200).optional(),
});

const resolveIncidentSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE']),
  resolutionNote: z.string().trim().max(240).optional(),
});

adminRouter.get('/overview', (_req, res) => {
  res.json(getMonitoringSnapshot());
});

adminRouter.get('/monitoring', (_req, res) => {
  res.json(getMonitoringSnapshot());
});

adminRouter.get('/incidents', (req, res) => {
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
  const validStatuses = new Set(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE']);

  const rows = (
    validStatuses.has(statusFilter)
      ? db
          .prepare('SELECT * FROM security_incidents WHERE status = ? ORDER BY created_at DESC LIMIT 100')
          .all(statusFilter)
      : db.prepare('SELECT * FROM security_incidents ORDER BY created_at DESC LIMIT 100').all()
  ) as Array<{
    id: string;
    user_id: string | null;
    incident_type: string;
    severity: string;
    identifier_masked: string;
    signals_json: string;
    status: string;
    resolution_note: string | null;
    resolved_by: string | null;
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    incidents: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      incidentType: r.incident_type,
      severity: r.severity,
      identifierMasked: r.identifier_masked,
      signals: JSON.parse(r.signals_json || '[]'),
      status: r.status,
      resolutionNote: r.resolution_note,
      resolvedBy: r.resolved_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

adminRouter.patch('/incidents/:id', (req: AuthenticatedRequest, res) => {
  const parsed = resolveIncidentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid incident update.' });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE security_incidents
       SET status = ?, resolution_note = ?, resolved_by = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      parsed.data.status,
      parsed.data.resolutionNote || null,
      req.user!.userId,
      now,
      String(req.params.id)
    );

  if (result.changes === 0) {
    res.status(404).json({ error: 'Security incident not found.' });
    return;
  }

  recordSecurityAudit({
    userId: req.user!.userId,
    eventType: 'ADMIN_INCIDENT_UPDATED',
    identifierMasked: String(req.params.id).slice(0, 8),
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    success: true,
    detail: `Marked security incident ${parsed.data.status}`,
  });

  res.json({ ok: true });
});

adminRouter.get('/users', (req, res) => {
  const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
  const statusFilter =
    typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';

  const whereClauses: string[] = [];
  const params: Array<string> = [];
  if (rawSearch) {
    const like = `%${rawSearch}%`;
    whereClauses.push(
      '(LOWER(u.name) LIKE LOWER(?) OR LOWER(COALESCE(u.email, \'\')) LIKE LOWER(?) OR COALESCE(u.mobile, \'\') LIKE ?)'
    );
    params.push(like, like, like);
  }
  if (roleFilter === 'admin' || roleFilter === 'user') {
    whereClauses.push('u.role = ?');
    params.push(roleFilter);
  }
  if (statusFilter === 'active') {
    whereClauses.push("u.is_active = 1 AND u.abuse_status != 'SUSPENDED'");
  } else if (statusFilter === 'inactive') {
    whereClauses.push("(u.is_active = 0 OR u.abuse_status = 'SUSPENDED')");
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.mobile, u.name, u.role, u.email_verified, u.mobile_verified,
              u.is_active, u.abuse_status, u.risk_score, u.risk_reasons_json, u.created_at, u.updated_at,
              s.plan_id, s.status as sub_status, s.current_period_start, s.current_period_end,
              s.free_credits_total, s.free_credits_used,
              COALESCE((SELECT COUNT(*) FROM ai_analysis_credits_log l WHERE l.user_id = u.id AND l.status = 'COMPLETED'), 0) as analysis_used
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ${whereSql}
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.risk_score DESC, u.created_at DESC
       LIMIT 250`
    )
    .all(...params) as Array<{
    id: string;
    email: string | null;
    mobile: string | null;
    name: string;
    role: string;
    email_verified: number;
    mobile_verified: number;
    is_active: number;
    abuse_status: string;
    risk_score: number;
    risk_reasons_json: string;
    created_at: string;
    updated_at: string | null;
    plan_id: string | null;
    sub_status: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    free_credits_total: number | null;
    free_credits_used: number | null;
    analysis_used: number;
  }>;

  res.json({
    users: rows.map((u) => {
      const sub = getSubscriptionSnapshot(u.id);
      const isAdmin = u.role === 'admin';
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        email: u.email,
        mobile: u.mobile,
        emailMasked: u.email ? maskIdentifier('email', u.email) : null,
        mobileMasked: u.mobile ? maskIdentifier('mobile', u.mobile) : null,
        emailVerified: Boolean(u.email_verified),
        mobileVerified: Boolean(u.mobile_verified),
        isActive: Boolean(u.is_active),
        abuseStatus: u.abuse_status || 'CLEAR',
        riskScore: Number(u.risk_score || 0),
        riskReasons: JSON.parse(u.risk_reasons_json || '[]'),
        freeAnalysisLimit: isAdmin ? null : (u.free_credits_total ?? FREE_LIFETIME_AI_CREDITS),
        analysisUsed: Number(u.analysis_used || 0),
        planId: sub.planId,
        subscriptionPlan: sub.planId,
        subscriptionStatus: sub.status,
        subscriptionStartDate: sub.currentPeriodStart,
        subscriptionExpiryDate: sub.currentPeriodEnd,
        freeCreditsTotal: u.free_credits_total ?? 0,
        freeCreditsUsed: u.free_credits_used ?? 0,
        createdAt: u.created_at,
        updatedAt: u.updated_at || u.created_at,
      };
    }),
  });
});

adminRouter.get('/users/:id', (req, res) => {
  const targetUserId = String(req.params.id);
  const u = db
    .prepare(
      `SELECT u.id, u.email, u.mobile, u.name, u.role, u.email_verified, u.mobile_verified,
              u.recovery_email, u.is_active, u.abuse_status, u.risk_score, u.risk_reasons_json,
              u.created_at, u.updated_at
       FROM users u
       WHERE u.id = ?`
    )
    .get(targetUserId) as
    | {
        id: string;
        email: string | null;
        mobile: string | null;
        name: string;
        role: string;
        email_verified: number;
        mobile_verified: number;
        recovery_email: string | null;
        is_active: number;
        abuse_status: string;
        risk_score: number;
        risk_reasons_json: string;
        created_at: string;
        updated_at: string | null;
      }
    | undefined;

  if (!u) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const sub = getSubscriptionSnapshot(u.id);
  const analysisLogs = db
    .prepare(
      `SELECT id, symbol, timeframe, charge_type, status, created_at
       FROM ai_analysis_credits_log
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`
    )
    .all(u.id);

  const payments = db
    .prepare(
      `SELECT id, plan_id, billing_cycle, amount_paise, currency, status,
              razorpay_order_id, razorpay_payment_id, is_sandbox, created_at, paid_at
       FROM payment_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 20`
    )
    .all(u.id);

  const completedCount = (
    db
      .prepare(
        "SELECT COUNT(*) as cnt FROM ai_analysis_credits_log WHERE user_id = ? AND status = 'COMPLETED'"
      )
      .get(u.id) as { cnt: number }
  ).cnt;

  const activeSessions = (
    db
      .prepare(
        'SELECT COUNT(*) as cnt FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?'
      )
      .get(u.id, new Date().toISOString()) as { cnt: number }
  ).cnt;

  res.json({
    user: {
      id: u.id,
      name: u.name,
      role: u.role,
      email: u.email,
      mobile: u.mobile,
      emailMasked: u.email ? maskIdentifier('email', u.email) : null,
      mobileMasked: u.mobile ? maskIdentifier('mobile', u.mobile) : null,
      recoveryEmail: u.recovery_email,
      emailVerified: Boolean(u.email_verified),
      mobileVerified: Boolean(u.mobile_verified),
      isActive: Boolean(u.is_active),
      abuseStatus: u.abuse_status || 'CLEAR',
      riskScore: Number(u.risk_score || 0),
      riskReasons: JSON.parse(u.risk_reasons_json || '[]'),
      freeAnalysisLimit: u.role === 'admin' ? null : sub.credits.freeTotal,
      analysisUsed: Number(completedCount || 0),
      subscriptionPlan: sub.planId,
      subscriptionStatus: sub.status,
      subscriptionStartDate: sub.currentPeriodStart,
      subscriptionExpiryDate: sub.currentPeriodEnd,
      freeCreditsTotal: sub.credits.freeTotal,
      freeCreditsUsed: sub.credits.freeUsed,
      activeSessionsCount: Number(activeSessions || 0),
      createdAt: u.created_at,
      updatedAt: u.updated_at || u.created_at,
    },
    analysisLogs,
    payments,
  });
});

adminRouter.patch('/users/:id/status', (req: AuthenticatedRequest, res) => {
  const targetUserId = String(req.params.id);
  const parsed = updateUserStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid status update.' });
    return;
  }

  const target = db
    .prepare(
      'SELECT id, email, mobile, role, is_active, abuse_status, email_verified, mobile_verified FROM users WHERE id = ?'
    )
    .get(targetUserId) as
    | {
        id: string;
        email: string | null;
        mobile: string | null;
        role: string;
        is_active: number;
        abuse_status: string;
        email_verified: number;
        mobile_verified: number;
      }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Target user not found.' });
    return;
  }

  if (
    target.id === req.user!.userId &&
    (parsed.data.isActive === false ||
      parsed.data.abuseStatus === 'SUSPENDED' ||
      parsed.data.role === 'user')
  ) {
    res.status(400).json({ error: 'Admins cannot suspend or demote their own active session.' });
    return;
  }

  if (
    isVerifiedOwnerAccount(target) &&
    (parsed.data.isActive === false ||
      parsed.data.abuseStatus === 'SUSPENDED' ||
      parsed.data.role === 'user')
  ) {
    res.status(400).json({
      error: 'Permanent owner administrator account cannot be demoted or suspended.',
    });
    return;
  }

  const nextAbuse = parsed.data.abuseStatus ?? target.abuse_status;
  const nextActive =
    parsed.data.isActive !== undefined
      ? parsed.data.isActive
        ? 1
        : 0
      : nextAbuse === 'SUSPENDED'
        ? 0
        : 1;
  const nextRole = parsed.data.role ?? target.role;

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE users
     SET abuse_status = ?,
         is_active = ?,
         role = ?,
         updated_at = ?,
         risk_score = CASE WHEN ? = 'CLEAR' THEN 0 ELSE risk_score END
     WHERE id = ?`
  ).run(nextAbuse, nextActive, nextRole, nowIso, nextAbuse, targetUserId);

  if (nextActive === 0 || nextAbuse === 'SUSPENDED' || nextRole !== target.role) {
    revokeAllUserSessions(targetUserId);
  }

  if (parsed.data.subscriptionPlan !== undefined || parsed.data.subscriptionStatus !== undefined) {
    const existingSub = ensureSubscriptionRow(targetUserId);
    const nextPlan = parsed.data.subscriptionPlan ?? (existingSub.plan_id as 'free' | 'monthly' | 'annual');
    const nextSubStatus = parsed.data.subscriptionStatus ?? (nextPlan === 'free' ? 'active' : 'active');
    const nowDate = new Date();

    if (nextPlan !== 'free' && nextSubStatus === 'active') {
      const days = nextPlan === 'annual' ? 365 : 30;
      const endIso = new Date(nowDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(
        `UPDATE subscriptions
         SET plan_id = ?, status = 'active', billing_cycle = ?,
             current_period_start = ?, current_period_end = ?, updated_at = ?
         WHERE user_id = ?`
      ).run(nextPlan, nextPlan, nowIso, endIso, nowIso, targetUserId);
    } else if (nextSubStatus === 'expired' || nextSubStatus === 'cancelled') {
      db.prepare(
        `UPDATE subscriptions
         SET plan_id = 'free', status = ?, billing_cycle = 'free',
             current_period_end = ?, updated_at = ?
         WHERE user_id = ?`
      ).run(nextSubStatus, nowIso, nowIso, targetUserId);
    } else {
      db.prepare(
        `UPDATE subscriptions
         SET plan_id = 'free', status = 'active', billing_cycle = 'free',
             current_period_start = NULL, current_period_end = NULL, updated_at = ?
         WHERE user_id = ?`
      ).run(nowIso, targetUserId);
    }
  }

  if (
    parsed.data.restoreFreeCreditsIfVerified &&
    nextAbuse === 'CLEAR' &&
    (target.email_verified || target.mobile_verified)
  ) {
    db.prepare(
      'UPDATE subscriptions SET free_credits_total = MAX(free_credits_total, ?), updated_at = ? WHERE user_id = ?'
    ).run(FREE_LIFETIME_AI_CREDITS, nowIso, targetUserId);
  }

  const updatedSub = getSubscriptionSnapshot(targetUserId);

  const maskedTarget = target.email
    ? maskIdentifier('email', target.email)
    : target.mobile
      ? maskIdentifier('mobile', target.mobile)
      : target.id.slice(0, 8);

  recordSecurityAudit({
    userId: targetUserId,
    eventType: 'ADMIN_USER_POLICY_UPDATED',
    identifierMasked: maskedTarget,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    success: true,
    detail: `Admin updated status=${nextAbuse}, active=${nextActive}, role=${nextRole}, sub=${updatedSub.planId}/${updatedSub.status}${
      parsed.data.reason ? ` (${parsed.data.reason})` : ''
    }`,
  });

  logStructured('info', 'ADMIN_USER_POLICY_UPDATED', {
    adminId: req.user!.userId,
    targetUserId,
    nextAbuse,
    nextActive,
    nextRole,
    subscriptionPlan: updatedSub.planId,
    subscriptionStatus: updatedSub.status,
  });

  res.json({
    ok: true,
    abuseStatus: nextAbuse,
    isActive: Boolean(nextActive),
    role: nextRole,
    subscriptionPlan: updatedSub.planId,
    subscriptionStatus: updatedSub.status,
  });
});

adminRouter.get('/audit-logs', (_req, res) => {
  const logs = db
    .prepare(
      'SELECT id, user_id, event_type, identifier_masked, ip_address, user_agent, success, detail, created_at FROM security_audit_logs ORDER BY created_at DESC LIMIT 100'
    )
    .all();
  res.json({ logs });
});
