import type { OhlcvBar, Timeframe } from '../providers/types.js';
import {
  computeAtr,
  computeBollingerBands,
  computeEma,
  computeMacd,
  computeRsi,
} from './indicators.js';

export type BacktestStrategy =
  | 'EMA_CROSSOVER'
  | 'RSI_MEAN_REVERSION'
  | 'MACD_MOMENTUM'
  | 'BOLLINGER_BREAKOUT'
  | 'SUPERTREND_FOLLOW';

export interface BacktestRequest {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  initialCapital: number;
  positionSizePct: number; // 5 - 100
  stopLossPct: number; // 0 = disabled
  takeProfitPct: number; // 0 = disabled
  brokerageBps?: number; // e.g. 10 = 0.10% per side
  taxBps?: number; // e.g. 10 = 0.10% statutory levies/STT/GST
  slippageBps?: number; // e.g. 5 = 0.05% adverse fill slippage per side
  feeBps?: number; // legacy shorthand fallback if brokerageBps not passed
  fastPeriod?: number;
  slowPeriod?: number;
  rsiPeriod?: number;
  rsiOversold?: number;
  rsiOverbought?: number;
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  costsPaid: number;
  pnl: number;
  returnPct: number;
  exitReason: 'SIGNAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'END_OF_SERIES';
}

export interface BacktestResult {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  barsAnalyzed: number;
  initialCapital: number;
  finalCapital: number;
  grossReturnPct: number;
  totalReturnPct: number; // Net return after brokerage, taxes, and slippage
  totalCostsPaid: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  avgRiskReward: number;
  totalTrades: number;
  testPeriod: {
    startIso: string;
    endIso: string;
  };
  assumptions: {
    executionModel: string;
    brokerageBps: number;
    taxBps: number;
    slippageBps: number;
    stopLossRule: string;
  };
  sampleSizeWarning: string | null;
  disclaimer: string;
  candles: OhlcvBar[];
  trades: BacktestTrade[];
  equityCurve: Array<{ time: number; equity: number; drawdownPct: number }>;
}

function barsPerYear(timeframe: Timeframe): number {
  switch (timeframe) {
    case '1m':
      return 365 * 24 * 60;
    case '3m':
      return 365 * 24 * 20;
    case '5m':
      return 365 * 24 * 12;
    case '15m':
      return 365 * 24 * 4;
    case '30m':
      return 365 * 24 * 2;
    case '1h':
      return 365 * 24;
    case '2h':
      return 365 * 12;
    case '4h':
      return 365 * 6;
  }
}

function computeCausalSupertrendDirection(
  bars: OhlcvBar[],
  period = 10,
  multiplier = 3
): Array<1 | -1 | null> {
  const atr = computeAtr(bars, period);
  const direction: Array<1 | -1 | null> = new Array(bars.length).fill(null);
  let finalUpper = 0;
  let finalLower = 0;
  let prevDir: 1 | -1 = 1;

  for (let i = 0; i < bars.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;

    if (i === period) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      prevDir = bars[i].close >= hl2 ? 1 : -1;
    } else {
      const prevClose = bars[i - 1].close;
      finalUpper =
        basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
      finalLower =
        basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;
      if (prevDir === -1 && bars[i].close > finalUpper) prevDir = 1;
      else if (prevDir === 1 && bars[i].close < finalLower) prevDir = -1;
    }
    direction[i] = prevDir;
  }
  return direction;
}

export function runBacktest(bars: OhlcvBar[], req: BacktestRequest): BacktestResult {
  if (bars.length < 40) {
    throw new Error('At least 40 historical OHLCV bars are required to run a backtest.');
  }

  const closes = bars.map((b) => b.close);
  const brokerageBps = Math.max(0, req.brokerageBps ?? req.feeBps ?? 10);
  const taxBps = Math.max(0, req.taxBps ?? 5);
  const slippageBps = Math.max(0, req.slippageBps ?? 5);

  const feeRate = (brokerageBps + taxBps) / 10000;
  const slipRate = slippageBps / 10000;
  const allocPct = Math.min(100, Math.max(5, req.positionSizePct)) / 100;

  // Strictly causal indicator arrays
  const fastPeriod = req.fastPeriod ?? 9;
  const slowPeriod = req.slowPeriod ?? 21;
  const emaFast = computeEma(closes, fastPeriod);
  const emaSlow = computeEma(closes, slowPeriod);
  const rsi = computeRsi(closes, req.rsiPeriod ?? 14);
  const macd = computeMacd(closes, 12, 26, 9);
  const bb = computeBollingerBands(closes, 20, 2);
  const stDir =
    req.strategy === 'SUPERTREND_FOLLOW' ? computeCausalSupertrendDirection(bars, 10, 3) : [];

  let cash = req.initialCapital;
  let grossCash = req.initialCapital; // Track pre-cost equity to show exact cost drag
  let positionQty = 0;
  let grossQty = 0;
  let entryPrice = 0;
  let grossEntryPrice = 0;
  let entryTime = 0;
  let entryCostTotal = 0;
  let entryFeesPaid = 0;

  let totalCostsPaid = 0;
  let peakEquity = req.initialCapital;
  let maxDrawdownPct = 0;
  const equityCurve: Array<{ time: number; equity: number; drawdownPct: number }> = [];
  const barReturns: number[] = [];
  const trades: BacktestTrade[] = [];

  let prevEquity = req.initialCapital;

  // Signal evaluated strictly at closed bar (i - 1); executed at bar (i) OPEN -> zero lookahead / zero repaint
  for (let i = 2; i < bars.length; i++) {
    const bar = bars[i];
    const sigIdx = i - 1;
    const prevSigIdx = i - 2;

    let buySignal = false;
    let sellSignal = false;

    if (req.strategy === 'EMA_CROSSOVER') {
      const fCurr = emaFast[sigIdx];
      const sCurr = emaSlow[sigIdx];
      const fPrev = emaFast[prevSigIdx];
      const sPrev = emaSlow[prevSigIdx];
      if (fCurr !== null && sCurr !== null && fPrev !== null && sPrev !== null) {
        if (fPrev <= sPrev && fCurr > sCurr) buySignal = true;
        if (fPrev >= sPrev && fCurr < sCurr) sellSignal = true;
      }
    } else if (req.strategy === 'RSI_MEAN_REVERSION') {
      const rCurr = rsi[sigIdx];
      const rPrev = rsi[prevSigIdx];
      const oversold = req.rsiOversold ?? 30;
      const overbought = req.rsiOverbought ?? 70;
      if (rCurr !== null && rPrev !== null) {
        if (rPrev <= oversold && rCurr > oversold) buySignal = true;
        if (rCurr >= overbought) sellSignal = true;
      }
    } else if (req.strategy === 'MACD_MOMENTUM') {
      const hCurr = macd.histogram[sigIdx];
      const hPrev = macd.histogram[prevSigIdx];
      if (hCurr !== null && hPrev !== null) {
        if (hPrev <= 0 && hCurr > 0) buySignal = true;
        if (hPrev >= 0 && hCurr < 0) sellSignal = true;
      }
    } else if (req.strategy === 'BOLLINGER_BREAKOUT') {
      const up = bb.upper[sigIdx];
      const mid = bb.middle[sigIdx];
      if (up !== null && mid !== null) {
        if (bars[sigIdx].close > up && bars[prevSigIdx].close <= (bb.upper[prevSigIdx] ?? up)) {
          buySignal = true;
        }
        if (bars[sigIdx].close < mid) sellSignal = true;
      }
    } else if (req.strategy === 'SUPERTREND_FOLLOW') {
      const dCurr = stDir[sigIdx];
      const dPrev = stDir[prevSigIdx];
      if (dCurr !== null && dPrev !== null) {
        if (dPrev === -1 && dCurr === 1) buySignal = true;
        if (dPrev === 1 && dCurr === -1) sellSignal = true;
      }
    }

    // 1. Execute scheduled signal exits at current bar OPEN first
    if (positionQty > 0 && sellSignal) {
      const rawExit = bar.open;
      const execExit = rawExit * (1 - slipRate);
      const grossProceeds = positionQty * rawExit;
      const netBeforeFee = positionQty * execExit;
      const exitFee = netBeforeFee * feeRate;
      const netProceeds = netBeforeFee - exitFee;
      const exitSlipCost = positionQty * (rawExit - execExit);
      const tradeCosts = entryFeesPaid + exitFee + exitSlipCost + positionQty * (entryPrice - grossEntryPrice);

      cash += netProceeds;
      grossCash += grossQty * rawExit;
      totalCostsPaid += exitFee + exitSlipCost;

      const netPnl = netProceeds - entryCostTotal;
      const grossPnl = positionQty * (rawExit - grossEntryPrice);
      trades.push({
        entryTime,
        exitTime: bar.time,
        entryPrice: Number(entryPrice.toFixed(6)),
        exitPrice: Number(execExit.toFixed(6)),
        quantity: Number(positionQty.toFixed(6)),
        grossPnl: Number(grossPnl.toFixed(2)),
        costsPaid: Number(tradeCosts.toFixed(2)),
        pnl: Number(netPnl.toFixed(2)),
        returnPct: Number(((netPnl / entryCostTotal) * 100).toFixed(2)),
        exitReason: 'SIGNAL',
      });
      positionQty = 0;
      grossQty = 0;
    }

    // 2. Execute scheduled signal entry at current bar OPEN
    if (positionQty === 0 && buySignal && cash > 1) {
      const budget = cash * allocPct;
      const rawEntry = bar.open;
      const execEntry = rawEntry * (1 + slipRate);
      const qty = budget / (execEntry * (1 + feeRate));
      const fee = qty * execEntry * feeRate;
      const slipCost = qty * (execEntry - rawEntry);
      const totalCost = qty * execEntry + fee;

      cash -= totalCost;
      grossCash -= qty * rawEntry;
      totalCostsPaid += fee + slipCost;

      positionQty = qty;
      grossQty = qty;
      entryPrice = execEntry;
      grossEntryPrice = rawEntry;
      entryTime = bar.time;
      entryCostTotal = totalCost;
      entryFeesPaid = fee + slipCost;
    }

    // 3. Check intrabar Stop-Loss / Take-Profit conservatively (SL checked BEFORE TP on same bar)
    if (positionQty > 0) {
      let exitTriggeredRaw: number | null = null;
      let reason: BacktestTrade['exitReason'] = 'SIGNAL';

      if (req.stopLossPct > 0) {
        const stopPrice = entryPrice * (1 - req.stopLossPct / 100);
        if (bar.low <= stopPrice) {
          exitTriggeredRaw = Math.min(bar.open, stopPrice);
          reason = 'STOP_LOSS';
        }
      }

      if (exitTriggeredRaw === null && req.takeProfitPct > 0) {
        const tpPrice = entryPrice * (1 + req.takeProfitPct / 100);
        if (bar.high >= tpPrice) {
          exitTriggeredRaw = Math.max(bar.open, tpPrice);
          reason = 'TAKE_PROFIT';
        }
      }

      if (exitTriggeredRaw !== null) {
        const execExit = exitTriggeredRaw * (1 - slipRate);
        const netBeforeFee = positionQty * execExit;
        const exitFee = netBeforeFee * feeRate;
        const netProceeds = netBeforeFee - exitFee;
        const exitSlipCost = positionQty * (exitTriggeredRaw - execExit);
        const tradeCosts =
          entryFeesPaid + exitFee + exitSlipCost + positionQty * (entryPrice - grossEntryPrice);

        cash += netProceeds;
        grossCash += grossQty * exitTriggeredRaw;
        totalCostsPaid += exitFee + exitSlipCost;

        const netPnl = netProceeds - entryCostTotal;
        const grossPnl = positionQty * (exitTriggeredRaw - grossEntryPrice);
        trades.push({
          entryTime,
          exitTime: bar.time,
          entryPrice: Number(entryPrice.toFixed(6)),
          exitPrice: Number(execExit.toFixed(6)),
          quantity: Number(positionQty.toFixed(6)),
          grossPnl: Number(grossPnl.toFixed(2)),
          costsPaid: Number(tradeCosts.toFixed(2)),
          pnl: Number(netPnl.toFixed(2)),
          returnPct: Number(((netPnl / entryCostTotal) * 100).toFixed(2)),
          exitReason: reason,
        });
        positionQty = 0;
        grossQty = 0;
      }
    }

    const equity = cash + positionQty * bar.close;
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    if (prevEquity > 0) {
      barReturns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;

    equityCurve.push({
      time: bar.time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });
  }

  // Close remaining position at final bar close for complete reporting
  if (positionQty > 0) {
    const lastBar = bars[bars.length - 1];
    const rawExit = lastBar.close;
    const execExit = rawExit * (1 - slipRate);
    const netBeforeFee = positionQty * execExit;
    const exitFee = netBeforeFee * feeRate;
    const netProceeds = netBeforeFee - exitFee;
    const exitSlipCost = positionQty * (rawExit - execExit);
    const tradeCosts =
      entryFeesPaid + exitFee + exitSlipCost + positionQty * (entryPrice - grossEntryPrice);

    cash += netProceeds;
    grossCash += grossQty * rawExit;
    totalCostsPaid += exitFee + exitSlipCost;

    const netPnl = netProceeds - entryCostTotal;
    const grossPnl = positionQty * (rawExit - grossEntryPrice);
    trades.push({
      entryTime,
      exitTime: lastBar.time,
      entryPrice: Number(entryPrice.toFixed(6)),
      exitPrice: Number(execExit.toFixed(6)),
      quantity: Number(positionQty.toFixed(6)),
      grossPnl: Number(grossPnl.toFixed(2)),
      costsPaid: Number(tradeCosts.toFixed(2)),
      pnl: Number(netPnl.toFixed(2)),
      returnPct: Number(((netPnl / entryCostTotal) * 100).toFixed(2)),
      exitReason: 'END_OF_SERIES',
    });
    positionQty = 0;
    grossQty = 0;
  }

  const finalCapital = Number(cash.toFixed(2));
  const totalReturnPct = Number(
    (((finalCapital - req.initialCapital) / req.initialCapital) * 100).toFixed(2)
  );
  const grossReturnPct = Number(
    (((grossCash - req.initialCapital) / req.initialCapital) * 100).toFixed(2)
  );

  const winningTrades = trades.filter((t) => t.pnl > 0);
  const losingTrades = trades.filter((t) => t.pnl <= 0);
  const grossProfit = winningTrades.reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = Math.abs(losingTrades.reduce((acc, t) => acc + t.pnl, 0));

  const winRatePct =
    trades.length > 0 ? Number(((winningTrades.length / trades.length) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.9 : 0;

  const avgWin =
    winningTrades.length > 0
      ? winningTrades.reduce((a, t) => a + t.pnl, 0) / winningTrades.length
      : 0;
  const avgLoss =
    losingTrades.length > 0
      ? Math.abs(losingTrades.reduce((a, t) => a + t.pnl, 0)) / losingTrades.length
      : 0;
  const avgRiskReward =
    avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : avgWin > 0 ? 9.9 : 0;

  let sharpeRatio = 0;
  if (barReturns.length > 2) {
    const mean = barReturns.reduce((a, b) => a + b, 0) / barReturns.length;
    const variance =
      barReturns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (barReturns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 0) {
      sharpeRatio = Number(((mean / std) * Math.sqrt(barsPerYear(req.timeframe))).toFixed(2));
    }
  }

  return {
    symbol: req.symbol,
    timeframe: req.timeframe,
    strategy: req.strategy,
    barsAnalyzed: bars.length,
    initialCapital: req.initialCapital,
    finalCapital,
    grossReturnPct,
    totalReturnPct,
    totalCostsPaid: Number(totalCostsPaid.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio,
    wins: winningTrades.length,
    losses: losingTrades.length,
    winRatePct,
    profitFactor,
    avgRiskReward,
    totalTrades: trades.length,
    testPeriod: {
      startIso: new Date(bars[0].time * 1000).toISOString(),
      endIso: new Date(bars[bars.length - 1].time * 1000).toISOString(),
    },
    assumptions: {
      executionModel:
        'Causal signals evaluated on closed bar (t-1); entries & signal exits filled at bar (t) OPEN (zero look-ahead / zero repainting).',
      brokerageBps,
      taxBps,
      slippageBps,
      stopLossRule:
        'Intrabar Stop-Loss checked conservatively before Take-Profit if both levels fall within the same bar.',
    },
    sampleSizeWarning:
      trades.length < 30
        ? `Small sample size (${trades.length} trades < 30): statistical significance is limited and subject to overfitting risk.`
        : null,
    disclaimer:
      'Simulated historical backtest over past OHLCV bars. Past backtested results are NOT indicative or guaranteed of future live trading performance.',
    candles: bars,
    trades,
    equityCurve,
  };
}
