import type { NextFunction, Request, Response } from 'express';
import {
  config,
  getLiveEmailDeliveryConfig,
  isValidResendApiKeyFormat,
  isWebsiteOtpPreviewEnabled,
} from '../config.js';
import { db } from '../db.js';
import { validateResendSender, validateSmtpSender } from './authService.js';

const SENSITIVE_KEY_PATTERN =
  /password|otp|token|secret|signature|authorization|cookie|api_?key|card|cvv|expiry/i;

export function redactSensitiveFields(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveFields(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactSensitiveFields(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else if (config.nodeEnv !== 'test') {
    console.log(line);
  }
}

export function validateSecurityEnvironment(): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  const {
    rawEmailProvider,
    emailProvider,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    resendApiKey,
    emailFrom,
  } = getLiveEmailDeliveryConfig();
  const allowedProviderInputs = new Set(['', 'auto', 'smtp', 'gmail', 'nodemailer', 'resend']);
  const isProd = process.env.NODE_ENV === 'production' || config.nodeEnv === 'production';

  if (rawEmailProvider && !allowedProviderInputs.has(rawEmailProvider)) {
    const providerErr = `Unsupported EMAIL_PROVIDER="${rawEmailProvider}". Use "smtp" (Gmail SMTP) or "resend".`;
    if (isProd) errors.push(providerErr);
    else warnings.push(providerErr);
  }

  const smtpSenderValidation = validateSmtpSender(emailFrom, smtpUser);
  const resendSenderValidation = emailProvider === 'resend' ? validateResendSender(emailFrom) : null;
  const resendKeyValid = isValidResendApiKeyFormat(resendApiKey);

  if (isProd) {
    if (!config.security.enforceHttps) {
      errors.push('ENFORCE_HTTPS must be enabled in production.');
    }
    if (!config.clientOrigin.startsWith('https://')) {
      warnings.push('CLIENT_ORIGIN is not using https:// in production.');
    }
    if (config.authDelivery.allowDevOtpPreview) {
      errors.push('ALLOW_DEV_OTP_PREVIEW cannot be enabled in production.');
    }
    if (config.authDelivery.mobileOtpDemoMode) {
      errors.push('MOBILE_OTP_DEMO_MODE cannot be enabled in production.');
    }
    if (config.razorpay.allowDevSandbox) {
      errors.push('ALLOW_DEV_PAYMENT_SANDBOX cannot be enabled in production.');
    }

    if (emailProvider === 'smtp') {
      if (!smtpHost) {
        errors.push('SMTP_HOST must be set (e.g. SMTP_HOST=smtp.gmail.com) when EMAIL_PROVIDER=smtp.');
      }
      if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
        errors.push('SMTP_PORT must be a valid port (e.g. 587) when EMAIL_PROVIDER=smtp.');
      }
      if (!smtpUser) {
        errors.push('SMTP_USER (your Gmail address) is required in production when EMAIL_PROVIDER=smtp.');
      }
      if (!smtpPass) {
        errors.push('SMTP_PASS (your Google App Password) is required in production when EMAIL_PROVIDER=smtp.');
      }
      if (!smtpSenderValidation.valid) {
        errors.push(smtpSenderValidation.error);
      }
    } else {
      if (!resendKeyValid) {
        errors.push(
          'RESEND_API_KEY must be configured with a valid Resend key (starting with re_) when EMAIL_PROVIDER=resend.'
        );
      }
      if (resendSenderValidation && !resendSenderValidation.valid) {
        errors.push(resendSenderValidation.error);
      }
    }

    if (!config.razorpay.keyId || !config.razorpay.keySecret) {
      warnings.push('Razorpay live merchant keys are not set.');
    }
  } else {
    if (!config.security.enforceHttps) {
      warnings.push('HTTPS enforcement disabled in local development mode (auto-enabled in production).');
    }
    if (emailProvider === 'smtp') {
      if (!smtpUser || !smtpPass) {
        warnings.push(
          isWebsiteOtpPreviewEnabled()
            ? 'Gmail SMTP credentials (SMTP_USER / SMTP_PASS) are not configured. Live email delivery is inactive; using Development Website OTP Preview mode locally (set SMTP_USER & SMTP_PASS for real Gmail OTP).'
            : 'Gmail SMTP credentials (SMTP_USER / SMTP_PASS) are not set; email OTP delivery is unavailable until configured.'
        );
      } else if (!smtpSenderValidation.valid) {
        warnings.push(smtpSenderValidation.error);
      }
    } else {
      if (!resendKeyValid) {
        warnings.push('RESEND_API_KEY is not set; email OTP requires RESEND_API_KEY when EMAIL_PROVIDER=resend.');
      } else if (resendSenderValidation && !resendSenderValidation.valid) {
        warnings.push(resendSenderValidation.error);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const protoHeader = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return protoHeader === 'https';
}

export function httpsEnforcementMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!config.security.enforceHttps || isRequestHttps(req)) {
    next();
    return;
  }

  logStructured('warn', 'INSECURE_HTTP_REJECTED', {
    method: req.method,
    path: req.path,
  });

  if (req.path.startsWith('/api')) {
    res.status(403).json({
      error: 'HTTPS is required in production. Please retry over TLS (https://).',
      code: 'HTTPS_REQUIRED',
    });
    return;
  }

  const host = req.headers.host;
  if (host && (req.method === 'GET' || req.method === 'HEAD')) {
    res.redirect(301, `https://${host}${req.originalUrl}`);
    return;
  }

  res.status(403).json({ error: 'HTTPS required.' });
}

interface TelemetryState {
  startedAt: string;
  totalRequests: number;
  status2xx3xx: number;
  status4xx: number;
  status5xx: number;
  rateLimited429: number;
  authBlocked401_403_423: number;
  recentEvents: Array<{ ts: string; method: string; path: string; status: number; durationMs: number }>;
}

const telemetry: TelemetryState = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  status2xx3xx: 0,
  status4xx: 0,
  status5xx: 0,
  rateLimited429: 0,
  authBlocked401_403_423: 0,
  recentEvents: [],
};

export function telemetryMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const status = res.statusCode;
    telemetry.totalRequests += 1;
    if (status >= 500) {
      telemetry.status5xx += 1;
    } else if (status >= 400) {
      telemetry.status4xx += 1;
      if (status === 429) telemetry.rateLimited429 += 1;
      if (status === 401 || status === 403 || status === 423) {
        telemetry.authBlocked401_403_423 += 1;
      }
    } else {
      telemetry.status2xx3xx += 1;
    }

    if (status >= 400) {
      telemetry.recentEvents.unshift({
        ts: new Date().toISOString(),
        method: req.method,
        path: req.path,
        status,
        durationMs,
      });
      if (telemetry.recentEvents.length > 25) {
        telemetry.recentEvents.length = 25;
      }
    }
  });
  next();
}

export function getMonitoringSnapshot() {
  const oneDayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();

  const userStats = db
    .prepare(
      `SELECT
         COUNT(*) as total_users,
         SUM(CASE WHEN is_active = 1 AND abuse_status != 'SUSPENDED' THEN 1 ELSE 0 END) as active_users,
         SUM(CASE WHEN email_verified = 1 OR mobile_verified = 1 THEN 1 ELSE 0 END) as verified_users,
         SUM(CASE WHEN abuse_status = 'FLAGGED' THEN 1 ELSE 0 END) as flagged_users,
         SUM(CASE WHEN is_active = 0 OR abuse_status = 'SUSPENDED' THEN 1 ELSE 0 END) as suspended_users,
         SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) as admin_users
       FROM users`
    )
    .get() as Record<string, number>;

  const subStats = db
    .prepare(
      `SELECT
         SUM(CASE WHEN u.role != 'admin' AND s.plan_id IN ('monthly', 'annual') AND s.status = 'active' AND s.current_period_end > ? THEN 1 ELSE 0 END) as premium_users,
         SUM(CASE WHEN u.role != 'admin' AND s.plan_id = 'monthly' AND s.status = 'active' AND s.current_period_end > ? THEN 1 ELSE 0 END) as monthly_active,
         SUM(CASE WHEN u.role != 'admin' AND s.plan_id = 'annual' AND s.status = 'active' AND s.current_period_end > ? THEN 1 ELSE 0 END) as yearly_active,
         SUM(CASE WHEN u.role != 'admin' AND s.status = 'expired' THEN 1 ELSE 0 END) as expired_users
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id`
    )
    .get(nowIso, nowIso, nowIso) as Record<string, number>;

  const revenueStats = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'captured' THEN amount_paise ELSE 0 END), 0) as total_paise,
         COALESCE(SUM(CASE WHEN status = 'captured' AND plan_id = 'monthly' THEN amount_paise ELSE 0 END), 0) as monthly_paise,
         COALESCE(SUM(CASE WHEN status = 'captured' AND plan_id = 'annual' THEN amount_paise ELSE 0 END), 0) as yearly_paise,
         COUNT(CASE WHEN status = 'captured' THEN 1 END) as captured_orders
       FROM payment_orders`
    )
    .get() as Record<string, number>;

  const creditAiStats = db
    .prepare(
      `SELECT
         COUNT(*) as total_ledger,
         SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_count,
         SUM(CASE WHEN status = 'RELEASED_ON_FAILURE' THEN 1 ELSE 0 END) as released_count
       FROM ai_analysis_credits_log`
    )
    .get() as Record<string, number>;

  const eventAiStats = db
    .prepare(
      `SELECT
         COUNT(*) as total_events,
         SUM(CASE WHEN outcome = 'SUCCESS' THEN 1 ELSE 0 END) as success_events,
         SUM(CASE WHEN outcome = 'FAILED' THEN 1 ELSE 0 END) as failed_events
       FROM ai_analysis_events`
    )
    .get() as Record<string, number>;

  const recentRegistrations = (
    db
      .prepare(
        `SELECT u.id, u.name, u.email, u.mobile, u.role, u.is_active, u.created_at,
                COALESCE(s.plan_id, 'free') as plan_id, COALESCE(s.status, 'active') as sub_status
         FROM users u
         LEFT JOIN subscriptions s ON s.user_id = u.id
         ORDER BY u.created_at DESC
         LIMIT 10`
      )
      .all() as Array<{
      id: string;
      name: string;
      email: string | null;
      mobile: string | null;
      role: string;
      is_active: number;
      created_at: string;
      plan_id: string;
      sub_status: string;
    }>
  ).map((r) => ({
    id: r.id,
    name: r.name,
    contactMasked: r.email
      ? r.email.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => `${a}${b.length ? '***' : ''}${c}`)
      : r.mobile
        ? `${r.mobile.slice(0, 3)}••••${r.mobile.slice(-4)}`
        : '—',
    role: r.role,
    isActive: Boolean(r.is_active),
    planId: r.plan_id,
    subscriptionStatus: r.sub_status,
    createdAt: r.created_at,
  }));

  const recentAiActivity = db
    .prepare(
      `SELECT e.id, e.symbol, e.timeframe, e.outcome, e.error_code, e.created_at, u.name as user_name, u.role as user_role
       FROM ai_analysis_events e
       LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.created_at DESC
       LIMIT 15`
    )
    .all() as Array<{
    id: string;
    symbol: string;
    timeframe: string;
    outcome: string;
    error_code: string | null;
    created_at: string;
    user_name: string | null;
    user_role: string | null;
  }>;

  const activeSessions = db
    .prepare('SELECT COUNT(*) as cnt FROM user_sessions WHERE revoked_at IS NULL AND expires_at > ?')
    .get(nowIso) as { cnt: number };

  const openIncidents = db
    .prepare("SELECT COUNT(*) as cnt FROM security_incidents WHERE status = 'OPEN'")
    .get() as { cnt: number };

  const events24h = db
    .prepare('SELECT COUNT(*) as cnt FROM security_audit_logs WHERE created_at >= ?')
    .get(oneDayAgoIso) as { cnt: number };

  const totalUsers = Number(userStats?.total_users || 0);
  const activeUsers = Number(userStats?.active_users || 0);
  const adminUsers = Number(userStats?.admin_users || 0);
  const premiumUsers = Number(subStats?.premium_users || 0);
  const freeUsers = Math.max(0, totalUsers - adminUsers - premiumUsers);
  const successfulAnalyses = Math.max(
    Number(creditAiStats?.completed_count || 0),
    Number(eventAiStats?.success_events || 0)
  );
  const failedAnalyses = Math.max(
    Number(creditAiStats?.released_count || 0),
    Number(eventAiStats?.failed_events || 0)
  );
  const totalAiRequests = Math.max(
    Number(eventAiStats?.total_events || 0),
    successfulAnalyses + failedAnalyses
  );

  const mem = process.memoryUsage();
  const envValidation = validateSecurityEnvironment();

  return {
    startedAt: telemetry.startedAt,
    uptimeSeconds: Math.round(process.uptime()),
    nodeEnv: config.nodeEnv,
    httpsEnforced: config.security.enforceHttps,
    envSecurityCheck: envValidation,
    overview: {
      totalRegisteredUsers: totalUsers,
      totalActiveUsers: activeUsers,
      totalPremiumUsers: premiumUsers,
      totalFreeUsers: freeUsers,
      totalAiAnalysesGenerated: successfulAnalyses,
      totalSubscriptionRevenueInr: Math.round(Number(revenueStats?.total_paise || 0) / 100),
      monthlySubscriptionRevenueInr: Math.round(Number(revenueStats?.monthly_paise || 0) / 100),
      yearlySubscriptionRevenueInr: Math.round(Number(revenueStats?.yearly_paise || 0) / 100),
      capturedOrdersCount: Number(revenueStats?.captured_orders || 0),
    },
    aiMonitoring: {
      totalAiAnalysisRequests: totalAiRequests,
      successfulAnalyses,
      failedAnalyses,
      subscriptionStats: {
        monthlyActive: Number(subStats?.monthly_active || 0),
        yearlyActive: Number(subStats?.yearly_active || 0),
        freeUsers,
        expiredUsers: Number(subStats?.expired_users || 0),
      },
      recentRegistrations,
      recentAiActivity: recentAiActivity.map((a) => ({
        id: a.id,
        symbol: a.symbol,
        timeframe: a.timeframe,
        outcome: a.outcome,
        errorCode: a.error_code,
        userName: a.user_name || 'User',
        userRole: a.user_role || 'user',
        createdAt: a.created_at,
      })),
    },
    traffic: {
      totalRequests: telemetry.totalRequests,
      status2xx3xx: telemetry.status2xx3xx,
      status4xx: telemetry.status4xx,
      status5xx: telemetry.status5xx,
      rateLimited429: telemetry.rateLimited429,
      authBlocked401_403_423: telemetry.authBlocked401_403_423,
      recentErrorResponses: telemetry.recentEvents,
    },
    databaseSecurity: {
      totalUsers,
      verifiedUsers: Number(userStats?.verified_users || 0),
      flaggedAccounts: Number(userStats?.flagged_users || 0),
      suspendedAccounts: Number(userStats?.suspended_users || 0),
      adminUsers,
      activeSessions: Number(activeSessions?.cnt || 0),
      openAbuseIncidents: Number(openIncidents?.cnt || 0),
      auditEvents24h: Number(events24h?.cnt || 0),
    },
    memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
  };
}
