import { CandlestickChart, Star, Trash2 } from 'lucide-react';
import type { MarketInstrument, QuoteSnapshot, UserProfile } from '../types';

interface WatchlistViewProps {
  user: UserProfile | null;
  catalog: MarketInstrument[];
  quotesMap: Record<string, QuoteSnapshot>;
  watchlist: Set<string>;
  onToggleWatchlist: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onRequireAuth: () => void;
}

export function WatchlistView({
  user,
  catalog,
  quotesMap,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
  onRequireAuth,
}: WatchlistViewProps) {
  if (!user) {
    return (
      <div className="rounded-xl border tp-surface p-8 text-center">
        <Star className="w-8 h-8 text-amber-500 mx-auto mb-3" />
        <h3 className="text-base font-semibold tp-text mb-1">Personal Market Watchlist</h3>
        <p className="text-sm tp-muted mb-4">
          Sign in to sync your starred cryptocurrencies across sessions.
        </p>
        <button
          onClick={onRequireAuth}
          className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          Sign In to Manage Watchlist
        </button>
      </div>
    );
  }

  const starred = catalog.filter(
    (inst) => inst.market === 'CRYPTO' && watchlist.has(inst.symbol)
  );

  return (
    <div className="rounded-xl border tp-surface p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold tp-text">Saved Watchlist ({starred.length})</h2>
          <p className="text-xs tp-muted">
            Click any instrument to open its candlestick chart & AI analysis.
          </p>
        </div>
      </div>

      {starred.length === 0 ? (
        <div className="py-10 text-center text-sm tp-muted">
          Your watchlist is empty. Star instruments from Markets or the Dashboard header.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {starred.map((inst) => {
            const q = quotesMap[inst.symbol];
            return (
              <div
                key={inst.symbol}
                className="rounded-xl border tp-border tp-inset p-4 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-sm tp-text">{inst.symbol}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border tp-border tp-dim">
                      {inst.exchange}
                    </span>
                  </div>
                  <div className="text-xs tp-muted">{inst.displayName}</div>
                  <div className="mt-2 font-mono text-sm font-semibold tp-text">
                    {q?.status === 'LIVE' && q.price !== null
                      ? `${q.currency === 'INR' ? '₹' : '$'}${q.price.toLocaleString()}`
                      : 'Unavailable'}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <button
                    onClick={() => onOpenChart(inst.symbol)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-sky-500/15 text-sky-500 text-xs font-medium cursor-pointer"
                  >
                    <CandlestickChart className="w-3.5 h-3.5" />
                    Chart
                  </button>
                  <button
                    onClick={() => onToggleWatchlist(inst.symbol)}
                    className="inline-flex items-center gap-1 text-xs tp-dim hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
