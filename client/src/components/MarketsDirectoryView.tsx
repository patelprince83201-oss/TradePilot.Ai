import { useState } from 'react';
import { CandlestickChart, Star } from 'lucide-react';
import type { MarketCategory, MarketInstrument, QuoteSnapshot } from '../types';

interface MarketsDirectoryViewProps {
  catalog: MarketInstrument[];
  quotesMap: Record<string, QuoteSnapshot>;
  watchlist: Set<string>;
  onToggleWatchlist: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

const CATEGORIES: Array<{ id: 'ALL' | MarketCategory; label: string }> = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'CRYPTO', label: 'Cryptocurrencies' },
  { id: 'INDIA_INDEX', label: 'Indian Indices' },
  { id: 'NSE_STOCK', label: 'NSE Equities' },
  { id: 'BSE_STOCK', label: 'BSE Equities' },
];

export function MarketsDirectoryView({
  catalog,
  quotesMap,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
}: MarketsDirectoryViewProps) {
  const [cat, setCat] = useState<'ALL' | MarketCategory>('ALL');

  const rows = catalog.filter((c) => cat === 'ALL' || c.market === cat);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border tp-surface p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tp-text">Supported Markets Directory</h2>
          <p className="text-xs tp-muted mt-0.5">
            NSE, BSE, NIFTY, BANKNIFTY, SENSEX & Cryptocurrencies with explicit data licensing status.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCat(c.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                cat === c.id
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-500'
                  : 'tp-inset tp-border tp-muted'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border tp-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono text-left">
            <thead className="tp-elevated border-b tp-border tp-dim">
              <tr>
                <th className="py-3 px-4">Symbol</th>
                <th className="py-3 px-4">Exchange</th>
                <th className="py-3 px-4">Last Price</th>
                <th className="py-3 px-4">24h %</th>
                <th className="py-3 px-4">Feed Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y tp-border">
              {rows.map((inst) => {
                const q = quotesMap[inst.symbol];
                const isStar = watchlist.has(inst.symbol);
                return (
                  <tr key={inst.symbol} className="hover:bg-slate-500/5">
                    <td className="py-3 px-4">
                      <div className="font-semibold tp-text">{inst.symbol}</div>
                      <div className="text-[11px] font-sans tp-dim">{inst.displayName}</div>
                    </td>
                    <td className="py-3 px-4 tp-muted">{inst.exchange}</td>
                    <td className="py-3 px-4 tp-text tabular-nums">
                      {q?.status === 'LIVE' && q.price !== null
                        ? `${q.currency === 'INR' ? '₹' : '$'}${q.price.toLocaleString()}`
                        : '—'}
                    </td>
                    <td
                      className={`py-3 px-4 tabular-nums ${
                        q?.changePercent === null || q?.changePercent === undefined
                          ? 'tp-dim'
                          : q.changePercent >= 0
                            ? 'text-emerald-500'
                            : 'text-rose-500'
                      }`}
                    >
                      {q?.changePercent !== null && q?.changePercent !== undefined
                        ? `${q.changePercent >= 0 ? '+' : ''}${q.changePercent.toFixed(2)}%`
                        : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] ${
                          q?.status === 'LIVE'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {q?.status === 'LIVE' ? 'LIVE' : 'KEY REQUIRED'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      <button
                        onClick={() => onToggleWatchlist(inst.symbol)}
                        className={`p-1.5 rounded border tp-border cursor-pointer ${
                          isStar ? 'text-amber-500' : 'tp-dim'
                        }`}
                        title="Toggle Watchlist"
                      >
                        <Star className="w-3.5 h-3.5 inline" />
                      </button>
                      <button
                        onClick={() => onOpenChart(inst.symbol)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-sky-500/15 text-sky-500 hover:bg-sky-500/25 font-sans font-medium cursor-pointer"
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                        Chart
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
