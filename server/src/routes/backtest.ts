import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { runBacktest } from '../analytics/backtester.js';
import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { getCandlesForSymbol } from '../providers/marketService.js';
import type { Timeframe } from '../providers/types.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';

export const backtestRouter = Router();
backtestRouter.use(requireAuth);

const backtestSchema = z.object({
  symbol: z.string().trim().min(1),
  timeframe: z.enum(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h']).default('1h'),
  strategy: z.enum([
    'EMA_CROSSOVER',
    'RSI_MEAN_REVERSION',
    'MACD_MOMENTUM',
    'BOLLINGER_BREAKOUT',
    'SUPERTREND_FOLLOW',
  ]),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  initialCapital: z.number().min(100).max(100_000_000).default(10000),
  positionSizePct: z.number().min(5).max(100).default(100),
  stopLossPct: z.number().min(0).max(50).default(2),
  takeProfitPct: z.number().min(0).max(200).default(5),
  brokerageBps: z.number().min(0).max(100).default(10),
  taxBps: z.number().min(0).max(100).default(5),
  slippageBps: z.number().min(0).max(100).default(5),
  fastPeriod: z.number().int().min(2).max(50).optional(),
  slowPeriod: z.number().int().min(5).max(200).optional(),
  rsiPeriod: z.number().int().min(4).max(50).optional(),
  rsiOversold: z.number().min(5).max(45).optional(),
  rsiOverbought: z.number().min(55).max(95).optional(),
});

backtestRouter.get('/history', (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT id, symbol, market, timeframe, strategy, params_json, metrics_json, data_source, created_at FROM backtest_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 25'
    )
    .all(req.user!.userId) as Array<{
    id: string;
    symbol: string;
    market: string;
    timeframe: string;
    strategy: string;
    params_json: string;
    metrics_json: string;
    data_source: string;
    created_at: string;
  }>;

  res.json({
    runs: rows.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      market: r.market,
      timeframe: r.timeframe,
      strategy: r.strategy,
      params: JSON.parse(r.params_json),
      metrics: JSON.parse(r.metrics_json),
      dataSource: r.data_source,
      createdAt: r.created_at,
    })),
  });
});

backtestRouter.post('/run', async (req: AuthenticatedRequest, res) => {
  const parsed = backtestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid backtest config.' });
    return;
  }

  const inst = findInstrument(parsed.data.symbol);
  if (!inst) {
    res.status(404).json({ error: 'Unsupported symbol.' });
    return;
  }

  let startTimeSec: number | undefined;
  let endTimeSec: number | undefined;
  if (parsed.data.startDate) {
    const ms = Date.parse(`${parsed.data.startDate}T00:00:00Z`);
    if (Number.isFinite(ms)) startTimeSec = Math.floor(ms / 1000);
  }
  if (parsed.data.endDate) {
    const ms = Date.parse(`${parsed.data.endDate}T23:59:59Z`);
    if (Number.isFinite(ms)) endTimeSec = Math.floor(ms / 1000);
  }
  if (startTimeSec && endTimeSec && endTimeSec <= startTimeSec) {
    res.status(400).json({ error: 'End date must be after start date.' });
    return;
  }

  const candles = await getCandlesForSymbol(
    inst.symbol,
    parsed.data.timeframe as Timeframe,
    1000,
    req.user!.userId,
    startTimeSec || endTimeSec ? { startTimeSec, endTimeSec } : undefined
  );

  if (!candles || candles.status !== 'LIVE' || candles.bars.length < 40) {
    res.status(422).json({
      error:
        candles?.message ||
        'Insufficient real historical OHLCV bars in the selected date range (minimum 40 bars required). Connect a licensed feed for NSE/BSE or select a live crypto pair.',
      status: candles?.status || 'UNCONFIGURED_LICENSED_FEED',
    });
    return;
  }

  const result = runBacktest(candles.bars, {
    ...parsed.data,
    symbol: inst.symbol,
    timeframe: parsed.data.timeframe as Timeframe,
  });

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  const metricsSummary = {
    barsAnalyzed: result.barsAnalyzed,
    initialCapital: result.initialCapital,
    finalCapital: result.finalCapital,
    grossReturnPct: result.grossReturnPct,
    totalReturnPct: result.totalReturnPct,
    totalCostsPaid: result.totalCostsPaid,
    maxDrawdownPct: result.maxDrawdownPct,
    sharpeRatio: result.sharpeRatio,
    wins: result.wins,
    losses: result.losses,
    winRatePct: result.winRatePct,
    profitFactor: result.profitFactor,
    avgRiskReward: result.avgRiskReward,
    totalTrades: result.totalTrades,
  };

  db.prepare(
    'INSERT INTO backtest_runs (id, user_id, symbol, market, timeframe, strategy, params_json, metrics_json, data_source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    runId,
    req.user!.userId,
    inst.symbol,
    inst.market,
    parsed.data.timeframe,
    parsed.data.strategy,
    JSON.stringify(parsed.data),
    JSON.stringify(metricsSummary),
    candles.source,
    now
  );

  res.json({
    runId,
    result,
    dataSource: candles.source,
    attribution: candles.attribution,
  });
});
