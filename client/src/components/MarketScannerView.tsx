import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, ScanLine, TrendingDown, TrendingUp } from 'lucide-react';
import { api } from '../api';
import type { ScannerRow, Timeframe } from '../types';

interface MarketScannerViewProps {
  onSelectSymbol: (symbol: string) => void;
}

export function MarketScannerView({ onSelectSymbol }: MarketScannerViewProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [rows, setRows] = useState<ScannerRow[]>([]);
  const [unconfiguredCount, setUnconfiguredCount] = useState(0);
  const [filter, setFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'OVERSOLD' | 'OVERBOUGHT'>('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runScan(tf: Timeframe) {
    setLoading(true);
    setError('');
    try {
      const res = await api.getScanner(tf);
      setRows(res.rows);
      setUnconfiguredCount(res.unconfiguredCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Market scan failed.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    runScan(timeframe);
  }, [timeframe]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (filter === 'BULLISH') return r.trendBias === 'BULLISH';
      if (filter === 'BEARISH') return r.trendBias === 'BEARISH';
      if (filter === 'OVERSOLD') return r.rsi14 !== null && r.rsi14 <= 35;
      if (filter === 'OVERBOUGHT') return r.rsi14 !== null && r.rsi14 >= 65;
      return true;
    });
  }, [rows, filter]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border tp-surface p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ScanLine className="w-5 h-5 text-sky-500" />
            <h2 className="text-lg font-semibold tp-text">Live Technical Market Scanner</h2>
          </div>
          <p className="text-xs tp-muted mt-1">
            Scans all live feeds ({rows.length} active; {unconfiguredCount} Indian symbols awaiting licensed API key) on real {timeframe} OHLCV bars.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as Timeframe)}
            className="px-3 py-2 rounded-lg border tp-border tp-inset text-xs font-mono tp-text"
          >
            <option value="15m">15m</option>
            <option value="1h">1h</option>
            <option value="4h">4h</option>
            <option value="1d">1d</option>
          </select>
          <button
            onClick={() => runScan(timeframe)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {loading ? 'Scanning...' : 'Refresh Scan'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['ALL', 'All Live'],
            ['BULLISH', 'Bullish EMA (9>21)'],
            ['BEARISH', 'Bearish EMA (9<21)'],
            ['OVERSOLD', 'RSI Oversold (<=35)'],
            ['OVERBOUGHT', 'RSI Overbought (>=65)'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
              filter === id
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                : 'tp-surface tp-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}

      <div className="rounded-xl border tp-surface overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs font-mono tp-muted">
            Computing live multi-symbol indicators...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs tp-muted">
            No live instruments match the selected scanner filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono text-left">
              <thead className="tp-elevated border-b tp-border tp-dim">
                <tr>
                  <th className="py-3 px-4">Symbol</th>
                  <th className="py-3 px-4">Exchange</th>
                  <th className="py-3 px-4">Last Price</th>
                  <th className="py-3 px-4">24h %</th>
                  <th className="py-3 px-4">RSI (14)</th>
                  <th className="py-3 px-4">EMA 9 / 21</th>
                  <th className="py-3 px-4">Trend Bias</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y tp-border">
                {filtered.map((row) => (
                  <tr key={row.symbol} className="hover:bg-slate-500/5">
                    <td className="py-3 px-4">
                      <div className="font-semibold tp-text">{row.symbol}</div>
                      <div className="text-[11px] font-sans tp-dim">{row.displayName}</div>
                    </td>
                    <td className="py-3 px-4 tp-muted">{row.exchange}</td>
                    <td className="py-3 px-4 tp-text tabular-nums">
                      {row.price !== null
                        ? `${row.currency === 'INR' ? '₹' : '$'}${row.price.toLocaleString()}`
                        : '—'}
                    </td>
                    <td
                      className={`py-3 px-4 tabular-nums ${
                        (row.changePercent ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {row.changePercent !== null
                        ? `${row.changePercent >= 0 ? '+' : ''}${row.changePercent.toFixed(2)}%`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 tp-text tabular-nums">
                      {row.rsi14 !== null ? row.rsi14.toFixed(1) : '—'}
                    </td>
                    <td className="py-3 px-4 tp-muted tabular-nums">
                      {row.ema9 !== null && row.ema21 !== null
                        ? `${row.ema9.toFixed(2)} / ${row.ema21.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] ${
                          row.trendBias === 'BULLISH'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : row.trendBias === 'BEARISH'
                              ? 'bg-rose-500/15 text-rose-500'
                              : 'tp-inset tp-muted'
                        }`}
                      >
                        {row.trendBias === 'BULLISH' && <TrendingUp className="w-3 h-3" />}
                        {row.trendBias === 'BEARISH' && <TrendingDown className="w-3 h-3" />}
                        {row.trendBias}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => onSelectSymbol(row.symbol)}
                        className="px-2.5 py-1 rounded bg-sky-500/15 text-sky-500 hover:bg-sky-500/25 font-sans font-medium cursor-pointer"
                      >
                        Open Chart
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
