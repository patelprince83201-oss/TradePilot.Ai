import type { OhlcvBar, Timeframe } from '../providers/types.js';
import {
  computeAtr,
  computeEma,
  computeMacd,
  computeRsi,
  computeVwap,
} from './indicators.js';

export type HistoricalMatchOutcome = 'BULLISH' | 'BEARISH' | 'AMBIGUOUS' | 'UNRESOLVED';

export type CausalSetupRegime =
  | 'BULLISH_BREAKOUT'
  | 'BEARISH_BREAKOUT'
  | 'BULLISH_REVERSAL'
  | 'BEARISH_REVERSAL'
  | 'RANGE';

export type CausalBosSignal =
  | 'BULLISH_BOS'
  | 'BEARISH_BOS'
  | 'BULLISH_CHOCH'
  | 'BEARISH_CHOCH'
  | 'NONE';

export type CausalLiquiditySweep = 'BULLISH_SWEEP' | 'BEARISH_SWEEP' | 'NONE';

export interface SetupFingerprint {
  barIndex: number;
  time: number;
  close: number;
  atr14: number;
  volatilityPct: number;
  rsi14: number;
  macdHistNormalized: number;
  emaStack: 'BULL_ALIGNED' | 'BEAR_ALIGNED' | 'MIXED';
  aboveEma50: boolean;
  aboveEma100?: boolean | null;
  aboveEma200: boolean | null;
  vwapBiasAtr: number | null;
  volumeRatio: number | null;
  supportDistAtr: number;
  resistanceDistAtr: number;
  trendStructure: 'HH/HL' | 'LH/LL' | 'RANGE';
  candleBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  setupRegime?: CausalSetupRegime;
  bosSignal?: CausalBosSignal;
  liquiditySweep?: CausalLiquiditySweep;
  patternTag?: string;
}

export interface HistoricalMatchRecord {
  id: string;
  barIndex: number;
  entryTime: number;
  entryTimeIso: string;
  resolutionTimeIso: string | null;
  entryPrice: number;
  upThresholdPrice: number;
  downThresholdPrice: number;
  similarityScore: number;
  maxFavorableMovePct: number;
  maxAdverseMovePct: number;
  outcome: HistoricalMatchOutcome;
  barsToResolution: number;
  patternTag?: string;
  setupRegime?: CausalSetupRegime;
  // Detailed simulated trade fields (using cost-adjusted SL / TP1 / TP2)
  simulatedFirstHit?: 'TP1' | 'SL' | 'AMBIGUOUS' | 'UNRESOLVED';
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  slHit?: boolean;
  barsToTp1?: number | null;
  barsToTp2?: number | null;
  barsToSl?: number | null;
}

export interface DirectionalHistoricalLevelStats {
  direction: 'LONG' | 'SHORT';
  validTrades: number;
  tp1HitCount: number;
  tp2HitCount: number;
  slHitCount: number;
  ambiguousCount: number;
  unresolvedCount: number;
  tp1HitRatePct: number | null;
  tp2HitRatePct: number | null;
  slHitRatePct: number | null;
  avgProfitPct: number | null;
  avgLossPct: number | null;
  expectancyPct: number | null;
  medianMfeAtr: number;
  medianMaeAtr: number;
  medianMfePct: number;
  medianMaePct: number;
  recommendedSlAtr: number;
  recommendedTp1Atr: number;
  recommendedTp2Atr: number;
  oosValidTrades: number;
  oosTp1HitRatePct: number | null;
  costAppliedBps: number;
}

export interface HistoricalSimilarSetupAnalysis {
  symbol: string;
  timeframe: Timeframe;
  similarityThreshold: number;
  evaluationHorizonBars: number;
  minimumSampleSize: number;
  similarSetupsFound: number;
  validClassifiedOutcomes: number;
  bullishCount: number;
  bearishCount: number;
  ambiguousCount: number;
  unresolvedCount: number;
  bullishPct: number | null;
  bearishPct: number | null;
  insufficientData: boolean;
  insufficientReason: string | null;
  averageSimilarityScore: number | null;
  detectedCurrentRegime: CausalSetupRegime;
  detectedCurrentBos: CausalBosSignal;
  detectedCurrentSweep?: CausalLiquiditySweep;
  currentPatternTag: string;
  lookbackDaysScanned?: number;
  strategyVersion?: string;
  cacheHit?: boolean;
  inconclusiveCount?: number;
  historicalCalculationNote?: string;
  longLevelStats: DirectionalHistoricalLevelStats;
  shortLevelStats: DirectionalHistoricalLevelStats;
  dateRange: {
    startIso: string;
    endIso: string;
    barsScanned: number;
  };
  methodologySummary: string;
  thresholdRuleLabel: string;
  currentFingerprintSummary: string;
  matches: HistoricalMatchRecord[];
}

function causalTrendAndBos(
  bars: OhlcvBar[],
  idx: number
): { trendStructure: 'HH/HL' | 'LH/LL' | 'RANGE'; bosSignal: CausalBosSignal } {
  const start = Math.max(0, idx - 45);
  const highs: Array<{ i: number; price: number }> = [];
  const lows: Array<{ i: number; price: number }> = [];

  for (let k = start + 2; k <= idx - 2; k++) {
    if (
      bars[k].high > bars[k - 1].high &&
      bars[k].high > bars[k - 2].high &&
      bars[k].high >= bars[k + 1].high &&
      bars[k].high >= bars[k + 2].high
    ) {
      highs.push({ i: k, price: bars[k].high });
    }
    if (
      bars[k].low < bars[k - 1].low &&
      bars[k].low < bars[k - 2].low &&
      bars[k].low <= bars[k + 1].low &&
      bars[k].low <= bars[k + 2].low
    ) {
      lows.push({ i: k, price: bars[k].low });
    }
  }

  let trendStructure: 'HH/HL' | 'LH/LL' | 'RANGE' = 'RANGE';
  if (highs.length >= 2 && lows.length >= 2) {
    const hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    const hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    const lh = highs[highs.length - 1].price < highs[highs.length - 2].price;
    const ll = lows[lows.length - 1].price < lows[lows.length - 2].price;
    if (hh && hl) trendStructure = 'HH/HL';
    else if (lh && ll) trendStructure = 'LH/LL';
  }

  let bosSignal: CausalBosSignal = 'NONE';
  const lastClose = bars[idx].close;
  const lastSwingHigh = highs.length > 0 ? highs[highs.length - 1].price : null;
  const lastSwingLow = lows.length > 0 ? lows[lows.length - 1].price : null;

  if (lastSwingHigh !== null && lastClose > lastSwingHigh) {
    bosSignal = trendStructure === 'LH/LL' ? 'BULLISH_CHOCH' : 'BULLISH_BOS';
  } else if (lastSwingLow !== null && lastClose < lastSwingLow) {
    bosSignal = trendStructure === 'HH/HL' ? 'BEARISH_CHOCH' : 'BEARISH_BOS';
  }

  return { trendStructure, bosSignal };
}

function detectCausalLiquiditySweep(bars: OhlcvBar[], idx: number): CausalLiquiditySweep {
  if (idx < 10) return 'NONE';
  const lookbackStart = Math.max(0, idx - 20);
  let priorLow = Infinity;
  let priorHigh = -Infinity;
  for (let p = lookbackStart; p < idx; p++) {
    if (bars[p].low < priorLow) priorLow = bars[p].low;
    if (bars[p].high > priorHigh) priorHigh = bars[p].high;
  }
  const b = bars[idx];
  const sweepBull = b.low < priorLow && b.close > priorLow;
  const sweepBear = b.high > priorHigh && b.close < priorHigh;
  if (sweepBull && !sweepBear) return 'BULLISH_SWEEP';
  if (sweepBear && !sweepBull) return 'BEARISH_SWEEP';
  return 'NONE';
}

function detectCausalSetupRegime(params: {
  idx: number;
  bars: OhlcvBar[];
  emaStack: SetupFingerprint['emaStack'];
  rsi: number;
  macdHist: number;
  prevMacdHist: number | null;
  supportDistAtr: number;
  resistanceDistAtr: number;
  candleBias: SetupFingerprint['candleBias'];
  bosSignal: CausalBosSignal;
}): { setupRegime: CausalSetupRegime; patternTag: string } {
  const {
    idx,
    bars,
    emaStack,
    rsi,
    macdHist,
    prevMacdHist,
    supportDistAtr,
    resistanceDistAtr,
    candleBias,
    bosSignal,
  } = params;

  const b = bars[idx];
  const prev = idx > 0 ? bars[idx - 1] : b;
  const lookbackStart = Math.max(0, idx - 20);
  let priorHigh20 = -Infinity;
  let priorLow20 = Infinity;
  for (let p = lookbackStart; p < idx; p++) {
    if (bars[p].high > priorHigh20) priorHigh20 = bars[p].high;
    if (bars[p].low < priorLow20) priorLow20 = bars[p].low;
  }
  if (priorHigh20 === -Infinity) priorHigh20 = b.high;
  if (priorLow20 === Infinity) priorLow20 = b.low;

  const isBullEngulfing =
    prev.close < prev.open && b.close > b.open && b.close >= prev.open && b.open <= prev.close;
  const isBearEngulfing =
    prev.close > prev.open && b.close < b.open && b.close <= prev.open && b.open >= prev.close;

  const range = Math.max(1e-9, b.high - b.low);
  const lowerWickPct = (Math.min(b.open, b.close) - b.low) / range;
  const upperWickPct = (b.high - Math.max(b.open, b.close)) / range;

  if (
    b.close > priorHigh20 * 0.999 &&
    candleBias === 'BULLISH' &&
    (emaStack === 'BULL_ALIGNED' || bosSignal === 'BULLISH_BOS')
  ) {
    return {
      setupRegime: 'BULLISH_BREAKOUT',
      patternTag: bosSignal === 'BULLISH_BOS' ? 'Bullish Breakout + BOS' : 'Bullish Breakout',
    };
  }

  if (
    b.close < priorLow20 * 1.001 &&
    candleBias === 'BEARISH' &&
    (emaStack === 'BEAR_ALIGNED' || bosSignal === 'BEARISH_BOS')
  ) {
    return {
      setupRegime: 'BEARISH_BREAKOUT',
      patternTag: bosSignal === 'BEARISH_BOS' ? 'Bearish Breakdown + BOS' : 'Bearish Breakdown',
    };
  }

  const macdTurningUp = prevMacdHist !== null && macdHist > prevMacdHist;
  const macdTurningDown = prevMacdHist !== null && macdHist < prevMacdHist;

  if (
    bosSignal === 'BULLISH_CHOCH' ||
    ((isBullEngulfing || lowerWickPct >= 0.48) && supportDistAtr <= 1.8 && (rsi <= 46 || macdTurningUp))
  ) {
    return {
      setupRegime: 'BULLISH_REVERSAL',
      patternTag:
        bosSignal === 'BULLISH_CHOCH'
          ? 'Bullish CHoCH Reversal'
          : isBullEngulfing
            ? 'Bullish Engulfing Reversal'
            : 'Support Rejection Reversal',
    };
  }

  if (
    bosSignal === 'BEARISH_CHOCH' ||
    ((isBearEngulfing || upperWickPct >= 0.48) && resistanceDistAtr <= 1.8 && (rsi >= 54 || macdTurningDown))
  ) {
    return {
      setupRegime: 'BEARISH_REVERSAL',
      patternTag:
        bosSignal === 'BEARISH_CHOCH'
          ? 'Bearish CHoCH Reversal'
          : isBearEngulfing
            ? 'Bearish Engulfing Reversal'
            : 'Resistance Rejection Reversal',
    };
  }

  if (emaStack === 'BULL_ALIGNED' && rsi >= 50) {
    return { setupRegime: 'BULLISH_BREAKOUT', patternTag: 'Bullish Trend Continuation' };
  }
  if (emaStack === 'BEAR_ALIGNED' && rsi <= 50) {
    return { setupRegime: 'BEARISH_BREAKOUT', patternTag: 'Bearish Trend Continuation' };
  }

  return { setupRegime: 'RANGE', patternTag: 'Range Equilibrium' };
}

function buildFingerprintAt(
  idx: number,
  bars: OhlcvBar[],
  series: {
    ema9: Array<number | null>;
    ema20: Array<number | null>;
    ema50: Array<number | null>;
    ema100: Array<number | null>;
    ema200: Array<number | null>;
    rsi14: Array<number | null>;
    macdHist: Array<number | null>;
    atr14: Array<number | null>;
    vwap: Array<number | null>;
  }
): SetupFingerprint | null {
  const b = bars[idx];
  const e9 = series.ema9[idx];
  const e20 = series.ema20[idx];
  const e50 = series.ema50[idx];
  const e100 = series.ema100[idx];
  const e200 = series.ema200[idx];
  const rsi = series.rsi14[idx];
  const mh = series.macdHist[idx];
  const prevMh = idx > 0 ? series.macdHist[idx - 1] : null;
  const atrRaw = series.atr14[idx];
  if (e9 === null || e20 === null || e50 === null || rsi === null || mh === null || atrRaw === null) {
    return null;
  }

  const atr = Math.max(atrRaw, b.close * 0.003);
  const emaStack: SetupFingerprint['emaStack'] =
    b.close > e9 && e9 > e20 ? 'BULL_ALIGNED' : b.close < e9 && e9 < e20 ? 'BEAR_ALIGNED' : 'MIXED';

  const vw = series.vwap[idx];
  const vwapBiasAtr = vw !== null ? (b.close - vw) / atr : null;

  let volumeRatio: number | null = null;
  if (idx >= 20 && b.volume > 0) {
    let volSum = 0;
    for (let vIdx = idx - 20; vIdx < idx; vIdx++) {
      volSum += bars[vIdx].volume;
    }
    const avgVol = volSum / 20;
    if (avgVol > 0) volumeRatio = b.volume / avgVol;
  }

  const srStart = Math.max(0, idx - 50);
  let lowBound = Infinity;
  let highBound = -Infinity;
  for (let srIdx = srStart; srIdx <= idx; srIdx++) {
    if (bars[srIdx].low < lowBound) lowBound = bars[srIdx].low;
    if (bars[srIdx].high > highBound) highBound = bars[srIdx].high;
  }
  const supportDistAtr = Math.max(0, (b.close - lowBound) / atr);
  const resistanceDistAtr = Math.max(0, (highBound - b.close) / atr);

  const range = Math.max(1e-9, b.high - b.low);
  const bodyPct = (b.close - b.open) / range;
  const candleBias: SetupFingerprint['candleBias'] =
    bodyPct >= 0.35 ? 'BULLISH' : bodyPct <= -0.35 ? 'BEARISH' : 'NEUTRAL';

  const { trendStructure, bosSignal } = causalTrendAndBos(bars, idx);
  const liquiditySweep = detectCausalLiquiditySweep(bars, idx);
  const { setupRegime, patternTag: basePatternTag } = detectCausalSetupRegime({
    idx,
    bars,
    emaStack,
    rsi,
    macdHist: mh,
    prevMacdHist: prevMh,
    supportDistAtr,
    resistanceDistAtr,
    candleBias,
    bosSignal,
  });
  const patternTag =
    liquiditySweep === 'BULLISH_SWEEP'
      ? `${basePatternTag} + Liquidity Sweep`
      : liquiditySweep === 'BEARISH_SWEEP'
        ? `${basePatternTag} + Sweep High`
        : basePatternTag;

  return {
    barIndex: idx,
    time: b.time,
    close: b.close,
    atr14: atr,
    volatilityPct: (atr / Math.max(1e-9, b.close)) * 100,
    rsi14: rsi,
    macdHistNormalized: mh / atr,
    emaStack,
    aboveEma50: b.close >= e50,
    aboveEma100: e100 !== null ? b.close >= e100 : null,
    aboveEma200: e200 !== null ? b.close >= e200 : null,
    vwapBiasAtr,
    volumeRatio,
    supportDistAtr,
    resistanceDistAtr,
    trendStructure,
    candleBias,
    setupRegime,
    bosSignal,
    liquiditySweep,
    patternTag,
  };
}

export function computeSetupSimilarity(a: SetupFingerprint, b: SetupFingerprint): number {
  let earned = 0;
  let possible = 0;

  // 1. EMA 9 / 20 / 50 / 100 / 200 positioning (22 pts)
  possible += 22;
  if (a.emaStack === b.emaStack) earned += 10;
  else if (a.emaStack === 'MIXED' || b.emaStack === 'MIXED') earned += 3;
  if (a.aboveEma50 === b.aboveEma50) earned += 4;
  if (a.aboveEma100 !== null && b.aboveEma100 !== null) {
    if (a.aboveEma100 === b.aboveEma100) earned += 4;
  } else {
    earned += a.aboveEma50 === b.aboveEma50 ? 2.5 : 0;
  }
  if (a.aboveEma200 !== null && b.aboveEma200 !== null) {
    if (a.aboveEma200 === b.aboveEma200) earned += 4;
  } else {
    earned += a.aboveEma50 === b.aboveEma50 ? 2.5 : 0;
  }

  // 2. Breakout / Reversal regime, BOS/CHoCH & Liquidity Sweeps (14 pts)
  possible += 14;
  const aReg = a.setupRegime ?? 'RANGE';
  const bReg = b.setupRegime ?? 'RANGE';
  if (aReg === bReg) earned += 8;
  else if (aReg === 'RANGE' || bReg === 'RANGE') earned += 2.5;
  if ((a.bosSignal ?? 'NONE') === (b.bosSignal ?? 'NONE')) earned += 3.5;
  if ((a.liquiditySweep ?? 'NONE') === (b.liquiditySweep ?? 'NONE')) earned += 2.5;

  // 3. RSI proximity & zone (16 pts)
  possible += 16;
  const rsiDiff = Math.abs(a.rsi14 - b.rsi14);
  earned += 16 * Math.max(0, 1 - rsiDiff / 24);

  // 4. MACD histogram direction & impulse scale (12 pts)
  possible += 12;
  if (Math.sign(a.macdHistNormalized) === Math.sign(b.macdHistNormalized)) {
    const macdDiff = Math.abs(a.macdHistNormalized - b.macdHistNormalized);
    earned += 6 + 6 * Math.max(0, 1 - macdDiff / 1.5);
  }

  // 5. Market structure & trend (14 pts)
  possible += 14;
  if (a.trendStructure === b.trendStructure) earned += 14;
  else if (a.trendStructure === 'RANGE' || b.trendStructure === 'RANGE') earned += 4;

  // 6. Support & Resistance ATR distances (10 pts)
  possible += 10;
  const supDiff = Math.abs(a.supportDistAtr - b.supportDistAtr);
  const resDiff = Math.abs(a.resistanceDistAtr - b.resistanceDistAtr);
  earned += 5 * Math.max(0, 1 - supDiff / 4);
  earned += 5 * Math.max(0, 1 - resDiff / 4);

  // 7. Volatility regime closeness (6 pts)
  possible += 6;
  const volRatio =
    Math.min(a.volatilityPct, b.volatilityPct) /
    Math.max(1e-6, Math.max(a.volatilityPct, b.volatilityPct));
  earned += 6 * volRatio;

  // 8. Volume condition (when available on both) (3 pts)
  if (a.volumeRatio !== null && b.volumeRatio !== null) {
    possible += 3;
    const sameRegime =
      (a.volumeRatio >= 1.0 && b.volumeRatio >= 1.0) ||
      (a.volumeRatio < 1.0 && b.volumeRatio < 1.0);
    if (sameRegime) earned += 3;
  }

  // 9. VWAP side & Candlestick bias (3 pts)
  possible += 3;
  if (a.candleBias === b.candleBias) earned += 1.5;
  if (a.vwapBiasAtr !== null && b.vwapBiasAtr !== null) {
    if (Math.sign(a.vwapBiasAtr) === Math.sign(b.vwapBiasAtr)) earned += 1.5;
  } else {
    earned += 0.75;
  }

  return Number(((earned / possible) * 100).toFixed(1));
}

function quantile(sortedVals: number[], q: number): number {
  if (sortedVals.length === 0) return 0;
  const pos = (sortedVals.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sortedVals[base + 1] !== undefined) {
    return sortedVals[base] + rest * (sortedVals[base + 1] - sortedVals[base]);
  }
  return sortedVals[base];
}

/**
 * Evaluates strictly subsequent future price path using gaps + conservative intra-bar checks:
 * - Neither next-candle color nor look-ahead leakage is used.
 * - Gap opens breaching one threshold resolve immediately on that side.
 * - If BOTH upside and downside thresholds are touched in the same candle without clean open resolution,
 *   the observation is marked AMBIGUOUS rather than guessing win/loss order.
 */
export function evaluateSubsequentOutcome(
  bars: OhlcvBar[],
  entryIdx: number,
  atr: number,
  horizonBars: number
): {
  outcome: HistoricalMatchOutcome;
  upThresholdPrice: number;
  downThresholdPrice: number;
  maxFavorableMovePct: number;
  maxAdverseMovePct: number;
  mfeLongAtr: number;
  maeLongAtr: number;
  mfeShortAtr: number;
  maeShortAtr: number;
  resolutionTimeIso: string | null;
  barsToResolution: number;
} {
  const entry = bars[entryIdx].close;
  const safeAtr = Math.max(atr, entry * 0.003);
  const thresholdDist = Math.max(safeAtr * 1.5, entry * 0.005);
  const upThresholdPrice = Number((entry + thresholdDist).toFixed(entry < 10 ? 4 : 2));
  const downThresholdPrice = Number((entry - thresholdDist).toFixed(entry < 10 ? 4 : 2));

  let maxFavPct = 0;
  let maxAdvPct = 0;
  let mfeLongAtr = 0;
  let maeLongAtr = 0;
  let mfeShortAtr = 0;
  let maeShortAtr = 0;

  const maxBar = Math.min(bars.length - 1, entryIdx + horizonBars);

  // Measure full horizon excursion cleanly first for historical MFE/MAE calibration
  for (let k = entryIdx + 1; k <= maxBar; k++) {
    const b = bars[k];
    const upEx = Math.max(0, b.high - entry);
    const dnEx = Math.max(0, entry - b.low);
    const upPct = ((b.high - entry) / entry) * 100;
    const dnPct = ((b.low - entry) / entry) * 100;
    if (upPct > maxFavPct) maxFavPct = upPct;
    if (dnPct < maxAdvPct) maxAdvPct = dnPct;
    if (upEx / safeAtr > mfeLongAtr) mfeLongAtr = upEx / safeAtr;
    if (dnEx / safeAtr > maeLongAtr) maeLongAtr = dnEx / safeAtr;
    if (dnEx / safeAtr > mfeShortAtr) mfeShortAtr = dnEx / safeAtr;
    if (upEx / safeAtr > maeShortAtr) maeShortAtr = upEx / safeAtr;
  }

  // First-touch classification
  for (let k = entryIdx + 1; k <= maxBar; k++) {
    const bar = bars[k];
    const gapUp = bar.open >= upThresholdPrice;
    const gapDown = bar.open <= downThresholdPrice;
    if (gapUp && gapDown) {
      return {
        outcome: 'AMBIGUOUS',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }
    if (gapUp) {
      return {
        outcome: 'BULLISH',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }
    if (gapDown) {
      return {
        outcome: 'BEARISH',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }

    const hitUp = bar.high >= upThresholdPrice;
    const hitDown = bar.low <= downThresholdPrice;
    if (hitUp && hitDown) {
      return {
        outcome: 'AMBIGUOUS',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }
    if (hitUp) {
      return {
        outcome: 'BULLISH',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }
    if (hitDown) {
      return {
        outcome: 'BEARISH',
        upThresholdPrice,
        downThresholdPrice,
        maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
        maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
        mfeLongAtr,
        maeLongAtr,
        mfeShortAtr,
        maeShortAtr,
        resolutionTimeIso: new Date(bar.time * 1000).toISOString(),
        barsToResolution: k - entryIdx,
      };
    }
  }

  return {
    outcome: 'UNRESOLVED',
    upThresholdPrice,
    downThresholdPrice,
    maxFavorableMovePct: Number(maxFavPct.toFixed(2)),
    maxAdverseMovePct: Number(maxAdvPct.toFixed(2)),
    mfeLongAtr,
    maeLongAtr,
    mfeShortAtr,
    maeShortAtr,
    resolutionTimeIso: null,
    barsToResolution: maxBar - entryIdx,
  };
}

interface RawMatchedEval {
  fp: SetupFingerprint;
  similarity: number;
  evalRes: ReturnType<typeof evaluateSubsequentOutcome>;
}

/**
 * Simulates explicit SL / TP1 / TP2 levels across matched historical bars including
 * realistic transaction costs & slippage (costBps = 8) and strict intra-bar ambiguity guards.
 */
function simulateMatchedTradesForDirection(params: {
  bars: OhlcvBar[];
  matched: RawMatchedEval[];
  direction: 'LONG' | 'SHORT';
  horizonBars: number;
  minimumSampleSize: number;
  insufficientGlobal: boolean;
}): {
  stats: DirectionalHistoricalLevelStats;
  perMatch: Map<string, {
    firstHit: 'TP1' | 'SL' | 'AMBIGUOUS' | 'UNRESOLVED';
    tp1Hit: boolean;
    tp2Hit: boolean;
    slHit: boolean;
    barsToTp1: number | null;
    barsToTp2: number | null;
    barsToSl: number | null;
  }>;
} {
  const { bars, matched, direction, horizonBars, minimumSampleSize, insufficientGlobal } = params;
  const costAppliedBps = 8; // 8 bps combined slippage + fee assumption
  const halfCostFrac = costAppliedBps / 2 / 10000;
  const perMatch = new Map<
    string,
    {
      firstHit: 'TP1' | 'SL' | 'AMBIGUOUS' | 'UNRESOLVED';
      tp1Hit: boolean;
      tp2Hit: boolean;
      slHit: boolean;
      barsToTp1: number | null;
      barsToTp2: number | null;
      barsToSl: number | null;
    }
  >();

  // Step 11: Calibrate ATR multipliers strictly on the earlier 60% in-sample window to avoid overfitting
  const calCount = matched.length >= 10 ? Math.floor(matched.length * 0.6) : matched.length;
  const calibrationSlice = matched.slice(0, Math.max(1, calCount));

  const mfeArr = calibrationSlice
    .map((m) => (direction === 'LONG' ? m.evalRes.mfeLongAtr : m.evalRes.mfeShortAtr))
    .sort((a, b) => a - b);
  const maeArr = calibrationSlice
    .map((m) => (direction === 'LONG' ? m.evalRes.maeLongAtr : m.evalRes.maeShortAtr))
    .sort((a, b) => a - b);

  // Calibrate SL from historical MAE 55th percentile (clamped to sane structural range [1.15, 2.2] ATR)
  const rawMae55 = quantile(maeArr, 0.55);
  const recommendedSlAtr = Number(
    Math.min(2.2, Math.max(1.15, rawMae55 > 0 ? rawMae55 * 1.05 : 1.35)).toFixed(2)
  );

  // Calibrate TP1 from historical favorable MFE among upper half of moves (strictly >= 2.0 * SL)
  const rawMfe60 = quantile(mfeArr, 0.6);
  const rawMfe80 = quantile(mfeArr, 0.8);
  const minTp1Atr = recommendedSlAtr * 2.02;
  const recommendedTp1Atr = Number(
    Math.max(minTp1Atr, Math.min(recommendedSlAtr * 3.2, rawMfe60 > 0 ? rawMfe60 : minTp1Atr)).toFixed(2)
  );
  const recommendedTp2Atr = Number(
    Math.max(recommendedTp1Atr + recommendedSlAtr * 0.9, Math.min(recommendedSlAtr * 5.0, rawMfe80)).toFixed(2)
  );

  const mfePctList = matched
    .map((m) =>
      direction === 'LONG'
        ? (m.evalRes.mfeLongAtr * m.fp.atr14 * 100) / m.fp.close
        : (m.evalRes.mfeShortAtr * m.fp.atr14 * 100) / m.fp.close
    )
    .sort((a, b) => a - b);
  const maePctList = matched
    .map((m) =>
      direction === 'LONG'
        ? (m.evalRes.maeLongAtr * m.fp.atr14 * 100) / m.fp.close
        : (m.evalRes.maeShortAtr * m.fp.atr14 * 100) / m.fp.close
    )
    .sort((a, b) => a - b);

  const oosStartIdx = matched.length >= 10 ? calCount : 0;
  let tp1HitCount = 0;
  let tp2HitCount = 0;
  let slHitCount = 0;
  let ambiguousCount = 0;
  let unresolvedCount = 0;
  let oosTp1Hits = 0;
  let oosSlHits = 0;
  let winReturnSumPct = 0;
  let lossReturnAbsSumPct = 0;
  const roundTripCostPct = (costAppliedBps / 10000) * 100;

  matched.forEach((m, idx) => {
    const entry = m.fp.close;
    const atr = m.fp.atr14;
    const effEntry = direction === 'LONG' ? entry * (1 + halfCostFrac) : entry * (1 - halfCostFrac);
    const slPrice =
      direction === 'LONG'
        ? effEntry - recommendedSlAtr * atr
        : effEntry + recommendedSlAtr * atr;
    const tp1Price =
      direction === 'LONG'
        ? effEntry * (1 + halfCostFrac) + recommendedTp1Atr * atr
        : effEntry * (1 - halfCostFrac) - recommendedTp1Atr * atr;
    const tp2Price =
      direction === 'LONG'
        ? effEntry * (1 + halfCostFrac) + recommendedTp2Atr * atr
        : effEntry * (1 - halfCostFrac) - recommendedTp2Atr * atr;

    const maxBar = Math.min(bars.length - 1, m.fp.barIndex + horizonBars);
    let firstHit: 'TP1' | 'SL' | 'AMBIGUOUS' | 'UNRESOLVED' = 'UNRESOLVED';
    let tp1Hit = false;
    let tp2Hit = false;
    let slHit = false;
    let barsToTp1: number | null = null;
    let barsToTp2: number | null = null;
    let barsToSl: number | null = null;

    for (let k = m.fp.barIndex + 1; k <= maxBar; k++) {
      const bar = bars[k];
      const barDist = k - m.fp.barIndex;

      const slBreached = direction === 'LONG' ? bar.low <= slPrice : bar.high >= slPrice;
      const tp1Breached = direction === 'LONG' ? bar.high >= tp1Price : bar.low <= tp1Price;
      const tp2Breached = direction === 'LONG' ? bar.high >= tp2Price : bar.low <= tp2Price;

      if (!tp1Hit && !slHit) {
        const gapSl = direction === 'LONG' ? bar.open <= slPrice : bar.open >= slPrice;
        const gapTp1 = direction === 'LONG' ? bar.open >= tp1Price : bar.open <= tp1Price;
        if (gapSl && gapTp1) {
          firstHit = 'AMBIGUOUS';
          break;
        }
        if (gapSl) {
          slHit = true;
          firstHit = 'SL';
          barsToSl = barDist;
          break;
        }
        if (gapTp1) {
          tp1Hit = true;
          firstHit = 'TP1';
          barsToTp1 = barDist;
          const gapTp2 = direction === 'LONG' ? bar.open >= tp2Price : bar.open <= tp2Price;
          if (gapTp2 || (tp2Breached && !slBreached)) {
            tp2Hit = true;
            barsToTp2 = barDist;
            break;
          }
          continue;
        }

        if (slBreached && tp1Breached) {
          firstHit = 'AMBIGUOUS';
          break;
        }
        if (slBreached) {
          slHit = true;
          firstHit = 'SL';
          barsToSl = barDist;
          break;
        }
        if (tp1Breached) {
          tp1Hit = true;
          firstHit = 'TP1';
          barsToTp1 = barDist;
          if (tp2Breached && !slBreached) {
            tp2Hit = true;
            barsToTp2 = barDist;
            break;
          }
          continue;
        }
      } else if (tp1Hit && !tp2Hit) {
        // After TP1 hit, check if price extends to TP2 before pulling back to SL
        if (slBreached && tp2Breached) {
          // Conservative: cannot determine intra-bar order for extension
          break;
        }
        if (slBreached) {
          break;
        }
        if (tp2Breached) {
          tp2Hit = true;
          barsToTp2 = barDist;
          break;
        }
      }
    }

    if (firstHit === 'TP1') {
      tp1HitCount += 1;
      if (tp2Hit) tp2HitCount += 1;
      if (idx >= oosStartIdx) oosTp1Hits += 1;
      const targetAtr = tp2Hit ? recommendedTp2Atr : recommendedTp1Atr;
      const grossGainPct = ((targetAtr * atr) / Math.max(1e-9, effEntry)) * 100;
      winReturnSumPct += Math.max(0, grossGainPct - roundTripCostPct);
    } else if (firstHit === 'SL') {
      slHitCount += 1;
      if (idx >= oosStartIdx) oosSlHits += 1;
      const grossLossPct = ((recommendedSlAtr * atr) / Math.max(1e-9, effEntry)) * 100;
      lossReturnAbsSumPct += grossLossPct + roundTripCostPct;
    } else if (firstHit === 'AMBIGUOUS') {
      ambiguousCount += 1;
    } else {
      unresolvedCount += 1;
    }

    perMatch.set(m.fp.time.toString(), {
      firstHit,
      tp1Hit,
      tp2Hit,
      slHit,
      barsToTp1,
      barsToTp2,
      barsToSl,
    });
  });

  const validTrades = tp1HitCount + slHitCount;
  const oosValidTrades = oosTp1Hits + oosSlHits;
  const insufficient = insufficientGlobal || validTrades < Math.min(4, minimumSampleSize);
  const avgProfitPct =
    !insufficient && tp1HitCount > 0 ? Number((winReturnSumPct / tp1HitCount).toFixed(2)) : null;
  const avgLossPct =
    !insufficient && slHitCount > 0 ? Number((-lossReturnAbsSumPct / slHitCount).toFixed(2)) : null;
  const expectancyPct =
    !insufficient && validTrades > 0
      ? Number(((winReturnSumPct - lossReturnAbsSumPct) / validTrades).toFixed(2))
      : null;

  return {
    stats: {
      direction,
      validTrades,
      tp1HitCount,
      tp2HitCount,
      slHitCount,
      ambiguousCount,
      unresolvedCount,
      tp1HitRatePct: !insufficient && validTrades > 0 ? Number(((tp1HitCount / validTrades) * 100).toFixed(1)) : null,
      tp2HitRatePct: !insufficient && validTrades > 0 ? Number(((tp2HitCount / validTrades) * 100).toFixed(1)) : null,
      slHitRatePct: !insufficient && validTrades > 0 ? Number(((slHitCount / validTrades) * 100).toFixed(1)) : null,
      avgProfitPct,
      avgLossPct,
      expectancyPct,
      medianMfeAtr: Number(quantile(mfeArr, 0.5).toFixed(2)),
      medianMaeAtr: Number(quantile(maeArr, 0.5).toFixed(2)),
      medianMfePct: Number(quantile(mfePctList, 0.5).toFixed(2)),
      medianMaePct: Number(quantile(maePctList, 0.5).toFixed(2)),
      recommendedSlAtr,
      recommendedTp1Atr,
      recommendedTp2Atr,
      oosValidTrades,
      oosTp1HitRatePct:
        !insufficient && oosValidTrades >= 3
          ? Number(((oosTp1Hits / oosValidTrades) * 100).toFixed(1))
          : null,
      costAppliedBps,
    },
    perMatch,
  };
}

export const DEFAULT_HISTORICAL_STRATEGY_VERSION = 'HIST_BACKTEST_V2';
const MAX_HISTORICAL_CACHE_ENTRIES = 60;
const historicalSetupCache = new Map<string, HistoricalSimilarSetupAnalysis>();
let historicalCacheHits = 0;
let historicalCacheMisses = 0;

export function clearHistoricalMatcherCache(): void {
  historicalSetupCache.clear();
  historicalCacheHits = 0;
  historicalCacheMisses = 0;
}

export function getHistoricalMatcherCacheStats() {
  return {
    entries: historicalSetupCache.size,
    hits: historicalCacheHits,
    misses: historicalCacheMisses,
  };
}

export function findSimilarHistoricalSetups(params: {
  bars: OhlcvBar[];
  symbol: string;
  timeframe: Timeframe;
  similarityThreshold?: number;
  evaluationHorizonBars?: number;
  minimumSampleSize?: number;
  lookbackDays?: number;
  strategyVersion?: string;
}): HistoricalSimilarSetupAnalysis {
  const {
    bars,
    symbol,
    timeframe,
    similarityThreshold = 68,
    evaluationHorizonBars = 24,
    minimumSampleSize = 8,
    lookbackDays = 180,
    strategyVersion = DEFAULT_HISTORICAL_STRATEGY_VERSION,
  } = params;

  // Constrain historical pattern scan to the configured 6-10 month lookback window relative to latest bar,
  // while keeping earlier bars for long-period indicator warm-up (e.g. EMA 200).
  const lookbackSec = Math.max(30, lookbackDays) * 86400;
  const latestBarTime = bars[bars.length - 1]?.time ?? 0;
  const latestBarClose = bars[bars.length - 1]?.close ?? 0;
  const windowCutoffSec = latestBarTime - lookbackSec;
  const firstInWindowIdx = bars.findIndex((b) => b.time >= windowCutoffSec);
  const windowStartIdx = firstInWindowIdx >= 0 ? firstInWindowIdx : 0;
  const windowBarsCount = Math.max(0, bars.length - windowStartIdx);

  const cacheKey = `${symbol.toUpperCase()}:${timeframe}:${strategyVersion}:${lookbackDays}:${bars.length}:${bars[windowStartIdx]?.time ?? 0}:${latestBarTime}:${latestBarClose}:${similarityThreshold}:${evaluationHorizonBars}:${minimumSampleSize}`;
  const cached = historicalSetupCache.get(cacheKey);
  if (cached) {
    historicalCacheHits += 1;
    historicalSetupCache.delete(cacheKey);
    historicalSetupCache.set(cacheKey, cached);
    return { ...cached, cacheHit: true };
  }
  historicalCacheMisses += 1;

  const startIso = bars[windowStartIdx] ? new Date(bars[windowStartIdx].time * 1000).toISOString() : '';
  const endIso = bars[bars.length - 1]
    ? new Date(bars[bars.length - 1].time * 1000).toISOString()
    : '';
  const lookbackDaysScanned =
    bars[windowStartIdx] && bars[bars.length - 1]
      ? Math.max(1, Math.round((bars[bars.length - 1].time - bars[windowStartIdx].time) / 86400))
      : 0;

  const closes = bars.map((b) => b.close);
  const series = {
    ema9: computeEma(closes, 9),
    ema20: computeEma(closes, 20),
    ema50: computeEma(closes, 50),
    ema100: computeEma(closes, 100),
    ema200: computeEma(closes, 200),
    rsi14: computeRsi(closes, 14),
    macdHist: computeMacd(closes, 12, 26, 9).histogram,
    atr14: computeAtr(bars, 14),
    vwap: computeVwap(bars),
  };

  const currentIdx = bars.length - 1;
  const currentFp = currentIdx >= 55 ? buildFingerprintAt(currentIdx, bars, series) : null;

  const emptyLevelStats = (direction: 'LONG' | 'SHORT'): DirectionalHistoricalLevelStats => ({
    direction,
    validTrades: 0,
    tp1HitCount: 0,
    tp2HitCount: 0,
    slHitCount: 0,
    ambiguousCount: 0,
    unresolvedCount: 0,
    tp1HitRatePct: null,
    tp2HitRatePct: null,
    slHitRatePct: null,
    avgProfitPct: null,
    avgLossPct: null,
    expectancyPct: null,
    medianMfeAtr: 0,
    medianMaeAtr: 0,
    medianMfePct: 0,
    medianMaePct: 0,
    recommendedSlAtr: 1.35,
    recommendedTp1Atr: 2.75,
    recommendedTp2Atr: 4.0,
    oosValidTrades: 0,
    oosTp1HitRatePct: null,
    costAppliedBps: 8,
  });

  if (!currentFp || bars.length < 100) {
    return {
      symbol,
      timeframe,
      similarityThreshold,
      evaluationHorizonBars,
      minimumSampleSize,
      similarSetupsFound: 0,
      validClassifiedOutcomes: 0,
      bullishCount: 0,
      bearishCount: 0,
      ambiguousCount: 0,
      unresolvedCount: 0,
      bullishPct: null,
      bearishPct: null,
      insufficientData: true,
      insufficientReason: `Insufficient Historical Data: ${bars.length} bar(s) available; minimum 100 required for non-overlapping pattern simulation.`,
      averageSimilarityScore: null,
      detectedCurrentRegime: currentFp?.setupRegime ?? 'RANGE',
      detectedCurrentBos: currentFp?.bosSignal ?? 'NONE',
      detectedCurrentSweep: currentFp?.liquiditySweep ?? 'NONE',
      currentPatternTag: currentFp?.patternTag ?? 'Unavailable',
      lookbackDaysScanned,
      strategyVersion,
      cacheHit: false,
      inconclusiveCount: 0,
      historicalCalculationNote: `Insufficient History: 0 valid historical matches (${bars.length} bar(s) available; min 100 needed).`,
      longLevelStats: emptyLevelStats('LONG'),
      shortLevelStats: emptyLevelStats('SHORT'),
      dateRange: { startIso, endIso, barsScanned: windowBarsCount },
      methodologySummary:
        `Historical causal multi-factor pattern backtest over ${lookbackDaysScanned} days (EMA 9/20/50/100/200, Breakout/Reversal, BOS/CHoCH, RSI, MACD, VWAP, S/R ATR dist, Volatility, Volume) using non-overlapping forward horizons and strict ambiguity exclusion.`,
      thresholdRuleLabel: 'First-touch ±1.5 × ATR(14) & cost-adjusted SL/TP1/TP2 simulation within 24 bars',
      currentFingerprintSummary: 'Unavailable',
      matches: [],
    };
  }

  const currentFingerprintSummary = `${currentFp.patternTag} · ${currentFp.emaStack} · ${currentFp.trendStructure} · RSI ${currentFp.rsi14.toFixed(
    1
  )} · ATR ${currentFp.volatilityPct.toFixed(2)}%`;

  const rawMatched: RawMatchedEval[] = [];
  const minCooldownBars = 8;
  const scanStartIdx = Math.max(55, windowStartIdx);
  const lastSearchIdx = currentIdx - evaluationHorizonBars - 2;

  for (let i = scanStartIdx; i <= lastSearchIdx; ) {
    const candidate = buildFingerprintAt(i, bars, series);
    if (!candidate) {
      i += 1;
      continue;
    }

    const similarity = computeSetupSimilarity(currentFp, candidate);
    if (similarity >= similarityThreshold) {
      const evalRes = evaluateSubsequentOutcome(bars, i, candidate.atr14, evaluationHorizonBars);
      rawMatched.push({ fp: candidate, similarity, evalRes });

      // Strict non-overlapping jump: never match duplicate overlapping candles
      i += Math.max(minCooldownBars, evalRes.barsToResolution);
    } else {
      i += 1;
    }
  }

  let bullishCount = 0;
  let bearishCount = 0;
  let ambiguousCount = 0;
  let unresolvedCount = 0;
  let simSum = 0;

  for (const m of rawMatched) {
    simSum += m.similarity;
    if (m.evalRes.outcome === 'BULLISH') bullishCount += 1;
    else if (m.evalRes.outcome === 'BEARISH') bearishCount += 1;
    else if (m.evalRes.outcome === 'AMBIGUOUS') ambiguousCount += 1;
    else unresolvedCount += 1;
  }

  const validClassifiedOutcomes = bullishCount + bearishCount;
  const insufficientData = validClassifiedOutcomes < minimumSampleSize;

  let bullishPct: number | null = null;
  let bearishPct: number | null = null;
  let insufficientReason: string | null = null;

  if (!insufficientData && validClassifiedOutcomes > 0) {
    bullishPct = Number(((bullishCount / validClassifiedOutcomes) * 100).toFixed(1));
    bearishPct = Number((100 - bullishPct).toFixed(1));
  } else {
    insufficientReason = `Insufficient Historical Data: found ${validClassifiedOutcomes} valid classified observation(s) (${rawMatched.length} similar patterns); minimum ${minimumSampleSize} required.`;
  }

  const longSim = simulateMatchedTradesForDirection({
    bars,
    matched: rawMatched,
    direction: 'LONG',
    horizonBars: evaluationHorizonBars,
    minimumSampleSize,
    insufficientGlobal: insufficientData,
  });

  const shortSim = simulateMatchedTradesForDirection({
    bars,
    matched: rawMatched,
    direction: 'SHORT',
    horizonBars: evaluationHorizonBars,
    minimumSampleSize,
    insufficientGlobal: insufficientData,
  });

  const primaryIsShort =
    currentFp.setupRegime === 'BEARISH_BREAKOUT' ||
    currentFp.setupRegime === 'BEARISH_REVERSAL' ||
    currentFp.emaStack === 'BEAR_ALIGNED';

  const matches: HistoricalMatchRecord[] = rawMatched
    .map((m) => {
      const simInfo = (primaryIsShort ? shortSim.perMatch : longSim.perMatch).get(
        m.fp.time.toString()
      );
      return {
        id: `hist-${m.fp.time}`,
        barIndex: m.fp.barIndex,
        entryTime: m.fp.time,
        entryTimeIso: new Date(m.fp.time * 1000).toISOString(),
        resolutionTimeIso: m.evalRes.resolutionTimeIso,
        entryPrice: m.fp.close,
        upThresholdPrice: m.evalRes.upThresholdPrice,
        downThresholdPrice: m.evalRes.downThresholdPrice,
        similarityScore: m.similarity,
        maxFavorableMovePct: m.evalRes.maxFavorableMovePct,
        maxAdverseMovePct: m.evalRes.maxAdverseMovePct,
        outcome: m.evalRes.outcome,
        barsToResolution: m.evalRes.barsToResolution,
        patternTag: m.fp.patternTag,
        setupRegime: m.fp.setupRegime,
        simulatedFirstHit: simInfo?.firstHit,
        tp1Hit: simInfo?.tp1Hit,
        tp2Hit: simInfo?.tp2Hit,
        slHit: simInfo?.slHit,
        barsToTp1: simInfo?.barsToTp1 ?? null,
        barsToTp2: simInfo?.barsToTp2 ?? null,
        barsToSl: simInfo?.barsToSl ?? null,
      };
    })
    .reverse();

  const inconclusiveCount = ambiguousCount + unresolvedCount;
  const historicalCalculationNote =
    validClassifiedOutcomes > 0 && bullishPct !== null && bearishPct !== null
      ? `${bullishCount} bullish / ${validClassifiedOutcomes} valid (${bullishPct}%) and ${bearishCount} bearish / ${validClassifiedOutcomes} valid (${bearishPct}%) from ${rawMatched.length} non-overlapping matches; ${inconclusiveCount} inconclusive (${ambiguousCount} same-bar ambiguous, ${unresolvedCount} unresolved) excluded from denominator.`
      : `${validClassifiedOutcomes} valid / ${rawMatched.length} matched (${inconclusiveCount} inconclusive) — below ${minimumSampleSize} minimum sample threshold.`;

  const result: HistoricalSimilarSetupAnalysis = {
    symbol,
    timeframe,
    similarityThreshold,
    evaluationHorizonBars,
    minimumSampleSize,
    similarSetupsFound: rawMatched.length,
    validClassifiedOutcomes,
    bullishCount,
    bearishCount,
    ambiguousCount,
    unresolvedCount,
    inconclusiveCount,
    bullishPct,
    bearishPct,
    insufficientData,
    insufficientReason,
    averageSimilarityScore:
      rawMatched.length > 0 ? Number((simSum / rawMatched.length).toFixed(1)) : null,
    detectedCurrentRegime: currentFp.setupRegime ?? 'RANGE',
    detectedCurrentBos: currentFp.bosSignal ?? 'NONE',
    detectedCurrentSweep: currentFp.liquiditySweep ?? 'NONE',
    currentPatternTag: currentFp.patternTag ?? 'Range Equilibrium',
    lookbackDaysScanned,
    strategyVersion,
    cacheHit: false,
    historicalCalculationNote,
    longLevelStats: longSim.stats,
    shortLevelStats: shortSim.stats,
    dateRange: {
      startIso,
      endIso,
      barsScanned: windowBarsCount,
    },
    methodologySummary:
      `${lookbackDaysScanned}-day (~${Math.max(1, Math.round(lookbackDaysScanned / 30))}M) causal pattern backtest (EMA 9/20/50/100/200, Breakout/Reversal, BOS/CHoCH, RSI, MACD, VWAP, S/R ATR dist, Volatility, Volume) using 60/40 in-sample calibration / OOS evaluation, 8 bps slippage+fee adjustment, and strict ambiguity exclusion.`,
    thresholdRuleLabel:
      'First-touch ±1.5 × ATR(14) & cost-adjusted SL/TP1/TP2 simulation within 24 bars',
    currentFingerprintSummary,
    matches,
  };

  if (historicalSetupCache.size >= MAX_HISTORICAL_CACHE_ENTRIES) {
    const oldestKey = historicalSetupCache.keys().next().value;
    if (oldestKey) historicalSetupCache.delete(oldestKey);
  }
  historicalSetupCache.set(cacheKey, result);
  return result;
}
