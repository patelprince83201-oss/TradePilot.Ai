import { useEffect, useState } from 'react';
import { RotateCcw, ShieldAlert, Wallet } from 'lucide-react';
import { api } from '../api';
import type { MarketInstrument, PaperPortfolio, QuoteSnapshot, UserProfile } from '../types';

interface PaperTradingViewProps {
  instrument: MarketInstrument;
  quote: QuoteSnapshot | undefined;
  user: UserProfile | null;
  onRequireAuth: () => void;
}

export function PaperTradingView({
  instrument,
  quote,
  user,
  onRequireAuth,
}: PaperTradingViewProps) {
  const [portfolio, setPortfolio] = useState<PaperPortfolio | null>(null);
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [quantity, setQuantity] = useState('0.1');
  const [limitPrice, setLimitPrice] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadPortfolio() {
    if (!user) return;
    try {
      const data = await api.getPortfolio();
      setPortfolio(data);
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    loadPortfolio();
  }, [user, quote?.price]);

  async function handleOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await api.placePaperOrder({
        symbol: instrument.symbol,
        side,
        orderType,
        quantity: Number(quantity),
        limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
      });
      setStatusMsg(
        `${res.executionNotice} (${res.status}${
          res.executedPrice ? ` @ ${res.executedPrice}` : ''
        })`
      );
      await loadPortfolio();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Paper order failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (!user) return;
    setBusy(true);
    try {
      const res = await api.resetPaperAccount();
      setStatusMsg(res.message);
      await loadPortfolio();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            <strong>PAPER TRADING ONLY — NO LIVE ORDER EXECUTION:</strong> Orders simulate against
            verified real market prices with virtual funds. TradePilot never places live broker or
            exchange orders.
          </span>
        </div>
        {user && (
          <button
            onClick={handleReset}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-slate-700 text-xs tp-text cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Virtual Wallet
          </button>
        )}
      </div>

      {!user ? (
        <div className="rounded-xl border tp-border tp-surface p-8 text-center">
          <p className="text-sm tp-muted mb-4">
            Sign in or launch the Sandbox Paper Trader to practice with ₹10,00,000 INR + $25,000 USD
            virtual capital on real market prices.
          </p>
          <button
            onClick={onRequireAuth}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold cursor-pointer"
          >
            Launch Paper Trading Desk
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Order Ticket */}
          <form
            onSubmit={handleOrder}
            className="rounded-xl border tp-border tp-surface p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tp-text">Paper Order Ticket</h3>
              <span className="text-xs font-mono tp-muted">{instrument.symbol}</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['BUY', 'SELL'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSide(s)}
                  className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                    side === s
                      ? s === 'BUY'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-rose-500 text-white'
                      : 'tp-inset border tp-border tp-muted'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['MARKET', 'LIMIT'] as const).map((ot) => (
                <button
                  key={ot}
                  type="button"
                  onClick={() => setOrderType(ot)}
                  className={`py-1.5 rounded-lg text-xs font-mono transition cursor-pointer ${
                    orderType === ot
                      ? 'bg-sky-500/20 border border-sky-500/40 text-sky-300'
                      : 'tp-inset border tp-border tp-muted'
                  }`}
                >
                  {ot}
                </button>
              ))}
            </div>

            <div className="rounded-lg tp-inset border tp-border p-3 flex justify-between text-xs font-mono">
              <span className="tp-muted">Real Market Price</span>
              <span className="tp-text font-semibold">
                {quote?.status === 'LIVE' && quote.price !== null
                  ? `${quote.price.toLocaleString()} ${quote.currency}`
                  : 'Feed Unavailable'}
              </span>
            </div>

            <div>
              <label className="block text-xs tp-muted mb-1">Quantity</label>
              <input
                type="number"
                step="any"
                min="0.0001"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
              />
            </div>

            {orderType === 'LIMIT' && (
              <div>
                <label className="block text-xs tp-muted mb-1">
                  Limit Price ({instrument.quoteCurrency})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
                />
              </div>
            )}

            {errorMsg && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
                {errorMsg}
              </div>
            )}
            {statusMsg && (
              <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-2.5">
                {statusMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || quote?.status !== 'LIVE'}
              className={`w-full py-2.5 rounded-xl font-semibold text-sm transition cursor-pointer disabled:opacity-40 ${
                side === 'BUY'
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  : 'bg-rose-500 hover:bg-rose-400 text-white'
              }`}
            >
              Submit Paper {side} Order
            </button>
          </form>

          {/* Balances, Positions & Orders */}
          <div className="lg:col-span-2 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border tp-border tp-surface p-4 flex items-center justify-between">
                <div>
                  <div className="text-xs tp-muted">Virtual USD Wallet (Crypto)</div>
                  <div className="text-xl font-mono font-semibold tp-text mt-1 tabular-nums">
                    ${portfolio ? portfolio.cashUsd.toLocaleString() : '—'}
                  </div>
                </div>
                <Wallet className="w-6 h-6 text-sky-400" />
              </div>

              <div className="rounded-xl border tp-border tp-surface p-4 flex items-center justify-between">
                <div>
                  <div className="text-xs tp-muted">Virtual INR Wallet (NSE/BSE)</div>
                  <div className="text-xl font-mono font-semibold tp-text mt-1 tabular-nums">
                    ₹{portfolio ? portfolio.cashInr.toLocaleString('en-IN') : '—'}
                  </div>
                </div>
                <Wallet className="w-6 h-6 text-emerald-400" />
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-5">
              <h3 className="text-xs font-mono uppercase tracking-wider tp-muted mb-3">
                Open Paper Positions (Real-Time Mark-to-Market)
              </h3>
              {portfolio && portfolio.positions.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono text-left">
                    <thead className="tp-dim border-b tp-border">
                      <tr>
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 pr-3">Qty</th>
                        <th className="py-2 pr-3">Avg Entry</th>
                        <th className="py-2 pr-3">Live Price</th>
                        <th className="py-2">Unrealized PnL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y tp-border">
                      {portfolio.positions.map((pos) => (
                        <tr key={pos.id} className="tp-text">
                          <td className="py-2 pr-3 font-semibold">{pos.symbol}</td>
                          <td className="py-2 pr-3">{pos.quantity}</td>
                          <td className="py-2 pr-3">
                            {pos.avg_entry_price.toFixed(2)} {pos.currency}
                          </td>
                          <td className="py-2 pr-3">
                            {pos.currentPrice !== null ? pos.currentPrice.toFixed(2) : 'Unavailable'}
                          </td>
                          <td
                            className={`py-2 font-semibold ${
                              (pos.unrealizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {pos.unrealizedPnl !== null
                              ? `${pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)} (${pos.unrealizedPnlPct}%)`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs tp-dim">No open paper positions yet.</p>
              )}
            </div>

            <div className="rounded-xl border tp-border tp-surface p-5">
              <h3 className="text-xs font-mono uppercase tracking-wider tp-muted mb-3">
                Recent Paper Orders
              </h3>
              {portfolio && portfolio.orders.length > 0 ? (
                <div className="overflow-x-auto max-h-56">
                  <table className="w-full text-xs font-mono text-left">
                    <thead className="tp-dim border-b tp-border">
                      <tr>
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 pr-3">Side</th>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3">Qty</th>
                        <th className="py-2 pr-3">Fill Price</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y tp-border">
                      {portfolio.orders.map((o) => (
                        <tr key={o.id} className="tp-muted">
                          <td className="py-1.5 pr-3 tp-text">{o.symbol}</td>
                          <td
                            className={`py-1.5 pr-3 ${
                              o.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {o.side}
                          </td>
                          <td className="py-1.5 pr-3">{o.order_type}</td>
                          <td className="py-1.5 pr-3">{o.quantity}</td>
                          <td className="py-1.5 pr-3">
                            {o.executed_price !== null ? o.executed_price.toLocaleString() : '—'}
                          </td>
                          <td className="py-1.5">{o.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs tp-dim">No paper orders placed yet.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
