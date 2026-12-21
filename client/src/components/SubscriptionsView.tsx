import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CreditCard,
  FileText,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  CreditUsageLogRecord,
  PaymentOrderRecord,
  SubscriptionInvoice,
  SubscriptionPlan,
  UserProfile,
  UserSubscriptionState,
} from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

interface SubscriptionsViewProps {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onUserRefresh: () => void;
}

function formatIst(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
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

export function SubscriptionsView({
  user,
  onRequireAuth,
  onUserRefresh,
}: SubscriptionsViewProps) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [billingMode, setBillingMode] = useState<
    'RAZORPAY_CONFIGURED' | 'SANDBOX_SIMULATOR' | 'UNCONFIGURED'
  >('SANDBOX_SIMULATOR');
  const [billingNotice, setBillingNotice] = useState('');
  const [subState, setSubState] = useState<UserSubscriptionState | null>(
    user?.subscription || null
  );
  const [orders, setOrders] = useState<PaymentOrderRecord[]>([]);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [creditLogs, setCreditLogs] = useState<CreditUsageLogRecord[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busyPlan, setBusyPlan] = useState<'monthly' | 'annual' | null>(null);
  const [sandboxOrder, setSandboxOrder] = useState<{
    razorpayOrderId: string;
    planName: string;
    amountInr: number;
    validityLabel: string;
  } | null>(null);
  const [sandboxMethod, setSandboxMethod] = useState<
    'upi' | 'card' | 'netbanking' | 'wallet' | 'sandbox'
  >('upi');
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState<SubscriptionInvoice | null>(null);

  const loadBillingData = useCallback(async () => {
    try {
      const plansRes = await api.getPlans();
      setPlans(plansRes.plans);
      setBillingMode(plansRes.billingMode);
      setBillingNotice(plansRes.billingNotice);
    } catch {
      // Ignore transient load error
    }

    if (user) {
      try {
        const hist = await api.getBillingHistory();
        setSubState(hist.subscription);
        setOrders(hist.orders);
        setInvoices(hist.invoices);
        setCreditLogs(hist.creditLogs);
      } catch {
        setSubState(user.subscription);
      }
    } else {
      setSubState(null);
      setOrders([]);
      setInvoices([]);
      setCreditLogs([]);
    }
  }, [user]);

  useEffect(() => {
    loadBillingData();
  }, [loadBillingData]);

  async function handleCheckout(planId: 'monthly' | 'annual') {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyPlan(planId);
    setError('');
    setMessage('');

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
        notes: {
          planId: order.planId,
        },
        theme: {
          color: '#10b981',
        },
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
                : `Payment verified! ${order.planName} activated.${
                    verified.invoiceNumber ? ` Invoice: ${verified.invoiceNumber}` : ''
                  }`
            );
            setSubState(verified.subscription);
            await loadBillingData();
            onUserRefresh();
          } catch (verifyErr) {
            setError(
              verifyErr instanceof Error ? verifyErr.message : 'Payment signature verification failed.'
            );
          }
        },
      });

      rzp.on('payment.failed', (failResp: unknown) => {
        const desc =
          (failResp as { error?: { description?: string } })?.error?.description ||
          'Payment failed in Razorpay Checkout.';
        setError(desc);
        loadBillingData();
      });

      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Razorpay checkout.');
    } finally {
      setBusyPlan(null);
    }
  }

  async function handleSandboxOutcome(
    outcome: 'captured' | 'pending' | 'failed' | 'refunded',
    orderIdOverride?: string
  ) {
    const targetOrderId = orderIdOverride || sandboxOrder?.razorpayOrderId;
    if (!targetOrderId) return;
    setSandboxBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await api.simulateSandboxCheckout({
        razorpayOrderId: targetOrderId,
        outcome,
        paymentMethod: sandboxMethod,
      });
      setMessage(res.notice);
      setSubState(res.subscription);
      setSandboxOrder(null);
      await loadBillingData();
      onUserRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sandbox checkout error.');
    } finally {
      setSandboxBusy(false);
    }
  }

  async function openInvoiceDetail(invoiceId: string) {
    try {
      const res = await api.getInvoice(invoiceId);
      setActiveInvoice(res.invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open invoice.');
    }
  }

  const currentSub = subState || user?.subscription || null;
  const credits = currentSub?.credits;

  const statusBadge = (status: string) => {
    switch (status) {
      case 'paid':
      case 'COMPLETED':
      case 'active':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
      case 'pending':
      case 'created':
      case 'RESERVED':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
      case 'failed':
      case 'expired':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
      case 'refunded':
      case 'RELEASED_ON_FAILURE':
        return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
      default:
        return 'tp-inset tp-muted tp-border';
    }
  };

  if (user?.role === 'admin') {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0" />
          <div>
            <div className="text-sm font-bold text-emerald-300 uppercase tracking-wide">
              ADMIN ACCOUNT · UNLIMITED PLATFORM ACCESS
            </div>
            <p className="text-xs tp-muted mt-1">
              Administrator accounts bypass all AI analysis credit limits and subscription billing requirements. No payment is ever required or charged for your ADMIN account.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs font-mono">
          <div className="rounded-xl border tp-border tp-surface p-3">
            <div className="tp-muted text-[10px]">ROLE</div>
            <div className="text-emerald-400 font-bold mt-0.5">ADMIN</div>
          </div>
          <div className="rounded-xl border tp-border tp-surface p-3">
            <div className="tp-muted text-[10px]">AI ANALYSES</div>
            <div className="text-emerald-400 font-bold mt-0.5">UNLIMITED</div>
          </div>
          <div className="rounded-xl border tp-border tp-surface p-3">
            <div className="tp-muted text-[10px]">SUBSCRIPTION</div>
            <div className="text-emerald-400 font-bold mt-0.5">NOT REQUIRED</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Razorpay Mode & Privacy Banner */}
      <div
        className={`rounded-xl border p-4 flex items-start gap-3 ${
          billingMode === 'RAZORPAY_CONFIGURED'
            ? 'border-emerald-500/30 bg-emerald-500/10'
            : 'border-sky-500/30 bg-sky-500/10'
        }`}
      >
        {billingMode === 'RAZORPAY_CONFIGURED' ? (
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        ) : (
          <ShieldAlert className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
        )}
        <div className="text-xs tp-text space-y-1">
          <div className="font-semibold text-sm">
            {billingMode === 'RAZORPAY_CONFIGURED'
              ? 'Razorpay Verified Checkout Connected'
              : 'Subscription & Razorpay Sandbox Checkout'}
          </div>
          <p className="tp-muted">{billingNotice}</p>
          <p className="text-[11px] tp-muted">
            Security policy: Orders, HMAC-SHA256 signatures, and webhooks are verified strictly on the backend. TradePilot never stores card numbers, CVV, or expiry details.
          </p>
        </div>
      </div>

      {/* Live Credits & Active Subscription Status Card */}
      {user && currentSub && credits && (
        <div className="rounded-2xl border tp-border tp-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-mono uppercase tp-muted">
                Active Entitlement & Usage Status
              </div>
              <div className="flex items-center gap-2.5 mt-1">
                <h3 className="text-lg font-bold tp-text">{currentSub.plan.name}</h3>
                <span
                  className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${statusBadge(
                    currentSub.status
                  )}`}
                >
                  {currentSub.status}
                </span>
              </div>
            </div>

            {user.role === 'admin' || credits.mode === 'ADMIN_UNLIMITED' ? (
              <div className="text-right text-xs">
                <div className="tp-muted">AI Analysis</div>
                <div className="text-xl font-mono font-bold text-emerald-400">UNLIMITED</div>
                <div className="text-[11px] tp-muted">
                  Role: ADMIN · Subscription: NOT REQUIRED
                </div>
              </div>
            ) : currentSub.isPaidActive ? (
              <div className="text-right text-xs">
                <div className="tp-muted">Valid Until (Manual Renewal)</div>
                <div className="font-mono font-semibold tp-text">
                  {formatIst(currentSub.currentPeriodEnd)}
                </div>
                {currentSub.daysRemaining !== null && (
                  <div className="text-[11px] text-emerald-400 font-mono">
                    {currentSub.daysRemaining} day(s) remaining · Unlimited AI Active
                  </div>
                )}
              </div>
            ) : (
              <div className="text-right text-xs">
                <div className="tp-muted">Free AI Analyses</div>
                <div
                  className={`text-xl font-mono font-bold ${
                    credits.freeRemaining > 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  Remaining: {credits.freeRemaining}
                </div>
                <div className="text-[11px] tp-muted">
                  Used: {credits.freeUsed} / {credits.freeTotal}
                </div>
              </div>
            )}
          </div>

          {user.role === 'admin' || credits.mode === 'ADMIN_UNLIMITED' ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div>
                <div className="text-[10px] font-mono uppercase tp-muted">Role</div>
                <div className="font-mono font-bold text-emerald-400 mt-0.5">ADMIN</div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tp-muted">AI Analysis</div>
                <div className="font-mono font-bold text-emerald-400 mt-0.5">UNLIMITED</div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tp-muted">Remaining Analyses</div>
                <div className="font-mono font-bold text-emerald-400 mt-0.5">UNLIMITED</div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tp-muted">Subscription</div>
                <div className="font-mono font-bold text-emerald-400 mt-0.5">NOT REQUIRED</div>
              </div>
            </div>
          ) : !currentSub.isPaidActive ? (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="tp-muted">
                  Free AI Analyses — Used: <strong className="tp-text">{credits.freeUsed} / {credits.freeTotal}</strong>
                </span>
                <span className="font-mono text-emerald-400">
                  Remaining: {credits.freeRemaining}
                </span>
              </div>
              <div className="h-2 rounded-full tp-inset overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    credits.freeRemaining === 0 ? 'bg-rose-500' : 'bg-emerald-500'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((credits.freeUsed / Math.max(1, credits.freeTotal)) * 100)
                    )}%`,
                  }}
                />
              </div>
              {credits.freeRemaining === 0 && (
                <p className="text-xs text-rose-400 pt-1">
                  All 10 lifetime free AI analyses have been completed. Choose Monthly Premium (₹1,999) or Yearly Premium (₹23,599) below to continue running AI analyses.
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-mono font-semibold text-emerald-400">
                  AI Analysis: UNLIMITED (Active {currentSub.plan.name})
                </div>
                <div className="tp-muted mt-0.5">
                  Run unlimited AI market analyses during your active subscription period.
                </div>
              </div>
              <div className="font-mono text-emerald-300 font-semibold">UNLIMITED</div>
            </div>
          )}
        </div>
      )}

      {/* Alerts / Messages */}
      {message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Pricing Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-emerald-400" />
          <h2 className="text-lg font-semibold tp-text">TradePilot Premium Plans</h2>
        </div>
        <button
          onClick={loadBillingData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-muted hover:tp-text cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Billing
        </button>
      </div>

      {/* 3 Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {plans.map((plan) => {
          const isCurrent = currentSub?.planId === plan.id && currentSub.status === 'active';
          const isAnnual = plan.id === 'annual';
          const isFree = plan.id === 'free';
          return (
            <div
              key={plan.id}
              className={`rounded-2xl border p-5 flex flex-col justify-between ${
                isCurrent
                  ? 'border-emerald-500/60 bg-emerald-500/5'
                  : isAnnual
                    ? 'border-sky-500/50 tp-surface'
                    : 'tp-border tp-surface'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h3 className="text-base font-semibold tp-text">{plan.name}</h3>
                  {isCurrent ? (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                      Current Plan
                    </span>
                  ) : isAnnual && plan.annualSavingsInr ? (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">
                      Save ₹{plan.annualSavingsInr.toLocaleString('en-IN')}/yr
                    </span>
                  ) : null}
                </div>

                <div className="mb-1">
                  <span className="text-2xl font-mono font-bold tp-text">
                    {plan.priceInr === 0 ? '₹0' : `₹${plan.priceInr.toLocaleString('en-IN')}`}
                  </span>
                  <span className="text-xs tp-muted ml-1.5">
                    / {plan.validityLabel}
                  </span>
                </div>

                {isAnnual && plan.monthlyEquivalentTotalInr && plan.annualSavingsInr ? (
                  <div className="text-[11px] text-emerald-400 font-mono mb-3">
                    12 monthly payments = ₹{plan.monthlyEquivalentTotalInr.toLocaleString('en-IN')} · You save ₹
                    {plan.annualSavingsInr.toLocaleString('en-IN')} ({plan.annualSavingsPct}%)
                  </div>
                ) : (
                  <div className="text-[11px] tp-muted mb-3">{plan.validityLabel}</div>
                )}

                <ul className="space-y-2 text-xs tp-muted mb-4">
                  {plan.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>

                <div className="rounded-lg border tp-border tp-inset p-2.5 text-[11px] tp-muted mb-4">
                  <span className="font-semibold tp-text">AI Access & Validity: </span>
                  {plan.fairUseDisclosure}
                </div>
              </div>

              {user?.role === 'admin' ? (
                <div className="w-full py-2.5 rounded-xl text-center text-xs font-semibold border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                  Included with ADMIN Unlimited Access
                </div>
              ) : isFree ? (
                <div className="w-full py-2.5 rounded-xl text-center text-xs font-medium tp-inset tp-muted border tp-border">
                  {user
                    ? `${credits?.freeRemaining ?? 10} / ${credits?.freeTotal ?? 10} Lifetime Free Credits Left`
                    : 'Included on Every Verified Account'}
                </div>
              ) : (
                <button
                  onClick={() => handleCheckout(plan.id as 'monthly' | 'annual')}
                  disabled={busyPlan !== null}
                  className={`w-full py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2 ${
                    isCurrent
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30'
                      : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  {busyPlan === plan.id
                    ? 'Creating Razorpay Order...'
                    : !user
                      ? 'Sign In to Subscribe'
                      : isCurrent
                        ? `Extend ${plan.name} (+${plan.validityLabel})`
                        : `Pay ₹${plan.priceInr.toLocaleString('en-IN')} via Razorpay`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Payment History, Invoices & Credit Ledger */}
      {user && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Payment History */}
          <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold tp-text">Payment Orders & History</h3>
            {orders.length === 0 ? (
              <p className="text-xs tp-muted">No subscription payment orders recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b tp-border text-left tp-muted">
                      <th className="py-2 pr-2">Plan</th>
                      <th className="py-2 pr-2">Amount</th>
                      <th className="py-2 pr-2">Status</th>
                      <th className="py-2 pr-2">Method</th>
                      <th className="py-2">Action / Ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((ord) => (
                      <tr key={ord.id} className="border-b tp-border/60">
                        <td className="py-2 pr-2 capitalize tp-text">{ord.plan_id}</td>
                        <td className="py-2 pr-2 font-mono tp-text">
                          ₹{(ord.amount_paise / 100).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 pr-2">
                          <span
                            className={`inline-block text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${statusBadge(
                              ord.status
                            )}`}
                          >
                            {ord.status}
                          </span>
                          {ord.failure_reason && (
                            <div className="text-[10px] text-rose-400 mt-0.5">
                              {ord.failure_reason}
                            </div>
                          )}
                        </td>
                        <td className="py-2 pr-2 uppercase font-mono tp-muted">
                          {ord.payment_method || '—'}
                        </td>
                        <td className="py-2 font-mono text-[10px] tp-muted">
                          <div>{ord.razorpay_order_id}</div>
                          {ord.is_sandbox === 1 && ord.status === 'paid' && (
                            <button
                              onClick={() => handleSandboxOutcome('refunded', ord.razorpay_order_id)}
                              disabled={sandboxBusy}
                              className="text-sky-400 hover:underline mt-0.5 cursor-pointer"
                            >
                              Test Refund Webhook
                            </button>
                          )}
                          {(ord.status === 'created' || ord.status === 'pending') &&
                            ord.is_sandbox === 1 && (
                              <button
                                onClick={() =>
                                  handleSandboxOutcome('captured', ord.razorpay_order_id)
                                }
                                disabled={sandboxBusy}
                                className="text-emerald-400 hover:underline mt-0.5 cursor-pointer"
                              >
                                Complete Sandbox Payment
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Invoices & Renewal Receipts */}
          <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold tp-text">Invoices & Subscription Receipts</h3>
            {invoices.length === 0 ? (
              <p className="text-xs tp-muted">
                Invoices are generated automatically once a Razorpay payment is verified.
              </p>
            ) : (
              <div className="space-y-2">
                {invoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl border tp-border tp-inset p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-mono font-semibold tp-text flex items-center gap-2">
                        <span>{inv.invoice_number}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border uppercase ${statusBadge(
                            inv.status
                          )}`}
                        >
                          {inv.status}
                        </span>
                      </div>
                      <div className="tp-muted mt-0.5">
                        {inv.plan_name} · ₹{(inv.amount_paise / 100).toLocaleString('en-IN')} ·{' '}
                        {formatIst(inv.issued_at)}
                      </div>
                      <div className="text-[10px] font-mono tp-muted">
                        Period: {formatIst(inv.period_start)} → {formatIst(inv.period_end)}
                      </div>
                    </div>
                    <button
                      onClick={() => openInvoiceDetail(inv.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border tp-border tp-surface text-xs tp-text hover:border-sky-500/50 cursor-pointer shrink-0"
                    >
                      <FileText className="w-3.5 h-3.5 text-sky-400" />
                      Invoice
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* AI Analysis Credit Deduction Ledger */}
      {user && creditLogs.length > 0 && (
        <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
          <h3 className="text-sm font-semibold tp-text">Recent AI Analysis Credit Ledger</h3>
          <p className="text-[11px] tp-muted">
            Idempotent credit log verifying that duplicate requests and failed/stale analyses never deduct credits.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {creditLogs.slice(0, 9).map((log) => (
              <div key={log.id} className="rounded-lg border tp-border tp-inset p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold tp-text">
                    {log.symbol} ({log.timeframe})
                  </span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${statusBadge(
                      log.status
                    )}`}
                  >
                    {log.status}
                  </span>
                </div>
                <div className="text-[10px] tp-muted flex justify-between">
                  <span>
                    {log.charge_type === 'FREE_LIFETIME_CREDIT' ? 'Free Credit' : 'Fair-Use Quota'}
                  </span>
                  <span>{formatIst(log.created_at)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sandbox Razorpay Checkout Simulator Modal (Only when merchant keys are unset in non-prod) */}
      {sandboxOrder && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border tp-border tp-surface p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono uppercase text-sky-400">
                  Razorpay Sandbox Simulator
                </div>
                <h3 className="text-base font-bold tp-text mt-0.5">{sandboxOrder.planName}</h3>
                <div className="text-xs tp-muted font-mono">
                  Order: {sandboxOrder.razorpayOrderId}
                </div>
              </div>
              <button
                onClick={() => setSandboxOrder(null)}
                className="p-1.5 rounded-lg border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border tp-border tp-inset p-3.5 flex items-center justify-between">
              <span className="text-xs tp-muted">Payable Amount ({sandboxOrder.validityLabel})</span>
              <span className="text-xl font-mono font-bold text-emerald-400">
                ₹{sandboxOrder.amountInr.toLocaleString('en-IN')}
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium tp-muted">Select Test Payment Method</label>
              <div className="grid grid-cols-4 gap-2 text-xs">
                {(['upi', 'netbanking', 'wallet', 'card'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setSandboxMethod(m)}
                    className={`py-2 rounded-lg border uppercase font-mono text-[11px] cursor-pointer ${
                      sandboxMethod === m
                        ? 'border-sky-500 bg-sky-500/15 text-sky-400 font-semibold'
                        : 'tp-border tp-inset tp-muted'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <p className="text-[11px] tp-muted">
                No card details collected or stored. Tests real HMAC-SHA256 verification & webhooks.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                onClick={() => handleSandboxOutcome('captured')}
                disabled={sandboxBusy}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                Simulate Verified Payment Success (Captured)
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleSandboxOutcome('pending')}
                  disabled={sandboxBusy}
                  className="py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  Simulate Pending
                </button>
                <button
                  onClick={() => handleSandboxOutcome('failed')}
                  disabled={sandboxBusy}
                  className="py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  Simulate Failed
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Invoice Modal */}
      {activeInvoice && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border tp-border tp-surface p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b tp-border pb-4">
              <div>
                <div className="text-[11px] font-mono uppercase text-emerald-400">
                  {activeInvoice.is_sandbox ? 'Sandbox Tax-Style Receipt' : 'Subscription Invoice'}
                </div>
                <h3 className="text-lg font-bold tp-text font-mono">
                  {activeInvoice.invoice_number}
                </h3>
              </div>
              <button
                onClick={() => setActiveInvoice(null)}
                className="p-1.5 rounded-lg border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="tp-muted">Issued By</div>
                <div className="font-semibold tp-text">
                  {activeInvoice.issuer || 'TradePilot Analytics Terminal'}
                </div>
              </div>
              <div>
                <div className="tp-muted">Billed To</div>
                <div className="font-semibold tp-text">{activeInvoice.customerName || user?.name}</div>
                <div className="tp-muted">{activeInvoice.customerContact || user?.email}</div>
              </div>
              <div>
                <div className="tp-muted">Plan</div>
                <div className="font-semibold tp-text">{activeInvoice.plan_name}</div>
              </div>
              <div>
                <div className="tp-muted">Status</div>
                <span
                  className={`inline-block text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${statusBadge(
                    activeInvoice.status
                  )}`}
                >
                  {activeInvoice.status}
                </span>
              </div>
              <div>
                <div className="tp-muted">Razorpay Payment Ref</div>
                <div className="font-mono tp-text break-all">{activeInvoice.razorpay_payment_id}</div>
              </div>
              <div>
                <div className="tp-muted">Issued Timestamp</div>
                <div className="tp-text">{formatIst(activeInvoice.issued_at)}</div>
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-inset p-3.5 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="tp-muted">Subscription Validity Period</span>
                <span className="font-mono tp-text">
                  {formatIst(activeInvoice.period_start)} → {formatIst(activeInvoice.period_end)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t tp-border text-sm font-bold tp-text">
                <span>Total Paid ({activeInvoice.currency})</span>
                <span className="font-mono text-emerald-400">
                  ₹{(activeInvoice.amount_paise / 100).toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            <p className="text-[11px] tp-muted">
              Card details are never stored on TradePilot servers. Subscription expires automatically at period end unless renewed manually.
            </p>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Receipt
              </button>
              <button
                onClick={() => setActiveInvoice(null)}
                className="px-4 py-2 rounded-xl border tp-border tp-inset text-xs tp-muted hover:tp-text cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
