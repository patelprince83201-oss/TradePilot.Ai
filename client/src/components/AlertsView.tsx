import { useEffect, useState } from 'react';
import { Bell, BellRing, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { MarketInstrument, QuoteSnapshot, UserProfile } from '../types';
import { NotificationSettingsCard } from './NotificationSettingsCard';

interface AlertsViewProps {
  instrument: MarketInstrument;
  quote: QuoteSnapshot | undefined;
  user: UserProfile | null;
  onRequireAuth: () => void;
}

export function AlertsView({ instrument, quote, user, onRequireAuth }: AlertsViewProps) {
  const [alerts, setAlerts] = useState<
    Array<{
      id: string;
      symbol: string;
      condition_type: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PRICE_CROSS';
      threshold: number;
      status: string;
      note: string | null;
      last_triggered_at: string | null;
    }>
  >([]);
  const [events, setEvents] = useState<
    Array<{
      id: string;
      symbol: string;
      message: string;
      triggered_price: number;
      created_at: string;
    }>
  >([]);
  const [conditionType, setConditionType] = useState<'PRICE_ABOVE' | 'PRICE_BELOW'>('PRICE_ABOVE');
  const [threshold, setThreshold] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    if (!user) return;
    try {
      const res = await api.getAlerts();
      setAlerts(res.alerts);
      setEvents(res.events);
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    refresh();
  }, [user]);

  useEffect(() => {
    if (quote?.price && !threshold) {
      setThreshold(String(Number((quote.price * 1.01).toFixed(2))));
    }
  }, [quote?.symbol]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    try {
      await api.createAlert({
        symbol: instrument.symbol,
        conditionType,
        threshold: Number(threshold),
        note: note || undefined,
      });
      setNote('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create alert.');
    }
  }

  async function handleDelete(id: string) {
    await api.deleteAlert(id);
    await refresh();
  }

  if (!user) {
    return (
      <div className="rounded-xl border tp-border tp-surface p-8 text-center">
        <Bell className="w-8 h-8 text-amber-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold tp-text mb-1">Real-Time Market Alerts</h3>
        <p className="text-sm tp-muted mb-4">
          Sign in to set real-time WebSocket price alerts evaluated strictly against live market quotes.
        </p>
        <button
          onClick={onRequireAuth}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          Sign In to Manage Alerts
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-3">
        <NotificationSettingsCard
          user={user}
          symbol={instrument.symbol}
          compact
          onRequireAuth={onRequireAuth}
        />
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-xl border tp-border tp-surface p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Bell className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-base font-semibold tp-text">Create Price Alert</h2>
            <p className="text-xs tp-muted">
              {instrument.symbol} (Current:{' '}
              {quote?.price ? `${quote.price.toLocaleString()} ${quote.currency}` : 'Unavailable'})
            </p>
          </div>
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">Condition</label>
          <select
            value={conditionType}
            onChange={(e) => setConditionType(e.target.value as 'PRICE_ABOVE' | 'PRICE_BELOW')}
            className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
          >
            <option value="PRICE_ABOVE">Price Crosses Above (&ge;)</option>
            <option value="PRICE_BELOW">Price Drops Below (&le;)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">
            Target Threshold ({instrument.quoteCurrency})
          </label>
          <input
            type="number"
            step="any"
            required
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
          />
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">Memo (Optional)</label>
          <input
            type="text"
            maxLength={160}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Breakout watch / Support retest"
            className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
          />
        </div>

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Create Alert
        </button>
      </form>

      <div className="lg:col-span-2 space-y-4">
        <div className="rounded-xl border tp-border tp-surface p-5">
          <h3 className="text-xs font-mono uppercase tracking-wider tp-muted mb-3">
            Configured Alerts ({alerts.length})
          </h3>
          {alerts.length === 0 ? (
            <p className="text-xs tp-dim">No alerts created yet.</p>
          ) : (
            <div className="space-y-2">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-3 rounded-lg border tp-border tp-inset px-3.5 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-sm tp-text">{a.symbol}</span>
                      <span className="text-xs tp-muted font-mono">
                        {a.condition_type === 'PRICE_CROSS'
                          ? '⇄'
                          : a.condition_type === 'PRICE_ABOVE'
                            ? '≥'
                            : '≤'}{' '}
                        {a.threshold}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase ${
                          a.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {a.status}
                      </span>
                    </div>
                    {a.note && <p className="text-xs tp-dim mt-0.5">{a.note}</p>}
                  </div>
                  <button
                    onClick={() => handleDelete(a.id)}
                    className="p-1.5 tp-dim hover:text-rose-400 cursor-pointer"
                    title="Delete alert"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border tp-border tp-surface p-5">
          <div className="flex items-center gap-2 mb-3">
            <BellRing className="w-4 h-4 text-amber-400" />
            <h3 className="text-xs font-mono uppercase tracking-wider tp-muted">
              Triggered Alert Events
            </h3>
          </div>
          {events.length === 0 ? (
            <p className="text-xs tp-dim">No alerts have triggered yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs"
                >
                  <div className="text-amber-200 font-medium">{ev.message}</div>
                  <div className="tp-dim font-mono text-[10px] mt-0.5">
                    {new Date(ev.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
