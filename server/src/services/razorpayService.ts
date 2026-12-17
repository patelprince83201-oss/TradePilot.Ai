import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db.js';
import { evaluateAccountAbuseEscalation } from './abuseService.js';
import { recordSecurityAudit } from './authService.js';
import { getPlanById, type PlanId } from './subscriptions.js';

export function isRazorpayLiveConfigured(): boolean {
  return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}

export function getBillingGatewayStatus(): {
  gatewayMode: 'RAZORPAY_CONFIGURED' | 'SANDBOX_SIMULATOR' | 'UNCONFIGURED';
  keyId: string | null;
  webhookConfigured: boolean;
  notice: string;
} {
  if (isRazorpayLiveConfigured()) {
    const isTestKey = config.razorpay.keyId.startsWith('rzp_test_');
    return {
      gatewayMode: 'RAZORPAY_CONFIGURED',
      keyId: config.razorpay.keyId,
      webhookConfigured: Boolean(config.razorpay.webhookSecret),
      notice: isTestKey
        ? 'Razorpay Test Mode keys connected. Orders, signature checks, and webhooks run against Razorpay API.'
        : 'Razorpay Live Mode configured. All orders, HMAC signatures, and webhooks are verified on the backend.',
    };
  }
  if (config.razorpay.allowDevSandbox) {
    return {
      gatewayMode: 'SANDBOX_SIMULATOR',
      keyId: null,
      webhookConfigured: false,
      notice:
        'Razorpay merchant keys (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured. Running in signed Sandbox Test Mode with zero real charges — test paid, pending, failed, and refunded flows safely.',
    };
  }
  return {
    gatewayMode: 'UNCONFIGURED',
    keyId: null,
    webhookConfigured: false,
    notice: 'Razorpay merchant keys are required in production to accept subscription payments.',
  };
}

export function addCalendarMonthsIso(from: Date, months: number): string {
  const next = new Date(from.getTime());
  const originalDay = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + months);
  // Clamp month-end overflow cleanly (e.g., Jan 31 + 1m -> Feb 28/29)
  if (next.getUTCDate() < originalDay) {
    next.setUTCDate(0);
  }
  return next.toISOString();
}

export function computeRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  secret: string
): string {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  isSandbox: boolean;
}): boolean {
  const secret = params.isSandbox ? config.sessionSecret : config.razorpay.keySecret;
  if (!secret || !params.signature) return false;
  const expected = computeRazorpayPaymentSignature(params.orderId, params.paymentId, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function computeRazorpayWebhookSignature(rawBody: Buffer | string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  headerSignature: string | undefined,
  allowSandboxSecret = false
): boolean {
  if (!headerSignature || rawBody.length === 0) return false;
  const candidates: string[] = [];
  if (config.razorpay.webhookSecret) candidates.push(config.razorpay.webhookSecret);
  if (allowSandboxSecret && config.razorpay.allowDevSandbox) candidates.push(config.sessionSecret);

  const sigBuf = Buffer.from(headerSignature.trim(), 'utf8');
  return candidates.some((secret) => {
    const expected = computeRazorpayWebhookSignature(rawBody, secret);
    const expBuf = Buffer.from(expected, 'utf8');
    return expBuf.length === sigBuf.length && crypto.timingSafeEqual(expBuf, sigBuf);
  });
}

function sanitizePaymentMethod(rawMethod: unknown): string {
  const allowed = new Set(['upi', 'card', 'netbanking', 'wallet', 'emi', 'sandbox']);
  const normalized = typeof rawMethod === 'string' ? rawMethod.trim().toLowerCase() : '';
  return allowed.has(normalized) ? normalized : 'unknown';
}

function generateInvoiceNumber(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TP-INV-${y}${m}-${suffix}`;
}

export interface CreatedPaymentOrder {
  orderId: string;
  razorpayOrderId: string;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  planId: PlanId;
  planName: string;
  validityLabel: string;
  isSandbox: boolean;
  keyId: string | null;
  prefill: {
    name: string;
    email?: string;
    contact?: string;
  };
}

export async function createSubscriptionOrder(params: {
  userId: string;
  planId: 'monthly' | 'annual';
}): Promise<CreatedPaymentOrder> {
  const plan = getPlanById(params.planId);
  if (plan.id === 'free' || plan.pricePaise <= 0) {
    throw new Error('Only paid plans require a payment order.');
  }

  const user = db
    .prepare('SELECT id, name, email, mobile FROM users WHERE id = ?')
    .get(params.userId) as
    | { id: string; name: string; email: string | null; mobile: string | null }
    | undefined;
  if (!user) {
    throw new Error('User not found.');
  }

  const internalId = crypto.randomUUID();
  const now = new Date().toISOString();
  let razorpayOrderId: string;
  let isSandbox = false;

  if (isRazorpayLiveConfigured()) {
    const authHeader = Buffer.from(
      `${config.razorpay.keyId}:${config.razorpay.keySecret}`
    ).toString('base64');
    const receipt = `tp_${plan.id}_${Date.now()}_${internalId.slice(0, 6)}`;
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: plan.pricePaise,
        currency: 'INR',
        receipt,
        notes: {
          userId: params.userId,
          planId: plan.id,
          durationMonths: String(plan.durationMonths),
        },
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Razorpay order creation failed (${resp.status}): ${errText.slice(0, 180)}`);
    }
    const rzpOrder = (await resp.json()) as { id: string; amount: number; currency: string };
    razorpayOrderId = rzpOrder.id;
  } else if (config.razorpay.allowDevSandbox) {
    isSandbox = true;
    razorpayOrderId = `order_sbx_${crypto.randomBytes(8).toString('hex')}`;
  } else {
    throw new Error('Razorpay payment gateway is not configured on this server.');
  }

  db.prepare(
    `INSERT INTO payment_orders (
       id, user_id, plan_id, billing_cycle, amount_paise, currency, status,
       razorpay_order_id, is_sandbox, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'INR', 'created', ?, ?, ?, ?)`
  ).run(
    internalId,
    params.userId,
    plan.id,
    plan.id,
    plan.pricePaise,
    razorpayOrderId,
    isSandbox ? 1 : 0,
    now,
    now
  );

  return {
    orderId: internalId,
    razorpayOrderId,
    amountPaise: plan.pricePaise,
    amountInr: plan.priceInr,
    currency: 'INR',
    planId: plan.id,
    planName: plan.name,
    validityLabel: plan.validityLabel,
    isSandbox,
    keyId: isSandbox ? null : config.razorpay.keyId,
    prefill: {
      name: user.name,
      email: user.email || undefined,
      contact: user.mobile || undefined,
    },
  };
}

interface PaymentOrderRow {
  id: string;
  user_id: string;
  plan_id: string;
  billing_cycle: string;
  amount_paise: number;
  currency: string;
  status: string;
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  is_sandbox: number;
}

export function activatePaidPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature?: string | null;
  paymentMethod?: unknown;
}): {
  alreadyProcessed: boolean;
  userId: string;
  planId: PlanId;
  periodStart: string;
  periodEnd: string;
  invoiceNumber: string | null;
} {
  const now = new Date();
  const nowIso = now.toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const order = db
      .prepare('SELECT * FROM payment_orders WHERE razorpay_order_id = ?')
      .get(params.razorpayOrderId) as PaymentOrderRow | undefined;

    if (!order) {
      db.exec('ROLLBACK');
      throw new Error('Payment order not found.');
    }

    // Prevent duplicate payment processing
    if (order.status === 'paid' && order.razorpay_payment_id === params.razorpayPaymentId) {
      const existingInv = db
        .prepare('SELECT invoice_number, period_start, period_end FROM invoices WHERE razorpay_payment_id = ?')
        .get(params.razorpayPaymentId) as
        | { invoice_number: string; period_start: string; period_end: string }
        | undefined;
      db.exec('COMMIT');
      return {
        alreadyProcessed: true,
        userId: order.user_id,
        planId: order.plan_id as PlanId,
        periodStart: existingInv?.period_start || nowIso,
        periodEnd: existingInv?.period_end || nowIso,
        invoiceNumber: existingInv?.invoice_number || null,
      };
    }

    if (order.status === 'refunded') {
      db.exec('ROLLBACK');
      throw new Error('Cannot activate a refunded payment order.');
    }

    const dupPayment = db
      .prepare('SELECT id FROM payment_orders WHERE razorpay_payment_id = ? AND id != ?')
      .get(params.razorpayPaymentId, order.id);
    if (dupPayment) {
      db.exec('ROLLBACK');
      throw new Error('Duplicate Razorpay payment ID rejected.');
    }

    const plan = getPlanById(order.plan_id);
    const currentSub = db
      .prepare('SELECT plan_id, status, current_period_end FROM subscriptions WHERE user_id = ?')
      .get(order.user_id) as
      | { plan_id: string; status: string; current_period_end: string | null }
      | undefined;

    // Extend seamlessly from remaining active period if renewing before expiry
    let startAnchor = now;
    if (
      currentSub &&
      currentSub.status === 'active' &&
      currentSub.plan_id !== 'free' &&
      currentSub.current_period_end
    ) {
      const existingEndMs = Date.parse(currentSub.current_period_end);
      if (Number.isFinite(existingEndMs) && existingEndMs > now.getTime()) {
        startAnchor = new Date(existingEndMs);
      }
    }

    const periodStartIso = startAnchor.toISOString();
    const periodEndIso = addCalendarMonthsIso(startAnchor, Math.max(1, plan.durationMonths));
    const cycleResetIso = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const todayUtc = nowIso.slice(0, 10);
    const sanitizedMethod = sanitizePaymentMethod(
      params.paymentMethod || (order.is_sandbox ? 'sandbox' : 'unknown')
    );

    db.prepare(
      `UPDATE payment_orders
       SET status = 'paid',
           razorpay_payment_id = ?,
           razorpay_signature = COALESCE(?, razorpay_signature),
           payment_method = ?,
           failure_reason = NULL,
           paid_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      params.razorpayPaymentId,
      params.razorpaySignature || null,
      sanitizedMethod,
      nowIso,
      nowIso,
      order.id
    );

    db.prepare(
      `INSERT INTO subscriptions (
         user_id, plan_id, status, billing_cycle, is_simulated_billing,
         current_period_start, current_period_end, auto_renew, last_payment_id,
         paid_cycle_analyses_used, paid_cycle_reset_at,
         paid_daily_analyses_used, paid_daily_reset_date, updated_at
       ) VALUES (?, ?, 'active', ?, ?, ?, ?, 0, ?, 0, ?, 0, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         plan_id = excluded.plan_id,
         status = 'active',
         billing_cycle = excluded.billing_cycle,
         is_simulated_billing = excluded.is_simulated_billing,
         current_period_start = excluded.current_period_start,
         current_period_end = excluded.current_period_end,
         last_payment_id = excluded.last_payment_id,
         paid_cycle_analyses_used = 0,
         paid_cycle_reset_at = excluded.paid_cycle_reset_at,
         paid_daily_analyses_used = 0,
         paid_daily_reset_date = excluded.paid_daily_reset_date,
         updated_at = excluded.updated_at`
    ).run(
      order.user_id,
      plan.id,
      plan.id,
      order.is_sandbox,
      periodStartIso,
      periodEndIso,
      params.razorpayPaymentId,
      cycleResetIso,
      todayUtc,
      nowIso
    );

    const invoiceId = crypto.randomUUID();
    const invoiceNumber = generateInvoiceNumber();
    db.prepare(
      `INSERT INTO invoices (
         id, invoice_number, user_id, order_id, razorpay_payment_id,
         plan_id, plan_name, amount_paise, currency,
         period_start, period_end, status, is_sandbox, issued_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, 'paid', ?, ?)`
    ).run(
      invoiceId,
      invoiceNumber,
      order.user_id,
      order.id,
      params.razorpayPaymentId,
      plan.id,
      plan.name,
      order.amount_paise,
      periodStartIso,
      periodEndIso,
      order.is_sandbox,
      nowIso
    );

    db.exec('COMMIT');

    recordSecurityAudit({
      userId: order.user_id,
      eventType: 'SUBSCRIPTION_PAYMENT_CAPTURED',
      identifierMasked: params.razorpayPaymentId,
      success: true,
      detail: `Activated ${plan.name} (₹${plan.priceInr}) until ${periodEndIso.slice(0, 10)}; invoice ${invoiceNumber}`,
    });

    return {
      alreadyProcessed: false,
      userId: order.user_id,
      planId: plan.id,
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      invoiceNumber,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back
    }
    throw err;
  }
}

export function markPaymentPending(params: {
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  paymentMethod?: unknown;
}): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE payment_orders
     SET status = 'pending',
         razorpay_payment_id = COALESCE(?, razorpay_payment_id),
         payment_method = COALESCE(?, payment_method),
         updated_at = ?
     WHERE razorpay_order_id = ? AND status = 'created'`
  ).run(
    params.razorpayPaymentId || null,
    params.paymentMethod ? sanitizePaymentMethod(params.paymentMethod) : null,
    nowIso,
    params.razorpayOrderId
  );
}

export function markPaymentFailed(params: {
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  failureReason: string;
  paymentMethod?: unknown;
}): void {
  const nowIso = new Date().toISOString();
  const order = db
    .prepare('SELECT user_id, status FROM payment_orders WHERE razorpay_order_id = ?')
    .get(params.razorpayOrderId) as { user_id: string; status: string } | undefined;

  if (!order || order.status === 'paid' || order.status === 'refunded') return;

  db.prepare(
    `UPDATE payment_orders
     SET status = 'failed',
         razorpay_payment_id = COALESCE(?, razorpay_payment_id),
         payment_method = COALESCE(?, payment_method),
         failure_reason = ?,
         updated_at = ?
     WHERE razorpay_order_id = ? AND status IN ('created', 'pending')`
  ).run(
    params.razorpayPaymentId || null,
    params.paymentMethod ? sanitizePaymentMethod(params.paymentMethod) : null,
    params.failureReason.slice(0, 240),
    nowIso,
    params.razorpayOrderId
  );

  recordSecurityAudit({
    userId: order.user_id,
    eventType: 'SUBSCRIPTION_PAYMENT_FAILED',
    identifierMasked: params.razorpayOrderId,
    success: false,
    detail: `Payment failed: ${params.failureReason.slice(0, 140)}`,
  });
}

export function markPaymentRefunded(params: {
  razorpayPaymentId: string;
  razorpayOrderId?: string | null;
  reason?: string;
}): { alreadyProcessed: boolean } {
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const order = (
      params.razorpayPaymentId
        ? db
            .prepare('SELECT * FROM payment_orders WHERE razorpay_payment_id = ?')
            .get(params.razorpayPaymentId)
        : db
            .prepare('SELECT * FROM payment_orders WHERE razorpay_order_id = ?')
            .get(params.razorpayOrderId || '')
    ) as PaymentOrderRow | undefined;

    if (!order) {
      db.exec('COMMIT');
      return { alreadyProcessed: false };
    }
    if (order.status === 'refunded') {
      db.exec('COMMIT');
      return { alreadyProcessed: true };
    }

    db.prepare(
      `UPDATE payment_orders
       SET status = 'refunded',
           failure_reason = COALESCE(?, failure_reason),
           refunded_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(params.reason || 'Payment refunded via Razorpay', nowIso, nowIso, order.id);

    db.prepare(
      `UPDATE invoices
       SET status = 'refunded', refunded_at = ?
       WHERE order_id = ?`
    ).run(nowIso, order.id);

    // Revoke active paid entitlement if tied to this refunded payment, keeping lifetime free credits intact
    db.prepare(
      `UPDATE subscriptions
       SET plan_id = 'free',
           status = 'refunded',
           billing_cycle = 'free',
           current_period_end = ?,
           updated_at = ?
       WHERE user_id = ? AND last_payment_id = ?`
    ).run(nowIso, nowIso, order.user_id, order.razorpay_payment_id || params.razorpayPaymentId);

    db.exec('COMMIT');

    recordSecurityAudit({
      userId: order.user_id,
      eventType: 'SUBSCRIPTION_PAYMENT_REFUNDED',
      identifierMasked: order.razorpay_payment_id || order.razorpay_order_id,
      success: true,
      detail: params.reason || 'Payment refunded and subscription entitlement revoked',
    });

    return { alreadyProcessed: false };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }
}

export async function verifyAndCaptureCheckout(params: {
  userId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  paymentMethod?: unknown;
}) {
  const order = db
    .prepare('SELECT * FROM payment_orders WHERE razorpay_order_id = ? AND user_id = ?')
    .get(params.razorpayOrderId, params.userId) as PaymentOrderRow | undefined;

  if (!order) {
    throw new Error('Payment order does not belong to your account.');
  }

  const validSig = verifyRazorpayPaymentSignature({
    orderId: params.razorpayOrderId,
    paymentId: params.razorpayPaymentId,
    signature: params.razorpaySignature,
    isSandbox: Boolean(order.is_sandbox),
  });
  if (!validSig) {
    recordSecurityAudit({
      userId: params.userId,
      eventType: 'PAYMENT_SIGNATURE_INVALID',
      identifierMasked: params.razorpayOrderId,
      success: false,
      detail: 'Rejected Razorpay payment verification due to HMAC signature mismatch',
    });
    evaluateAccountAbuseEscalation({
      userId: params.userId,
      eventType: 'PAYMENT_TAMPERING',
      identifierMasked: params.razorpayOrderId,
      detail: 'Repeated invalid Razorpay signature attempts',
    });
    throw new Error('Invalid Razorpay payment signature.');
  }

  let method = params.paymentMethod;
  // When live Razorpay keys are configured, verify payment state & amount directly with Razorpay API
  if (!order.is_sandbox && isRazorpayLiveConfigured()) {
    const authHeader = Buffer.from(
      `${config.razorpay.keyId}:${config.razorpay.keySecret}`
    ).toString('base64');
    const resp = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.razorpayPaymentId)}`,
      {
        headers: { Authorization: `Basic ${authHeader}` },
        signal: AbortSignal.timeout(9000),
      }
    );
    if (!resp.ok) {
      throw new Error(`Unable to verify payment status with Razorpay (${resp.status}).`);
    }
    const rzpPayment = (await resp.json()) as {
      id: string;
      order_id: string;
      amount: number;
      currency: string;
      status: string;
      method?: string;
      error_description?: string;
    };
    if (rzpPayment.order_id !== order.razorpay_order_id || rzpPayment.amount !== order.amount_paise) {
      throw new Error('Payment order/amount mismatch detected.');
    }
    method = rzpPayment.method || method;

    if (rzpPayment.status === 'authorized' || rzpPayment.status === 'created') {
      markPaymentPending({
        razorpayOrderId: order.razorpay_order_id,
        razorpayPaymentId: rzpPayment.id,
        paymentMethod: method,
      });
      return {
        status: 'pending' as const,
        alreadyProcessed: false,
        message: 'Payment is authorized/pending capture. Subscription will activate upon Razorpay capture webhook.',
      };
    }

    if (rzpPayment.status === 'failed') {
      markPaymentFailed({
        razorpayOrderId: order.razorpay_order_id,
        razorpayPaymentId: rzpPayment.id,
        failureReason: rzpPayment.error_description || 'Payment declined by Razorpay',
        paymentMethod: method,
      });
      throw new Error(rzpPayment.error_description || 'Payment failed.');
    }

    if (rzpPayment.status === 'refunded') {
      markPaymentRefunded({
        razorpayPaymentId: rzpPayment.id,
        razorpayOrderId: order.razorpay_order_id,
      });
      throw new Error('This payment was refunded.');
    }

    if (rzpPayment.status !== 'captured') {
      throw new Error(`Unexpected Razorpay payment status: ${rzpPayment.status}`);
    }
  }

  const activated = activatePaidPayment({
    razorpayOrderId: order.razorpay_order_id,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignature: params.razorpaySignature,
    paymentMethod: method,
  });

  return {
    status: 'paid' as const,
    ...activated,
  };
}

export interface RazorpayWebhookPayload {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        status?: string;
        method?: string;
        error_description?: string;
        error_reason?: string;
      };
    };
    order?: {
      entity?: {
        id?: string;
        amount_paid?: number;
        status?: string;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        notes?: { reason?: string };
      };
    };
  };
}

export function processSignedRazorpayWebhook(params: {
  rawBody: Buffer;
  signature: string | undefined;
  eventIdHeader?: string | undefined;
  allowSandboxSecret?: boolean;
}): { ok: true; duplicate: boolean; eventType: string } {
  if (!verifyRazorpayWebhookSignature(params.rawBody, params.signature, params.allowSandboxSecret)) {
    throw new Error('INVALID_WEBHOOK_SIGNATURE');
  }

  const parsed = JSON.parse(params.rawBody.toString('utf8')) as RazorpayWebhookPayload;
  const eventType = String(parsed.event || 'unknown');
  const paymentEntity = parsed.payload?.payment?.entity;
  const orderEntity = parsed.payload?.order?.entity;
  const refundEntity = parsed.payload?.refund?.entity;

  const eventId =
    params.eventIdHeader?.trim() ||
    `evt_${crypto.createHash('sha256').update(params.rawBody).digest('hex').slice(0, 24)}`;

  const existing = db
    .prepare('SELECT event_id FROM razorpay_webhook_events WHERE event_id = ?')
    .get(eventId);
  if (existing) {
    return { ok: true, duplicate: true, eventType };
  }

  const orderId = paymentEntity?.order_id || orderEntity?.id || null;
  const paymentId = paymentEntity?.id || refundEntity?.payment_id || null;

  if ((eventType === 'payment.captured' || eventType === 'order.paid') && orderId && paymentId) {
    const orderRow = db
      .prepare('SELECT amount_paise FROM payment_orders WHERE razorpay_order_id = ?')
      .get(orderId) as { amount_paise: number } | undefined;
    if (orderRow && paymentEntity?.amount !== undefined && paymentEntity.amount < orderRow.amount_paise) {
      throw new Error('Webhook captured amount is less than order amount.');
    }
    if (orderRow) {
      activatePaidPayment({
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        paymentMethod: paymentEntity?.method,
      });
    }
  } else if (eventType === 'payment.authorized' && orderId) {
    markPaymentPending({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      paymentMethod: paymentEntity?.method,
    });
  } else if (eventType === 'payment.failed' && orderId) {
    markPaymentFailed({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      failureReason:
        paymentEntity?.error_description || paymentEntity?.error_reason || 'Payment failed',
      paymentMethod: paymentEntity?.method,
    });
  } else if ((eventType === 'refund.processed' || eventType === 'payment.refunded') && paymentId) {
    markPaymentRefunded({
      razorpayPaymentId: paymentId,
      razorpayOrderId: orderId,
      reason: refundEntity?.notes?.reason || `Webhook ${eventType}`,
    });
  }

  db.prepare(
    `INSERT OR IGNORE INTO razorpay_webhook_events (
       event_id, event_type, razorpay_order_id, razorpay_payment_id, status, processed_at
     ) VALUES (?, ?, ?, ?, 'processed', ?)`
  ).run(eventId, eventType, orderId, paymentId, new Date().toISOString());

  return { ok: true, duplicate: false, eventType };
}
