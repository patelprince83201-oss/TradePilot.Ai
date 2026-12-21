import crypto from 'node:crypto';
import { db } from '../db.js';
import { hasCompletedRegistrationAuth } from './ownerIdentity.js';

export type PlanId = 'free' | 'monthly' | 'annual';

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  priceInr: number;
  pricePaise: number;
  durationMonths: number;
  validityLabel: string;
  monthlyEquivalentTotalInr?: number;
  annualSavingsInr?: number;
  annualSavingsPct?: number;
  lifetimeFreeCredits: number;
  fairUseDailyLimit: number | null;
  fairUseCycleLimit: number | null;
  fairUseDisclosure: string;
  maxActiveAlerts: number;
  maxWatchlistSymbols: number;
  maxSavedBacktests: number;
  aiAnalysisEnabled: boolean;
  byokProvidersAllowed: number;
  highlights: string[];
}

export const FREE_LIFETIME_AI_CREDITS = 10;
export const MONTHLY_PRICE_INR = 1999;
export const ANNUAL_PRICE_INR = 23599;
export const ANNUAL_MONTHLY_EQUIVALENT_INR = MONTHLY_PRICE_INR * 12; // 23988
export const ANNUAL_SAVINGS_INR = ANNUAL_MONTHLY_EQUIVALENT_INR - ANNUAL_PRICE_INR; // 389

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'free',
    name: 'Free Plan',
    priceInr: 0,
    pricePaise: 0,
    durationMonths: 0,
    validityLabel: 'Lifetime 10 AI Credits',
    lifetimeFreeCredits: FREE_LIFETIME_AI_CREDITS,
    fairUseDailyLimit: null,
    fairUseCycleLimit: null,
    fairUseDisclosure:
      'Includes exactly 10 lifetime free AI analyses per verified account (no daily or monthly reset). Failed analyses never deduct credits.',
    maxActiveAlerts: 5,
    maxWatchlistSymbols: 8,
    maxSavedBacktests: 10,
    aiAnalysisEnabled: true,
    byokProvidersAllowed: 2,
    highlights: [
      '10 lifetime AI market analyses upon account verification',
      'Full TradingView candlestick chart + core drawing tools',
      'Live authorized crypto & BYOK Indian market feeds',
      'Up to 5 active price alerts & 10 saved backtests',
      'Paper Trading Desk (₹10L INR + $25K USD virtual capital)',
    ],
  },
  {
    id: 'monthly',
    name: 'Monthly Premium',
    priceInr: MONTHLY_PRICE_INR,
    pricePaise: MONTHLY_PRICE_INR * 100,
    durationMonths: 1,
    validityLabel: '1 Month',
    lifetimeFreeCredits: 0,
    fairUseDailyLimit: null,
    fairUseCycleLimit: null,
    fairUseDisclosure:
      'Unlimited AI analysis during your active 1-Month Monthly Premium subscription. Valid for 1 Month from payment verification.',
    maxActiveAlerts: 100,
    maxWatchlistSymbols: 50,
    maxSavedBacktests: 500,
    aiAnalysisEnabled: true,
    byokProvidersAllowed: 5,
    highlights: [
      'AI Analysis: Unlimited during active 1-Month subscription',
      'Price: ₹1,999 for 1 Month with verified Razorpay billing & invoice',
      'Multi-timeframe AI analysis + TP1 / TP2 / SL & Risk/Reward boxes',
      'All 15+ chart drawing tools, technical indicators & saved layouts',
      'Full Market Scanner, News Intelligence, Backtesting, Alerts, Journal & Paper Trading',
    ],
  },
  {
    id: 'annual',
    name: 'Yearly Premium',
    priceInr: ANNUAL_PRICE_INR,
    pricePaise: ANNUAL_PRICE_INR * 100,
    durationMonths: 12,
    validityLabel: '12 Months',
    monthlyEquivalentTotalInr: ANNUAL_MONTHLY_EQUIVALENT_INR,
    annualSavingsInr: ANNUAL_SAVINGS_INR,
    annualSavingsPct: Number(((ANNUAL_SAVINGS_INR / ANNUAL_MONTHLY_EQUIVALENT_INR) * 100).toFixed(2)),
    lifetimeFreeCredits: 0,
    fairUseDailyLimit: null,
    fairUseCycleLimit: null,
    fairUseDisclosure:
      'Unlimited AI analysis during your active 12-Month Yearly Premium subscription (₹23,599/year).',
    maxActiveAlerts: 250,
    maxWatchlistSymbols: 100,
    maxSavedBacktests: 2000,
    aiAnalysisEnabled: true,
    byokProvidersAllowed: 5,
    highlights: [
      'AI Analysis: Unlimited during active 12-Month subscription',
      `₹23,599 for 12 Months — save ₹${ANNUAL_SAVINGS_INR.toLocaleString('en-IN')} vs 12 monthly payments (₹${ANNUAL_MONTHLY_EQUIVALENT_INR.toLocaleString('en-IN')})`,
      'Multi-timeframe AI analysis + TP1 / TP2 / SL & Risk/Reward boxes',
      'All supported chart tools, indicators & persistent chart layouts',
      'Full Market Scanner, News Intelligence, Backtesting, Alerts (250), Journal & Paper Trading',
    ],
  },
];

export function normalizePlanId(planId: string | null | undefined): PlanId {
  if (planId === 'monthly' || planId === 'pro') return 'monthly';
  if (planId === 'annual' || planId === 'institutional') return 'annual';
  return 'free';
}

export function getPlanById(planId: string): SubscriptionPlan {
  const normalized = normalizePlanId(planId);
  return SUBSCRIPTION_PLANS.find((p) => p.id === normalized) || SUBSCRIPTION_PLANS[0];
}

export interface CreditUsageSnapshot {
  mode: 'LIFETIME_FREE' | 'PAID_UNLIMITED' | 'EXHAUSTED_FREE' | 'ADMIN_UNLIMITED';
  isUnlimited: boolean;
  subscriptionRequired: boolean;
  freeTotal: number;
  freeUsed: number;
  freeRemaining: number;
  paidDailyUsed: number;
  paidDailyLimit: number | null;
  paidCycleUsed: number;
  paidCycleLimit: number | null;
  canRunAnalysis: boolean;
  blockedReason: string | null;
}

export interface SubscriptionSnapshot {
  planId: PlanId;
  plan: SubscriptionPlan;
  status: string;
  billingCycle: string;
  isSimulatedBilling: boolean;
  isPaidActive: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  daysRemaining: number | null;
  autoRenew: boolean;
  lastPaymentId: string | null;
  credits: CreditUsageSnapshot;
}

interface SubRow {
  user_id: string;
  plan_id: string;
  status: string;
  billing_cycle: string;
  is_simulated_billing: number;
  current_period_start: string | null;
  current_period_end: string | null;
  auto_renew: number;
  last_payment_id: string | null;
  free_credits_total: number;
  free_credits_used: number;
  paid_cycle_analyses_used: number;
  paid_cycle_reset_at: string | null;
  paid_daily_analyses_used: number;
  paid_daily_reset_date: string | null;
  updated_at: string;
}

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(from: Date, days: number): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function ensureSubscriptionRow(userId: string): SubRow {
  const existing = db
    .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
    .get(userId) as SubRow | undefined;

  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO subscriptions (
       user_id, plan_id, status, billing_cycle, is_simulated_billing,
       free_credits_total, free_credits_used, updated_at
     ) VALUES (?, 'free', 'active', 'free', 0, ?, 0, ?)`
  ).run(userId, FREE_LIFETIME_AI_CREDITS, now);

  return db.prepare('SELECT * FROM subscriptions WHERE user_id = ?').get(userId) as unknown as SubRow;
}

export function getSubscriptionSnapshot(userId: string): SubscriptionSnapshot {
  const row = ensureSubscriptionRow(userId);
  const now = new Date();
  const nowMs = now.getTime();
  const normalizedPlanId = normalizePlanId(row.plan_id);
  let effectivePlanId: PlanId = normalizedPlanId;
  let effectiveStatus = row.status;

  // Check expiration for paid subscriptions
  if (normalizedPlanId !== 'free' && row.status === 'active') {
    const endMs = row.current_period_end ? Date.parse(row.current_period_end) : 0;
    if (!Number.isFinite(endMs) || endMs <= nowMs) {
      effectiveStatus = 'expired';
      effectivePlanId = 'free';
      db.prepare(
        `UPDATE subscriptions
         SET plan_id = 'free', status = 'expired', billing_cycle = 'free', updated_at = ?
         WHERE user_id = ?`
      ).run(now.toISOString(), userId);
    }
  } else if (row.status === 'refunded' || row.status === 'cancelled' || row.status === 'expired') {
    effectivePlanId = 'free';
  }

  // Refresh fair-use counters if daily or 30-day cycle rolled over
  let dailyUsed = Number(row.paid_daily_analyses_used || 0);
  let cycleUsed = Number(row.paid_cycle_analyses_used || 0);
  const todayStr = getTodayUtcDate();
  const isPaidActive = effectivePlanId !== 'free' && effectiveStatus === 'active';

  if (isPaidActive) {
    let needsResetSave = false;
    let nextDailyDate = row.paid_daily_reset_date;
    let nextCycleReset = row.paid_cycle_reset_at;

    if (nextDailyDate !== todayStr) {
      dailyUsed = 0;
      nextDailyDate = todayStr;
      needsResetSave = true;
    }

    const cycleResetMs = nextCycleReset ? Date.parse(nextCycleReset) : 0;
    if (!Number.isFinite(cycleResetMs) || cycleResetMs <= nowMs) {
      cycleUsed = 0;
      nextCycleReset = addDaysIso(now, 30);
      needsResetSave = true;
    }

    if (needsResetSave) {
      db.prepare(
        `UPDATE subscriptions
         SET paid_daily_analyses_used = ?,
             paid_daily_reset_date = ?,
             paid_cycle_analyses_used = ?,
             paid_cycle_reset_at = ?,
             updated_at = ?
         WHERE user_id = ?`
      ).run(dailyUsed, nextDailyDate, cycleUsed, nextCycleReset, now.toISOString(), userId);
    }
  }

  const plan = getPlanById(effectivePlanId);
  const freeTotal = Number(row.free_credits_total ?? FREE_LIFETIME_AI_CREDITS);
  const freeUsed = Math.max(0, Number(row.free_credits_used ?? 0));
  const freeRemaining = Math.max(0, freeTotal - freeUsed);

  let daysRemaining: number | null = null;
  if (isPaidActive && row.current_period_end) {
    const endMs = Date.parse(row.current_period_end);
    if (Number.isFinite(endMs)) {
      daysRemaining = Math.max(0, Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000)));
    }
  }

  const userRow = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
    | { role: string }
    | undefined;
  const isAdmin = userRow?.role === 'admin';

  let canRunAnalysis = false;
  let blockedReason: string | null = null;
  let mode: CreditUsageSnapshot['mode'] = 'LIFETIME_FREE';
  let subscriptionRequired = false;

  if (isAdmin) {
    mode = 'ADMIN_UNLIMITED';
    canRunAnalysis = true;
    subscriptionRequired = false;
  } else if (isPaidActive) {
    mode = 'PAID_UNLIMITED';
    canRunAnalysis = true;
    subscriptionRequired = false;
  } else if (freeRemaining > 0) {
    mode = 'LIFETIME_FREE';
    canRunAnalysis = true;
  } else {
    mode = 'EXHAUSTED_FREE';
    subscriptionRequired = true;
    blockedReason =
      'All 10 lifetime free AI analyses have been used. Purchase Monthly Premium (₹1,999) or Yearly Premium (₹23,599) to continue AI analysis.';
  }

  return {
    planId: effectivePlanId,
    plan,
    status: effectiveStatus,
    billingCycle: effectivePlanId === 'free' ? 'free' : effectivePlanId,
    isSimulatedBilling: Boolean(row.is_simulated_billing),
    isPaidActive,
    currentPeriodStart: row.current_period_start,
    currentPeriodEnd: row.current_period_end,
    daysRemaining,
    autoRenew: Boolean(row.auto_renew),
    lastPaymentId: row.last_payment_id,
    credits: {
      mode,
      isUnlimited: isAdmin || isPaidActive,
      subscriptionRequired,
      freeTotal,
      freeUsed,
      freeRemaining,
      paidDailyUsed: dailyUsed,
      paidDailyLimit: null,
      paidCycleUsed: cycleUsed,
      paidCycleLimit: null,
      canRunAnalysis,
      blockedReason,
    },
  };
}

export class AnalysisQuotaError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface CreditReservation {
  ledgerId: string;
  chargeType: 'FREE_LIFETIME_CREDIT' | 'PAID_UNLIMITED' | 'ADMIN_UNLIMITED';
  alreadyCompleted: boolean;
}

/**
 * Atomically reserves 1 AI analysis credit before running quantitative/LLM inference.
 * Guarantees:
 * - Role-based ADMIN users receive unlimited access with zero credit deduction and no subscription required
 * - Unverified non-admin accounts cannot consume credits
 * - Duplicate clicks/retries sharing `idempotencyKey` never deduct twice
 * - Concurrent calls cannot exceed 10 lifetime free credits
 */
export function reserveAnalysisCredit(params: {
  userId: string;
  symbol: string;
  timeframe: string;
  idempotencyKey: string;
}): CreditReservation {
  const { userId, symbol, timeframe, idempotencyKey } = params;

  const user = db
    .prepare(
      'SELECT role, email_verified, mobile_verified, authentication_methods, is_active, abuse_status FROM users WHERE id = ?'
    )
    .get(userId) as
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
    throw new AnalysisQuotaError(403, 'ACCOUNT_INACTIVE', 'Account is inactive or suspended.');
  }
  const isAdmin = user.role === 'admin';
  if (!isAdmin && !hasCompletedRegistrationAuth(user)) {
    throw new AnalysisQuotaError(
      403,
      'ACCOUNT_UNVERIFIED',
      'Verify your email or mobile OTP to unlock your 10 lifetime free AI analyses.'
    );
  }

  // Ensure row & refresh expirations/daily windows before locking transaction
  const snapshot = getSubscriptionSnapshot(userId);
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const existingLedger = db
      .prepare(
        'SELECT id, charge_type, status FROM ai_analysis_credits_log WHERE user_id = ? AND idempotency_key = ?'
      )
      .get(userId, idempotencyKey) as
      | { id: string; charge_type: 'FREE_LIFETIME_CREDIT' | 'PAID_UNLIMITED' | 'ADMIN_UNLIMITED'; status: string }
      | undefined;

    if (existingLedger) {
      if (existingLedger.status === 'COMPLETED') {
        db.exec('COMMIT');
        return {
          ledgerId: existingLedger.id,
          chargeType: existingLedger.charge_type,
          alreadyCompleted: true,
        };
      }
      if (existingLedger.status === 'RESERVED') {
        db.exec('ROLLBACK');
        throw new AnalysisQuotaError(
          409,
          'DUPLICATE_IN_FLIGHT',
          'This AI analysis request is already running. Duplicate deduction prevented.'
        );
      }
      // If previously RELEASED_ON_FAILURE, allow retrying with a new reservation status
      db.prepare('DELETE FROM ai_analysis_credits_log WHERE id = ?').run(existingLedger.id);
    }

    const ledgerId = crypto.randomUUID();
    let chargeType: 'FREE_LIFETIME_CREDIT' | 'PAID_UNLIMITED' | 'ADMIN_UNLIMITED';

    if (isAdmin) {
      chargeType = 'ADMIN_UNLIMITED';
    } else if (snapshot.isPaidActive) {
      db.prepare(
        `UPDATE subscriptions
         SET paid_daily_analyses_used = paid_daily_analyses_used + 1,
             paid_cycle_analyses_used = paid_cycle_analyses_used + 1,
             updated_at = ?
         WHERE user_id = ?
           AND status = 'active'`
      ).run(nowIso, userId);
      chargeType = 'PAID_UNLIMITED';
    } else {
      const upd = db
        .prepare(
          `UPDATE subscriptions
           SET free_credits_used = free_credits_used + 1,
               updated_at = ?
           WHERE user_id = ?
             AND free_credits_used < free_credits_total`
        )
        .run(nowIso, userId);

      if (upd.changes === 0) {
        db.exec('ROLLBACK');
        if (snapshot.credits.freeTotal === 0) {
          throw new AnalysisQuotaError(
            403,
            'CREDITS_HELD_FOR_REVIEW',
            'Free trial credits are held on this account due to flagged signup abuse signals. Contact admin support or upgrade to a verified paid plan.'
          );
        }
        throw new AnalysisQuotaError(
          402,
          'FREE_CREDITS_EXHAUSTED',
          'All 10 lifetime free AI analyses have been used. Subscribe to Monthly (₹1,999) or Annual (₹23,599) to continue.'
        );
      }
      chargeType = 'FREE_LIFETIME_CREDIT';
    }

    db.prepare(
      `INSERT INTO ai_analysis_credits_log (
         id, user_id, idempotency_key, symbol, timeframe, charge_type, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'RESERVED', ?, ?)`
    ).run(ledgerId, userId, idempotencyKey, symbol, timeframe, chargeType, nowIso, nowIso);

    db.exec('COMMIT');
    return { ledgerId, chargeType, alreadyCompleted: false };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back
    }
    throw err;
  }
}

export function finalizeAnalysisCredit(userId: string, ledgerId: string): void {
  db.prepare(
    `UPDATE ai_analysis_credits_log
     SET status = 'COMPLETED', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'RESERVED'`
  ).run(new Date().toISOString(), ledgerId, userId);
}

/**
 * Releases a reserved credit if analysis fails (stale/insufficient data or error),
 * guaranteeing failed analyses never consume credits.
 */
export function releaseAnalysisCreditOnFailure(userId: string, ledgerId: string): void {
  const nowIso = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        "SELECT charge_type FROM ai_analysis_credits_log WHERE id = ? AND user_id = ? AND status = 'RESERVED'"
      )
      .get(ledgerId, userId) as
      | { charge_type: 'FREE_LIFETIME_CREDIT' | 'PAID_UNLIMITED' | 'PAID_FAIR_USE' | 'ADMIN_UNLIMITED' }
      | undefined;

    if (!row) {
      db.exec('COMMIT');
      return;
    }

    const upd = db
      .prepare(
        "UPDATE ai_analysis_credits_log SET status = 'RELEASED_ON_FAILURE', updated_at = ? WHERE id = ? AND status = 'RESERVED'"
      )
      .run(nowIso, ledgerId);

    if (upd.changes > 0 && row.charge_type !== 'ADMIN_UNLIMITED') {
      if (row.charge_type === 'FREE_LIFETIME_CREDIT') {
        db.prepare(
          'UPDATE subscriptions SET free_credits_used = MAX(0, free_credits_used - 1), updated_at = ? WHERE user_id = ?'
        ).run(nowIso, userId);
      } else {
        db.prepare(
          `UPDATE subscriptions
           SET paid_daily_analyses_used = MAX(0, paid_daily_analyses_used - 1),
               paid_cycle_analyses_used = MAX(0, paid_cycle_analyses_used - 1),
               updated_at = ?
           WHERE user_id = ?`
        ).run(nowIso, userId);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }
}
