import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db.js';
import { requireAuth } from '../security.js';
import { hasCompletedRegistrationAuth } from '../services/ownerIdentity.js';
import { computeRazorpayPaymentSignature, computeRazorpayWebhookSignature, createSubscriptionOrder, getBillingGatewayStatus, isRazorpayLiveConfigured, processSignedRazorpayWebhook, verifyAndCaptureCheckout, } from '../services/razorpayService.js';
import { ANNUAL_MONTHLY_EQUIVALENT_INR, ANNUAL_PRICE_INR, ANNUAL_SAVINGS_INR, FREE_LIFETIME_AI_CREDITS, getSubscriptionSnapshot, MONTHLY_PRICE_INR, SUBSCRIPTION_PLANS, } from '../services/subscriptions.js';
export const subscriptionsRouter = Router();
const createOrderSchema = z.object({
    planId: z.enum(['monthly', 'annual']),
});
const verifyPaymentSchema = z.object({
    razorpay_order_id: z.string().trim().min(5),
    razorpay_payment_id: z.string().trim().min(5),
    razorpay_signature: z.string().trim().min(10),
    paymentMethod: z.string().trim().max(32).optional(),
});
const sandboxSimulateSchema = z.object({
    razorpayOrderId: z.string().trim().min(5),
    outcome: z.enum(['captured', 'pending', 'failed', 'refunded']),
    paymentMethod: z.enum(['upi', 'card', 'netbanking', 'wallet', 'sandbox']).default('upi'),
});
subscriptionsRouter.get('/plans', (_req, res) => {
    const gateway = getBillingGatewayStatus();
    res.json({
        plans: SUBSCRIPTION_PLANS,
        pricing: {
            freeLifetimeCredits: FREE_LIFETIME_AI_CREDITS,
            monthlyInr: MONTHLY_PRICE_INR,
            annualInr: ANNUAL_PRICE_INR,
            annualMonthlyEquivalentInr: ANNUAL_MONTHLY_EQUIVALENT_INR,
            annualSavingsInr: ANNUAL_SAVINGS_INR,
        },
        billingMode: gateway.gatewayMode,
        keyId: gateway.keyId,
        webhookConfigured: gateway.webhookConfigured,
        billingNotice: gateway.notice,
    });
});
subscriptionsRouter.get('/current', requireAuth, (req, res) => {
    const snapshot = getSubscriptionSnapshot(req.user.userId);
    res.json(snapshot);
});
subscriptionsRouter.get('/history', requireAuth, (req, res) => {
    const userId = req.user.userId;
    const subscription = getSubscriptionSnapshot(userId);
    const orders = db
        .prepare(`SELECT id, plan_id, billing_cycle, amount_paise, currency, status,
              razorpay_order_id, razorpay_payment_id, payment_method, failure_reason,
              is_sandbox, created_at, paid_at, refunded_at, updated_at
       FROM payment_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 50`)
        .all(userId);
    const invoices = db
        .prepare(`SELECT id, invoice_number, order_id, razorpay_payment_id, plan_id, plan_name,
              amount_paise, currency, period_start, period_end, status, is_sandbox,
              issued_at, refunded_at
       FROM invoices
       WHERE user_id = ?
       ORDER BY issued_at DESC
       LIMIT 50`)
        .all(userId);
    const creditLogs = db
        .prepare(`SELECT id, symbol, timeframe, charge_type, status, created_at
       FROM ai_analysis_credits_log
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`)
        .all(userId);
    res.json({
        subscription,
        orders,
        invoices,
        creditLogs,
    });
});
subscriptionsRouter.get('/invoices/:id', requireAuth, (req, res) => {
    const userId = req.user.userId;
    const invoice = db
        .prepare(`SELECT id, invoice_number, order_id, razorpay_payment_id, plan_id, plan_name,
              amount_paise, currency, period_start, period_end, status, is_sandbox,
              issued_at, refunded_at
       FROM invoices
       WHERE id = ? AND user_id = ?`)
        .get(String(req.params.id), userId);
    if (!invoice) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
    }
    const user = db
        .prepare('SELECT name, email, mobile FROM users WHERE id = ?')
        .get(userId);
    res.json({
        invoice: {
            ...invoice,
            customerName: user?.name || 'TradePilot Subscriber',
            customerContact: user?.email || user?.mobile || '',
            issuer: 'TradePilot Analytics Terminal',
            cardInfoStored: false,
        },
    });
});
subscriptionsRouter.post('/create-order', requireAuth, async (req, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Select either the Monthly (₹1,999) or Annual (₹23,599) plan.' });
        return;
    }
    const user = db
        .prepare('SELECT role, email_verified, mobile_verified, authentication_methods FROM users WHERE id = ?')
        .get(req.user.userId);
    if (user?.role === 'admin') {
        res.status(400).json({
            error: 'Administrator accounts have unlimited free access and do not require a paid subscription.',
        });
        return;
    }
    if (!user || !hasCompletedRegistrationAuth(user)) {
        res.status(403).json({ error: 'Please complete OTP verification before subscribing.' });
        return;
    }
    try {
        const order = await createSubscriptionOrder({
            userId: req.user.userId,
            planId: parsed.data.planId,
        });
        res.status(201).json({ order });
    }
    catch (err) {
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Unable to initialize Razorpay order.',
        });
    }
});
subscriptionsRouter.post('/verify-payment', requireAuth, async (req, res) => {
    if (req.user.role === 'admin') {
        res.status(400).json({
            error: 'Administrator accounts have unlimited free access and do not require payment.',
        });
        return;
    }
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Valid Razorpay order_id, payment_id, and signature required.' });
        return;
    }
    try {
        const result = await verifyAndCaptureCheckout({
            userId: req.user.userId,
            razorpayOrderId: parsed.data.razorpay_order_id,
            razorpayPaymentId: parsed.data.razorpay_payment_id,
            razorpaySignature: parsed.data.razorpay_signature,
            paymentMethod: parsed.data.paymentMethod,
        });
        const subscription = getSubscriptionSnapshot(req.user.userId);
        res.json({
            ok: true,
            ...result,
            subscription,
        });
    }
    catch (err) {
        res.status(400).json({
            error: err instanceof Error ? err.message : 'Payment signature verification failed.',
        });
    }
});
/**
 * Signed Razorpay Webhook Endpoint
 * Verifies X-Razorpay-Signature against raw request bytes with timingSafeEqual.
 */
subscriptionsRouter.post('/webhook/razorpay', (req, res) => {
    const reqWithRaw = req;
    const rawBody = reqWithRaw.rawBody || Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
    const signature = req.header('x-razorpay-signature') || undefined;
    const eventIdHeader = req.header('x-razorpay-event-id') || undefined;
    try {
        const result = processSignedRazorpayWebhook({
            rawBody,
            signature,
            eventIdHeader,
            allowSandboxSecret: false,
        });
        res.json(result);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Webhook processing error';
        if (msg === 'INVALID_WEBHOOK_SIGNATURE') {
            res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
            return;
        }
        res.status(400).json({ error: msg });
    }
});
/**
 * Non-production Razorpay Sandbox Test Endpoint
 * Disabled automatically when real Razorpay keys are configured or in production.
 * Exercises real HMAC signature verification & webhook state transitions honestly.
 */
subscriptionsRouter.post('/sandbox/simulate-checkout', requireAuth, async (req, res) => {
    if (req.user.role === 'admin') {
        res.status(400).json({
            error: 'Administrator accounts have unlimited free access and do not require payment.',
        });
        return;
    }
    if (isRazorpayLiveConfigured() || !config.razorpay.allowDevSandbox) {
        res.status(403).json({
            error: 'Sandbox payment simulator is disabled when Razorpay keys are live or in production.',
        });
        return;
    }
    const parsed = sandboxSimulateSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Invalid sandbox checkout request.' });
        return;
    }
    const order = db
        .prepare('SELECT * FROM payment_orders WHERE razorpay_order_id = ? AND user_id = ?')
        .get(parsed.data.razorpayOrderId, req.user.userId);
    if (!order || !order.is_sandbox) {
        res.status(404).json({ error: 'Sandbox payment order not found for your account.' });
        return;
    }
    const paymentId = order.razorpay_payment_id || `pay_sbx_${crypto.randomBytes(8).toString('hex')}`;
    if (parsed.data.outcome === 'captured') {
        const signature = computeRazorpayPaymentSignature(order.razorpay_order_id, paymentId, config.sessionSecret);
        try {
            const result = await verifyAndCaptureCheckout({
                userId: req.user.userId,
                razorpayOrderId: order.razorpay_order_id,
                razorpayPaymentId: paymentId,
                razorpaySignature: signature,
                paymentMethod: parsed.data.paymentMethod,
            });
            res.json({
                ok: true,
                sandbox: true,
                ...result,
                subscription: getSubscriptionSnapshot(req.user.userId),
                notice: 'Activated via signed Sandbox Razorpay verification (no real money charged).',
            });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Sandbox capture failed.' });
        }
        return;
    }
    // Simulate signed Razorpay webhook for pending / failed / refunded outcomes
    const eventMap = {
        pending: 'payment.authorized',
        failed: 'payment.failed',
        refunded: 'payment.refunded',
    };
    const webhookPayload = {
        event: eventMap[parsed.data.outcome],
        payload: {
            payment: {
                entity: {
                    id: paymentId,
                    order_id: order.razorpay_order_id,
                    amount: order.amount_paise,
                    method: parsed.data.paymentMethod,
                    error_description: parsed.data.outcome === 'failed'
                        ? 'Simulated bank / UPI decline in Sandbox Mode'
                        : undefined,
                },
            },
            refund: parsed.data.outcome === 'refunded'
                ? {
                    entity: {
                        id: `rfnd_sbx_${crypto.randomBytes(6).toString('hex')}`,
                        payment_id: paymentId,
                        notes: { reason: 'Sandbox refund simulation requested by user' },
                    },
                }
                : undefined,
        },
    };
    const rawBody = Buffer.from(JSON.stringify(webhookPayload), 'utf8');
    const webhookSig = computeRazorpayWebhookSignature(rawBody, config.sessionSecret);
    const webhookResult = processSignedRazorpayWebhook({
        rawBody,
        signature: webhookSig,
        eventIdHeader: `evt_sbx_${crypto.randomUUID()}`,
        allowSandboxSecret: true,
    });
    res.json({
        ok: true,
        sandbox: true,
        outcome: parsed.data.outcome,
        webhookResult,
        subscription: getSubscriptionSnapshot(req.user.userId),
        notice: `Processed signed sandbox webhook (${eventMap[parsed.data.outcome]}).`,
    });
});
