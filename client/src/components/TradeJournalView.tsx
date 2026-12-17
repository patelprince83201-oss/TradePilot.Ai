import { useEffect, useState } from 'react';
import { BookOpen, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { MarketInstrument, TradeJournalEntry, UserProfile } from '../types';

interface TradeJournalViewProps {
  instrument: MarketInstrument;
  user: UserProfile | null;
  onRequireAuth: () => void;
}

export function TradeJournalView({
  instrument,
  user,
  onRequireAuth,
}: TradeJournalViewProps) {
  const [entries, setEntries] = useState<TradeJournalEntry[]>([]);
  const [symbol, setSymbol] = useState(instrument.symbol);
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [setupTag, setSetupTag] = useState('EMA Pullback');
  const [entryPrice, setEntryPrice] = useState('');
  const [exitPrice, setExitPrice] = useState('');
  const [pnl, setPnl] = useState('');
  const [thesis, setThesis] = useState('');
  const [lessons, setLessons] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setSymbol(instrument.symbol);
  }, [instrument.symbol]);

  async function loadEntries() {
    if (!user) return;
    setLoading(true);
    try {
      const res = await api.getJournal();
      setEntries(res.entries);
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEntries();
  }, [user]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    try {
      await api.createJournalEntry({
        symbol,
        direction,
        setupTag,
        entryPrice: entryPrice ? Number(entryPrice) : undefined,
        exitPrice: exitPrice ? Number(exitPrice) : undefined,
        pnl: pnl ? Number(pnl) : undefined,
        thesis,
        lessons: lessons || undefined,
      });
      setThesis('');
      setLessons('');
      setEntryPrice('');
      setExitPrice('');
      setPnl('');
      await loadEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save journal entry.');
    }
  }

  async function handleDelete(id: string) {
    await api.deleteJournalEntry(id);
    await loadEntries();
  }

  if (!user) {
    return (
      <div className="rounded-xl border tp-surface p-8 text-center">
        <BookOpen className="w-8 h-8 text-sky-500 mx-auto mb-3" />
        <h3 className="text-base font-semibold tp-text mb-1">Paper Trade Journal</h3>
        <p className="text-sm tp-muted mb-4">
          Sign in to log setups, entry/exit reasoning, and discipline notes for your paper trades.
        </p>
        <button
          onClick={onRequireAuth}
          className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          Sign In to Open Journal
        </button>
      </div>
    );
  }

  const totalPnl = entries.reduce((acc, e) => acc + (e.pnl ?? 0), 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <form onSubmit={handleSubmit} className="rounded-xl border tp-surface p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-sky-500" />
          <h2 className="text-base font-semibold tp-text">Log Journal Entry</h2>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs tp-muted mb-1">Symbol</label>
            <input
              type="text"
              required
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs font-mono tp-text"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">Direction</label>
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'LONG' | 'SHORT')}
              className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs tp-text"
            >
              <option value="LONG">LONG</option>
              <option value="SHORT">SHORT</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">Setup Tag</label>
          <select
            value={setupTag}
            onChange={(e) => setSetupTag(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs tp-text"
          >
            <option value="EMA Pullback">EMA Pullback</option>
            <option value="Breakout">Range Breakout</option>
            <option value="RSI Divergence">RSI Mean Reversion</option>
            <option value="VWAP Reclaim">VWAP Reclaim</option>
            <option value="News Catalyst">News Catalyst</option>
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-[11px] tp-muted mb-1">Entry</label>
            <input
              type="number"
              step="any"
              value={entryPrice}
              onChange={(e) => setEntryPrice(e.target.value)}
              placeholder="Optional"
              className="w-full px-2.5 py-1.5 rounded-lg border tp-border tp-inset text-xs font-mono tp-text"
            />
          </div>
          <div>
            <label className="block text-[11px] tp-muted mb-1">Exit</label>
            <input
              type="number"
              step="any"
              value={exitPrice}
              onChange={(e) => setExitPrice(e.target.value)}
              placeholder="Optional"
              className="w-full px-2.5 py-1.5 rounded-lg border tp-border tp-inset text-xs font-mono tp-text"
            />
          </div>
          <div>
            <label className="block text-[11px] tp-muted mb-1">PnL</label>
            <input
              type="number"
              step="any"
              value={pnl}
              onChange={(e) => setPnl(e.target.value)}
              placeholder="0.00"
              className="w-full px-2.5 py-1.5 rounded-lg border tp-border tp-inset text-xs font-mono tp-text"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">Trade Thesis & Confirmation</label>
          <textarea
            required
            rows={3}
            value={thesis}
            onChange={(e) => setThesis(e.target.value)}
            placeholder="Describe technical structure, invalidation level, and position sizing..."
            className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs tp-text"
          />
        </div>

        <div>
          <label className="block text-xs tp-muted mb-1">Post-Trade Lessons (Optional)</label>
          <input
            type="text"
            value={lessons}
            onChange={(e) => setLessons(e.target.value)}
            placeholder="Followed stop-loss plan / waited for candle close"
            className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs tp-text"
          />
        </div>

        {error && (
          <div className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Save Journal Entry
        </button>
      </form>

      <div className="lg:col-span-2 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border tp-surface p-4">
            <div className="text-xs tp-muted">Logged Setups</div>
            <div className="text-xl font-mono font-semibold tp-text mt-1">{entries.length}</div>
          </div>
          <div className="rounded-xl border tp-surface p-4">
            <div className="text-xs tp-muted">Logged Paper PnL</div>
            <div
              className={`text-xl font-mono font-semibold mt-1 ${
                totalPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {totalPnl >= 0 ? '+' : ''}
              {totalPnl.toFixed(2)}
            </div>
          </div>
        </div>

        <div className="rounded-xl border tp-surface p-5 space-y-3">
          <h3 className="text-xs font-mono uppercase tracking-wider tp-muted">
            Journal History
          </h3>
          {loading ? (
            <div className="py-6 text-center text-xs font-mono tp-muted">Loading entries...</div>
          ) : entries.length === 0 ? (
            <div className="py-6 text-center text-xs tp-muted">
              No journal entries yet. Log your first paper trade setup on the left.
            </div>
          ) : (
            <div className="space-y-2.5">
              {entries.map((e) => (
                <div key={e.id} className="rounded-lg border tp-border tp-inset p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-sm tp-text">{e.symbol}</span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                          e.direction === 'LONG'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {e.direction}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded border tp-border tp-muted">
                        {e.setup_tag}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {e.pnl !== null && (
                        <span
                          className={`text-xs font-mono font-semibold ${
                            e.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {e.pnl >= 0 ? '+' : ''}
                          {e.pnl.toFixed(2)}
                        </span>
                      )}
                      <button
                        onClick={() => handleDelete(e.id)}
                        className="p-1 tp-dim hover:text-rose-500 cursor-pointer"
                        title="Delete entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs tp-text leading-relaxed">{e.thesis}</p>
                  {e.lessons && <p className="text-[11px] tp-muted">Lesson: {e.lessons}</p>}
                  <div className="text-[10px] font-mono tp-dim">
                    {new Date(e.created_at).toLocaleString()}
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
