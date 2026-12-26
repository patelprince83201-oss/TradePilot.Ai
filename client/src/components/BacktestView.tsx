import { useEffect, useRef, useState } from 'react';
import {
  ColorType,
  createChart,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { AlertTriangle, FlaskConical, Play, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { useTheme } from '../theme';
import type { BacktestResult, MarketInstrument, Timeframe, UserProfile } from '../types';

interface BacktestViewProps {
  instrument: MarketInstrument;
  catalog: MarketInstrument[];
  user: UserProfile | null;
  onRequireAuth: () => void;
}

export function BacktestView({
  instrument,
  catalog,
  user,
  onRequireAuth,
}: BacktestViewProps) {
  const [selectedSymbol, setSelectedSymbol] = useState(instrument.symbol);
  const [strategy, setStrategy] = useState('EMA_CROSSOVER');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');

  const todayStr = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400 * 1000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(thirtyDaysAgo);
  const [endDate, setEndDate] = useState(todayStr);

  const [initialCapital, setInitialCapital] = useState(100000);
  const [positionSizePct, setPositionSizePct] = useState(100);
  const [stopLossPct, setStopLossPct] = useState(2);
  const [takeProfitPct, setTakeProfitPct] = useState(5);
  const [brokerageBps, setBrokerageBps] = useState(10);
  const [taxBps, setTaxBps] = useState(5);
  const [slippageBps, setSlippageBps] = useState(5);
  const [fastPeriod, setFastPeriod] = useState(9);
  const [slowPeriod, setSlowPeriod] = useState(21);
  const [rsiPeriod, setRsiPeriod] = useState(14);
  const [rsiOversold, setRsiOversold] = useState(30);
  const [rsiOverbought, setRsiOverbought] = useState(70);

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [dataSource, setDataSource] = useState('');
  const [history, setHistory] = useState<
    Array<{
      id: string;
      symbol: string;
      timeframe: string;
      strategy: string;
      metrics: {
        totalReturnPct: number;
        maxDrawdownPct: number;
        sharpeRatio: number;
        winRatePct: number;
        totalTrades: number;
      };
      createdAt: string;
    }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const tradesChartRef = useRef<HTMLDivElement | null>(null);
  const equityChartRef = useRef<HTMLDivElement | null>(null);
  const { resolved } = useTheme();
  const isDark = resolved === 'dark';

  useEffect(() => {
    setSelectedSymbol(instrument.symbol);
  }, [instrument.symbol]);

  const activeInst =
    catalog.find((c) => c.symbol === selectedSymbol) || instrument;

  useEffect(() => {
    if (!user) return;
    api
      .getBacktestHistory()
      .then((res) => setHistory(res.runs))
      .catch(() => {});
  }, [user]);

  // 1. Render Trades on Historical Candlestick Chart
  useEffect(() => {
    const container = tradesChartRef.current;
    if (!container || !result || result.candles.length === 0) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#080D16' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
        horzLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
      },
      width: container.clientWidth,
      height: 290,
      timeScale: { timeVisible: true },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    });

    candleSeries.setData(
      result.candles.map((b) => ({
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    const markers: SeriesMarker<Time>[] = [];
    for (const t of result.trades) {
      markers.push({
        time: t.entryTime as UTCTimestamp,
        position: 'belowBar',
        color: '#3B82F6',
        shape: 'arrowUp',
        text: `BUY @ ${t.entryPrice.toFixed(t.entryPrice < 10 ? 4 : 1)}`,
      });
      markers.push({
        time: t.exitTime as UTCTimestamp,
        position: 'aboveBar',
        color: t.pnl >= 0 ? '#10B981' : '#EF4444',
        shape: 'arrowDown',
        text: `${t.pnl >= 0 ? 'WIN' : 'LOSS'} ${t.returnPct >= 0 ? '+' : ''}${t.returnPct}%`,
      });
    }
    markers.sort((a, b) => Number(a.time) - Number(b.time));
    candleSeries.setMarkers(markers);

    chart.timeScale().fitContent();
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: 290 });
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [result, isDark]);

  // 2. Render Equity Curve
  useEffect(() => {
    const container = equityChartRef.current;
    if (!container || !result || result.equityCurve.length === 0) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#080D16' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
        horzLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
      },
      width: container.clientWidth,
      height: 200,
    });

    const area = chart.addAreaSeries({
      lineColor: result.totalReturnPct >= 0 ? '#10B981' : '#EF4444',
      topColor:
        result.totalReturnPct >= 0 ? 'rgba(16, 185, 129, 0.32)' : 'rgba(239, 68, 68, 0.32)',
      bottomColor: 'rgba(8, 13, 22, 0.0)',
      lineWidth: 2,
    });
    area.setData(
      result.equityCurve.map((pt) => ({
        time: pt.time as UTCTimestamp,
        value: pt.equity,
      }))
    );
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: 200 });
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [result, isDark]);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.runBacktest({
        symbol: selectedSymbol,
        timeframe,
        strategy,
        startDate,
        endDate,
        initialCapital,
        positionSizePct,
        stopLossPct,
        takeProfitPct,
        brokerageBps,
        taxBps,
        slippageBps,
        fastPeriod,
        slowPeriod,
        rsiPeriod,
        rsiOversold,
        rsiOverbought,
      });
      setResult(res.result);
      setDataSource(res.dataSource);
      const hist = await api.getBacktestHistory();
      setHistory(hist.runs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      {/* Parameters & Cost Model Panel */}
      <form
        onSubmit={handleRun}
        className="rounded-xl border tp-border tp-surface p-5 space-y-3.5"
      >
        <div className="flex items-center gap-2">
          <FlaskConical className="w-5 h-5 text-emerald-400" />
          <div>
            <h2 className="text-base font-semibold tp-text">Backtesting Lab</h2>
            <p className="text-xs tp-muted">
              Causal closed-bar signals · Executed at next-bar open
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="col-span-2">
            <label className="block text-xs tp-muted mb-1">Instrument</label>
            <select
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-xs font-mono tp-text"
            >
              {(catalog.length > 0 ? catalog.filter((c) => c.market === 'CRYPTO') : [instrument]).map((c) => (
                <option key={c.symbol} value={c.symbol}>
                  {c.symbol} — {c.displayName} ({c.exchange})
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2">
            <label className="block text-xs tp-muted mb-1">Strategy</label>
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-xs tp-text"
            >
              <option value="EMA_CROSSOVER">EMA Crossover (Trend)</option>
              <option value="RSI_MEAN_REVERSION">RSI Mean Reversion</option>
              <option value="MACD_MOMENTUM">MACD Histogram Momentum</option>
              <option value="BOLLINGER_BREAKOUT">Bollinger Band Breakout</option>
              <option value="SUPERTREND_FOLLOW">Supertrend Trend-Follow</option>
            </select>
          </div>

          <div>
            <label className="block text-xs tp-muted mb-1">Timeframe</label>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            >
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="30m">30m</option>
              <option value="1h">1H</option>
              <option value="2h">2H</option>
              <option value="4h">4H</option>
            </select>
          </div>

          <div>
            <label className="block text-xs tp-muted mb-1">
              Initial Capital ({activeInst.quoteCurrency})
            </label>
            <input
              type="number"
              min={100}
              value={initialCapital}
              onChange={(e) => setInitialCapital(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>

          <div>
            <label className="block text-xs tp-muted mb-1">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>

          {strategy === 'EMA_CROSSOVER' && (
            <>
              <div>
                <label className="block text-xs tp-muted mb-1">Fast EMA</label>
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={fastPeriod}
                  onChange={(e) => setFastPeriod(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                />
              </div>
              <div>
                <label className="block text-xs tp-muted mb-1">Slow EMA</label>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={slowPeriod}
                  onChange={(e) => setSlowPeriod(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                />
              </div>
            </>
          )}

          {strategy === 'RSI_MEAN_REVERSION' && (
            <>
              <div>
                <label className="block text-xs tp-muted mb-1">RSI Period</label>
                <input
                  type="number"
                  min={4}
                  max={50}
                  value={rsiPeriod}
                  onChange={(e) => setRsiPeriod(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                />
              </div>
              <div>
                <label className="block text-xs tp-muted mb-1">OS / OB</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min={5}
                    max={45}
                    value={rsiOversold}
                    onChange={(e) => setRsiOversold(Number(e.target.value))}
                    className="w-1/2 px-2 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                  />
                  <input
                    type="number"
                    min={55}
                    max={95}
                    value={rsiOverbought}
                    onChange={(e) => setRsiOverbought(Number(e.target.value))}
                    className="w-1/2 px-2 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs tp-muted mb-1">Stop Loss %</label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={50}
              value={stopLossPct}
              onChange={(e) => setStopLossPct(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">Take Profit %</label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={200}
              value={takeProfitPct}
              onChange={(e) => setTakeProfitPct(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>

          <div>
            <label className="block text-xs tp-muted mb-1">Position Size %</label>
            <input
              type="number"
              min={10}
              max={100}
              value={positionSizePct}
              onChange={(e) => setPositionSizePct(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">Brokerage (bps)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={brokerageBps}
              onChange={(e) => setBrokerageBps(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">Taxes / Levies (bps)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={taxBps}
              onChange={(e) => setTaxBps(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
          <div>
            <label className="block text-xs tp-muted mb-1">Slippage (bps)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={slippageBps}
              onChange={(e) => setSlippageBps(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
            />
          </div>
        </div>

        {error && (
          <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition cursor-pointer disabled:opacity-50"
        >
          <Play className="w-4 h-4" />
          {loading
            ? 'Running Historical Backtest...'
            : user
              ? 'Run Historical Backtest'
              : 'Sign In to Backtest'}
        </button>
      </form>

      {/* Results, Chart Markers, Equity Curve & Assumptions */}
      <div className="xl:col-span-2 space-y-4">
        {result ? (
          <div className="rounded-xl border tp-border tp-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold tp-text">
                {result.symbol} · {result.strategy} ({result.barsAnalyzed} real {result.timeframe} bars)
              </h3>
              <span className="text-[11px] tp-muted font-mono">Source: {dataSource}</span>
            </div>

            {/* KPI Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {[
                {
                  label: 'Net Return (After Costs)',
                  val: `${result.totalReturnPct >= 0 ? '+' : ''}${result.totalReturnPct}%`,
                  color: result.totalReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500',
                },
                {
                  label: 'Gross Return / Costs',
                  val: `${result.grossReturnPct >= 0 ? '+' : ''}${result.grossReturnPct}% / -${result.totalCostsPaid.toLocaleString()}`,
                  color: 'tp-text',
                },
                {
                  label: 'Wins / Losses',
                  val: `${result.wins}W / ${result.losses}L (${result.totalTrades})`,
                  color: 'tp-text',
                },
                {
                  label: 'Win Rate',
                  val: `${result.winRatePct}%`,
                  color: 'text-amber-500',
                },
                {
                  label: 'Profit Factor',
                  val: result.profitFactor.toFixed(2),
                  color: 'text-sky-500',
                },
                {
                  label: 'Avg Risk : Reward',
                  val: `1 : ${result.avgRiskReward.toFixed(2)}`,
                  color: 'text-sky-500',
                },
                {
                  label: 'Max Drawdown',
                  val: `-${result.maxDrawdownPct}%`,
                  color: 'text-rose-500',
                },
                {
                  label: 'Final Equity',
                  val: result.finalCapital.toLocaleString(),
                  color: 'tp-text',
                },
                {
                  label: 'Sharpe Ratio',
                  val: result.sharpeRatio.toFixed(2),
                  color: 'tp-muted',
                },
                {
                  label: 'Sample Size',
                  val: `${result.barsAnalyzed} bars`,
                  color: 'tp-muted',
                },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-lg border tp-border tp-inset p-2.5">
                  <div className="text-[10px] tp-dim">{kpi.label}</div>
                  <div className={`text-xs font-mono font-semibold mt-0.5 tabular-nums ${kpi.color}`}>
                    {kpi.val}
                  </div>
                </div>
              ))}
            </div>

            {result.sampleSizeWarning && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-center gap-2 text-xs text-amber-500">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{result.sampleSizeWarning}</span>
              </div>
            )}

            {/* Trades plotted directly on historical candlestick chart */}
            <div>
              <div className="text-[11px] font-mono uppercase tp-muted mb-1.5">
                Historical Trades on Chart (Blue ▲ Entry · Green/Red ▼ Exit)
              </div>
              <div
                ref={tradesChartRef}
                className="w-full h-[290px] rounded-lg overflow-hidden border tp-border"
              />
            </div>

            {/* Equity Curve */}
            <div>
              <div className="text-[11px] font-mono uppercase tp-muted mb-1.5">
                Net Equity Curve (After Brokerage, Taxes & Slippage)
              </div>
              <div
                ref={equityChartRef}
                className="w-full h-[200px] rounded-lg overflow-hidden border tp-border"
              />
            </div>

            {/* Mandatory Test Period, Assumptions & Non-Guarantee Disclaimer */}
            <div className="rounded-xl border tp-border tp-inset p-3.5 text-[11px] space-y-1.5">
              <div className="font-semibold tp-text flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                Test Period, Sample Size & Execution Assumptions
              </div>
              <div className="font-mono tp-muted">
                Period: {new Date(result.testPeriod.startIso).toLocaleDateString()} →{' '}
                {new Date(result.testPeriod.endIso).toLocaleDateString()} · Strategy:{' '}
                {result.strategy} · Sample: {result.barsAnalyzed} bars / {result.totalTrades} trades
              </div>
              <div className="tp-muted">
                {result.assumptions.executionModel} Costs: Brokerage{' '}
                {result.assumptions.brokerageBps} bps + Taxes {result.assumptions.taxBps} bps +
                Slippage {result.assumptions.slippageBps} bps per side.{' '}
                {result.assumptions.stopLossRule}
              </div>
              <div className="text-amber-500 font-medium">{result.disclaimer}</div>
            </div>

            {/* Trade Execution Table */}
            <div>
              <h4 className="text-xs font-mono uppercase tracking-wider tp-muted mb-2">
                Trade Log (Latest {Math.min(result.trades.length, 30)})
              </h4>
              <div className="overflow-x-auto max-h-56">
                <table className="w-full text-xs font-mono text-left">
                  <thead className="tp-dim border-b tp-border">
                    <tr>
                      <th className="py-2 pr-3">Entry</th>
                      <th className="py-2 pr-3">Exit</th>
                      <th className="py-2 pr-3">Qty</th>
                      <th className="py-2 pr-3">Costs</th>
                      <th className="py-2 pr-3">Net PnL</th>
                      <th className="py-2 pr-3">Return</th>
                      <th className="py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y tp-border">
                    {result.trades.slice(-30).reverse().map((t, idx) => (
                      <tr key={idx} className="tp-muted">
                        <td className="py-1.5 pr-3">{t.entryPrice.toLocaleString()}</td>
                        <td className="py-1.5 pr-3">{t.exitPrice.toLocaleString()}</td>
                        <td className="py-1.5 pr-3">{t.quantity}</td>
                        <td className="py-1.5 pr-3 text-amber-500">-{t.costsPaid.toFixed(2)}</td>
                        <td
                          className={`py-1.5 pr-3 ${
                            t.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {t.pnl >= 0 ? '+' : ''}
                          {t.pnl.toFixed(2)}
                        </td>
                        <td
                          className={`py-1.5 pr-3 ${
                            t.returnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {t.returnPct >= 0 ? '+' : ''}
                          {t.returnPct}%
                        </td>
                        <td className="py-1.5 tp-muted">{t.exitReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border tp-border tp-surface p-10 text-center text-sm tp-muted">
            Select an instrument, strategy, historical date range, and realistic cost parameters on
            the left to run a zero-lookahead backtest.
          </div>
        )}

        {history.length > 0 && (
          <div className="rounded-xl border tp-border tp-surface p-5">
            <h3 className="text-xs font-mono uppercase tracking-wider tp-muted mb-3">
              Saved Backtest Runs
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono text-left">
                <thead className="tp-dim border-b tp-border">
                  <tr>
                    <th className="py-2 pr-3">Symbol</th>
                    <th className="py-2 pr-3">Strategy</th>
                    <th className="py-2 pr-3">TF</th>
                    <th className="py-2 pr-3">Net Return</th>
                    <th className="py-2 pr-3">Sharpe</th>
                    <th className="py-2">Trades</th>
                  </tr>
                </thead>
                <tbody className="divide-y tp-border">
                  {history.slice(0, 8).map((r) => (
                    <tr key={r.id} className="tp-muted">
                      <td className="py-1.5 pr-3 font-semibold tp-text">{r.symbol}</td>
                      <td className="py-1.5 pr-3">{r.strategy}</td>
                      <td className="py-1.5 pr-3">{r.timeframe}</td>
                      <td
                        className={`py-1.5 pr-3 ${
                          r.metrics.totalReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {r.metrics.totalReturnPct >= 0 ? '+' : ''}
                        {r.metrics.totalReturnPct}%
                      </td>
                      <td className="py-1.5 pr-3">{r.metrics.sharpeRatio}</td>
                      <td className="py-1.5">{r.metrics.totalTrades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
