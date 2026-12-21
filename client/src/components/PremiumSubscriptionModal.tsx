import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CreditCard,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { SubscriptionPlan, UserProfile } from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

interface PremiumSubscriptionModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile | null;
  onUserRefresh: () => void;
  onRequireAuth: () => void;
  onOpenFullBilling?: () => void;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function PremiumSubscriptionModal({
  open,
  onClose,
  user,
  onUserRefresh,
  onRequireAuth,
  onOpenFullBilling,
}: PremiumSubscriptionModalProps) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [busyPlan, setBusyPlan] = useState<'monthly' | 'annual' | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [sandboxOrder, setSandboxOrder] = useState<{
    razorpayOrderId: string;
    planName: string;
    amountInr: number;
    validityLabel: string;
  } | null>(null);
  const [sandboxMethod, setSandboxMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [sandboxBusy, setSandboxBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setMessage('');
    setSandboxOrder(null);
    api
      .getPlans()
      .then((res) => setPlans(res.plans.filter((p) => p.id === 'monthly' || p.id === 'annual')))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || user?.role === 'admin') return null;

  const credits = user?.subscription.credits;
  const freeUsed = credits?.freeUsed ?? 0;
  const freeTotal = credits?.freeTotal ?? 10;
  const freeRemaining = credits?.freeRemaining ?? 0;

  async function startCheckout(planId: 'monthly' | 'annual') {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyPlan(planId);
    setError('');
    setMessage('');
    setSandboxOrder(null);
    try {
      const { order } = await api.createRazorpayOrder(planId);

      if (order.isSandbox || !order.keyId) {
        setSandboxOrder({
          razorpayOrderId: order.razorpayOrderId,
          planName: order.planName,
          amountInr: order.amountInr,
          validityLabel: order.validityLabel,
        });
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setError('Unable to load Razorpay Checkout JS. Please check network/CSP settings.');
        return;
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'TradePilot',
        description: `${order.planName} (${order.validityLabel})`,
        order_id: order.razorpayOrderId,
        prefill: order.prefill,
        notes: { planId: order.planId },
        theme: { color: '#10b981' },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verified = await api.verifyRazorpayPayment({
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            });
            setMessage(
              verified.status === 'pending'
                ? verified.message || 'Payment pending authorization from Razorpay.'
                : `${order.planName} verified and activated! Unlimited AI analyses unlocked.`
            );
            await onUserRefresh();
            if (verified.subscription?.isPaidActive) {
              setTimeout(() => onClose(), 1100);
            }
          } catch (verifyErr) {
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Backend Razorpay signature verification failed.'
            );
          }
        },
      });

      rzp.on('payment.failed', (failResp: unknown) => {
        const desc =
          (failResp as { error?: { description?: string } })?.error?.description ||
          'Payment failed in Razorpay Checkout.';
        setError(desc);
      });

      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Razorpay checkout.');
    } finally {
      setBusyPlan(null);
    }
  }

  async function handleSandboxCapture() {
    if (!sandboxOrder) return;
    setSandboxBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await api.simulateSandboxCheckout({
        razorpayOrderId: sandboxOrder.razorpayOrderId,
        outcome: 'captured',
        paymentMethod: sandboxMethod,
      });
      setMessage(
        `${sandboxOrder.planName} verified via backend signature! Unlimited AI analysis is now active.`
      );
      setSandboxOrder(null);
      await onUserRefresh();
      if (res.subscription?.isPaidActive) {
        setTimeout(() => onClose(), 900);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify sandbox payment.');
    } finally {
      setSandboxBusy(false);
    }
  }

  const monthlyPlan = plans.find((p) => p.id === 'monthly');
  const annualPlan = plans.find((p) => p.id === 'annual');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="TradePilot Premium Subscription"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border tp-border tp-surface shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b tp-border tp-elevated flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold tp-text">Upgrade to TradePilot Premium</h2>
              <p className="text-xs tp-muted">
                Unlock Unlimited AI Analysis across all markets & 1Y historical intervals
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription popup"
            className="p-1.5 rounded-lg tp-muted hover:tp-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Free Credits Summary */}
          {user && !user.subscription.isPaidActive && user.role !== 'admin' && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold text-amber-300">Free AI Analyses</div>
                <div className="tp-muted mt-0.5">
                  Subscribe to Monthly Premium (₹1,999) or Yearly Premium (₹23,599) to continue running AI analyses.
                </div>
              </div>
              <div className="font-mono text-right">
                <div className="tp-text font-semibold">
                  Used: {freeUsed} / {freeTotal}
                </div>
                <div className={freeRemaining === 0 ? 'text-rose-400 font-bold' : 'text-emerald-400'}>
                  Remaining: {freeRemaining}
                </div>
              </div>
            </div>
          )}

          {message && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Monthly & Yearly Premium Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* MONTHLY PREMIUM */}
            <div className="rounded-2xl border tp-border tp-inset p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-bold uppercase text-sky-400">
                    MONTHLY PREMIUM
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded border tp-border tp-muted">
                    Duration: {monthlyPlan?.validityLabel || '1 Month'}
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-mono font-bold tp-text">₹1,999</span>
                  <span className="text-xs tp-muted ml-1">/ 1 Month</span>
                </div>
                <ul className="space-y-1.5 text-xs tp-muted pt-1">
                  <li className="flex items-center gap-1.5 text-emerald-400 font-medium">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    AI Analysis: Unlimited during active subscription
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    Auto TP1 / TP2 / SL & Risk-Reward chart boxes
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    1-Year Delta history & all pro indicators
                  </li>
                </ul>
              </div>
              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => startCheckout('monthly')}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CreditCard className="w-3.5 h-3.5" />
                {busyPlan === 'monthly' ? 'Starting Razorpay...' : 'Choose Monthly (₹1,999)'}
              </button>
            </div>

            {/* YEARLY PREMIUM */}
            <div className="rounded-2xl border border-emerald-500/50 bg-emerald-500/5 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-bold uppercase text-emerald-400">
                    YEARLY PREMIUM
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    Duration: {annualPlan?.validityLabel || '12 Months'}
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-mono font-bold tp-text">₹23,599</span>
                  <span className="text-xs tp-muted ml-1">/ 12 Months</span>
                </div>
                <div className="text-[11px] font-mono text-emerald-400">
                  Save ₹389 vs 12 × ₹1,999 (₹23,988)
                </div>
                <ul className="space-y-1.5 text-xs tp-muted pt-1">
                  <li className="flex items-center gap-1.5 text-emerald-400 font-medium">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    AI Analysis: Unlimited during active subscription
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    Full 12-Month validity with GST-ready invoice
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    Priority backtesting, scanner & alerts
                  </li>
                </ul>
              </div>
              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => startCheckout('annual')}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CreditCard className="w-3.5 h-3.5" />
                {busyPlan === 'annual' ? 'Starting Razorpay...' : 'Choose Yearly (₹23,599)'}
              </button>
            </div>
          </div>

          {/* Sandbox Razorpay Confirmation Step (non-production) */}
          {sandboxOrder && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-amber-300">
                    Razorpay Sandbox Signature Verification — {sandboxOrder.planName}
                  </div>
                  <div className="tp-muted font-mono text-[11px] mt-0.5">
                    Order: {sandboxOrder.razorpayOrderId} · Amount: ₹
                    {sandboxOrder.amountInr.toLocaleString('en-IN')} ({sandboxOrder.validityLabel})
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['upi', 'card', 'netbanking'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSandboxMethod(m)}
                    className={`px-2.5 py-1 rounded border font-mono text-[11px] uppercase cursor-pointer ${
                      sandboxMethod === m
                        ? 'border-sky-500 bg-sky-500/20 text-sky-300'
                        : 'tp-border tp-inset tp-muted'
                    }`}
                  >
                    {m}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={sandboxBusy}
                  onClick={handleSandboxCapture}
                  className="ml-auto px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-60"
                >
                  {sandboxBusy ? 'Verifying Signature...' : 'Verify & Activate Premium'}
                </button>
              </div>
            </div>
          )}

          {/* Security Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t tp-border text-[11px] tp-muted">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                Verified securely via backend Razorpay HMAC-SHA256 signatures & webhooks.
              </span>
            </div>
            {onOpenFullBilling && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullBilling();
                }}
                className="text-sky-400 hover:underline cursor-pointer"
              >
                View Invoices & Billing History →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
