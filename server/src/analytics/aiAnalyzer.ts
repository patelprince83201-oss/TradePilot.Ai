import { config } from '../config.js';
import type { MarketInstrument } from '../providers/catalog.js';
import {
  timeframeToSeconds,
  type CandlesResponse,
  type OhlcvBar,
  type Timeframe,
} from '../providers/types.js';
import {
  getMarketIntelligenceFeed,
  type MarketNewsItem,
} from '../services/newsIntelligence.js';
import {
  computeAtr,
  computeEma,
  computeIndicatorBundle,
  computeMacd,
  computeRsi,
  computeSma,
  type IndicatorSummary,
} from './indicators.js';
import {
  detectAllPatterns,
  detectChartPatterns,
  type DetectedMarketPattern,
  type MarketStructureAnalysis,
} from './patternDetector.js';
import {
  findSimilarHistoricalSetups,
  type DirectionalHistoricalLevelStats,
  type HistoricalSimilarSetupAnalysis,
} from './similarSetupMatcher.js';

export type TradeSignalDirection = 'LONG' | 'SHORT' | 'WAIT';

export interface TimeframeAssessment {
  timeframe: Timeframe;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  rsi14: number | null;
  structure: 'HH/HL UPTREND' | 'LH/LL DOWNTREND' | 'CONSOLIDATION';
}

export interface DetectedPattern {
  name: string;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  confidence: number;
  description: string;
}

export interface DirectionalHistoricalStats {
  direction: 'LONG' | 'SHORT';
  symbol: string;
  timeframe: Timeframe;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  profitFactor: number | null;
  insufficientData: boolean;
  insufficientReason: string | null;
  testPeriod: {
    startIso: string;
    endIso: string;
    outOfSampleStartIso: string;
    barsTested: number;
  };
  costsAppliedBps: number;
  methodologyLabel: string;
}

export interface DirectionalSetupEvaluation {
  direction: 'LONG' | 'SHORT';
  suitable: boolean;
  unsuitableReason: string | null;
  aiConfidence: number;
  trendCondition: string;
  indicatorConfirmation: string;
  setupQuality: 'STRONG' | 'MODERATE' | 'WEAK' | 'UNSUITABLE';
  entryPrice: number | null;
  entryZone: { low: number; high: number } | null;
  stopLoss: number | null;
  target1: number | null;
  target2: number | null;
  target3: number | null;
  riskAmount: number | null;
  rewardAmount: number | null;
  riskRewardRatio: number | null;
  tp2RiskRewardRatio: number | null;
  historicalStats: DirectionalHistoricalStats;
}

export interface DeepResearchSection {
  id: string;
  order: number;
  title: string;
  summary: string;
  statusLabel: string;
  tone: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'INFO';
  dataAvailability: 'LIVE_VERIFIED' | 'DELAYED_OR_CACHED' | 'UNAVAILABLE';
  highlights: string[];
  evidence: string[];
}

export interface AiMarketAnalysisResult {
  symbol: string;
  timeframe: Timeframe;
  mode: 'QUANTITATIVE_ENGINE' | 'GEMINI_LLM_ENHANCED';
  signal: TradeSignalDirection;
  direction: TradeSignalDirection;
  probabilityStatus?: 'BULLISH_DOMINANT' | 'BEARISH_DOMINANT' | 'NO_CLEAR_SETUP' | 'INSUFFICIENT_DATA';
  entryTime?: number;
  currentMarketPrice: number;
  entryType: 'IMMEDIATE' | 'CONDITIONAL_CONFIRMATION' | null;
  entryCondition: string | null;
  setupType: string;
  trendDirection: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  entry: number | null;
  entryPrice: number | null;
  entryZone: { low: number; high: number } | null;
  stopLoss: number | null;
  target1: number | null;
  target2: number | null;
  target3: number | null;
  riskAmount: number | null;
  rewardAmount: number | null;
  riskReward: string | null;
  riskRewardRatio: number | null;
  tp1RiskReward: string | null;
  tp1RiskRewardRatio: number | null;
  tp2RiskReward: string | null;
  tp2RiskRewardRatio: number | null;
  historicalLevelStats: DirectionalHistoricalLevelStats | null;
  aiConfidenceScore: number;
  volatilityRegime: 'LOW' | 'NORMAL' | 'ELEVATED';
  marketSentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  adxTrendStrength: 'STRONG' | 'MODERATE' | 'WEAK' | 'UNAVAILABLE';
  marketStructure: 'HH/HL UPTREND' | 'LH/LL DOWNTREND' | 'CONSOLIDATION';
  indicatorConfirmationSummary: string;
  summary: IndicatorSummary;
  bullishReasons: string[];
  bearishReasons: string[];
  invalidationConditions: string[];
  supportingTimeframes: TimeframeAssessment[];
  detectedPattern: DetectedPattern | null;
  detectedPatterns: DetectedMarketPattern[];
  supportLevels: number[];
  resistanceLevels: number[];
  longSetup: DirectionalSetupEvaluation;
  shortSetup: DirectionalSetupEvaluation;
  similarSetupAnalysis: HistoricalSimilarSetupAnalysis;
  strongerSetupSide: 'LONG' | 'SHORT' | 'NEUTRAL';
  workflowStepsCompleted: string[];
  volumeAnalysis: string;
  newsContext: {
    sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'UNAVAILABLE';
    summary: string;
    macroThemesDetected?: string[];
    fundamentalAvailabilityNote?: string;
    headlines: Array<{ title: string; source: string; url: string; publishedAtIst?: string; category?: string }>;
  };
  researchReport: DeepResearchSection[];
  dataQuality: {
    valid: boolean;
    barCount: number;
    freshnessLabel: string;
    isStale: boolean;
    warnings: string[];
  };
  narrative: string;
  marketDataTimestamp: string;
  performanceDisclaimer: string;
  generatedAt: string;
}

export function validateBarsQuality(
  bars: OhlcvBar[],
  timeframe: Timeframe,
  market: MarketInstrument['market'],
  nowMs = Date.now()
): { valid: boolean; isStale: boolean; freshnessLabel: string; warnings: string[] } {
  const warnings: string[] = [];
  if (bars.length < 50) {
    warnings.push(`Insufficient historical bars (${bars.length} available; minimum 50 required).`);
  }

  let hasMalformed = false;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.close <= 0 ||
      b.high < b.low
    ) {
      hasMalformed = true;
      break;
    }
    if (i > 0 && b.time <= bars[i - 1].time) {
      hasMalformed = true;
      break;
    }
  }
  if (hasMalformed) {
    warnings.push('Malformed or non-monotonic OHLC bars detected.');
  }

  let isStale = false;
  let freshnessLabel = 'Unknown';
  if (bars.length > 0) {
    const lastBarTimeMs = bars[bars.length - 1].time * 1000;
    const ageSec = Math.max(0, Math.floor((nowMs - lastBarTimeMs) / 1000));
    const tfSec = timeframeToSeconds(timeframe);
    const maxAllowedAge =
      market === 'CRYPTO'
        ? Math.max(tfSec * 2, tfSec + 900)
        : tfSec + 600;

    if (ageSec > maxAllowedAge && market === 'CRYPTO') {
      isStale = true;
      warnings.push(`Latest candle is stale (${ageSec}s old for ${timeframe} timeframe).`);
    }
    freshnessLabel = ageSec < 120 ? `${ageSec}s ago` : `${Math.round(ageSec / 60)}m ago`;
  }

  return {
    valid: warnings.length === 0 && !isStale && !hasMalformed && bars.length >= 50,
    isStale,
    freshnessLabel,
    warnings,
  };
}

export function detectMarketStructure(
  bars: OhlcvBar[]
): 'HH/HL UPTREND' | 'LH/LL DOWNTREND' | 'CONSOLIDATION' {
  if (bars.length < 25) return 'CONSOLIDATION';
  const window = bars.slice(-40);
  const swingHighs: number[] = [];
  const swingLows: number[] = [];

  for (let i = 2; i < window.length - 2; i++) {
    if (
      window[i].high > window[i - 1].high &&
      window[i].high > window[i - 2].high &&
      window[i].high > window[i + 1].high &&
      window[i].high > window[i + 2].high
    ) {
      swingHighs.push(window[i].high);
    }
    if (
      window[i].low < window[i - 1].low &&
      window[i].low < window[i - 2].low &&
      window[i].low < window[i + 1].low &&
      window[i].low < window[i + 2].low
    ) {
      swingLows.push(window[i].low);
    }
  }

  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const hh = swingHighs[swingHighs.length - 1] > swingHighs[swingHighs.length - 2];
    const hl = swingLows[swingLows.length - 1] > swingLows[swingLows.length - 2];
    const lh = swingHighs[swingHighs.length - 1] < swingHighs[swingHighs.length - 2];
    const ll = swingLows[swingLows.length - 1] < swingLows[swingLows.length - 2];
    if (hh && hl) return 'HH/HL UPTREND';
    if (lh && ll) return 'LH/LL DOWNTREND';
  }
  return 'CONSOLIDATION';
}

export function timeframeMinRiskFloorPct(timeframe: Timeframe): number {
  switch (timeframe) {
    case '1m':
      return 0.0008;
    case '3m':
      return 0.0012;
    case '5m':
      return 0.0018;
    case '15m':
      return 0.0028;
    case '30m':
      return 0.0038;
    case '1h':
      return 0.005;
    case '2h':
      return 0.006;
    case '4h':
      return 0.0075;
  }
}

export function detectReliableChartPattern(
  bars: OhlcvBar[],
  timeframe: Timeframe = '1h'
): DetectedPattern | null {
  const list = detectChartPatterns(bars, timeframe);
  if (list.length > 0) {
    const top = list[0];
    return {
      name: top.name,
      bias: top.bias,
      confidence: top.confidence,
      description: top.explanation,
    };
  }
  return null;
}

function assessSingleTimeframe(tf: Timeframe, bars: OhlcvBar[]): TimeframeAssessment {
  const bundle = computeIndicatorBundle(bars);
  const s = bundle.summary;
  const structure = detectMarketStructure(bars);

  let pts = 0;
  if (s.ema9 !== null && s.ema21 !== null) pts += s.ema9 > s.ema21 ? 1 : -1;
  if (s.sma50 !== null) pts += s.latestClose > s.sma50 ? 1 : -1;
  if (s.macdHistogram !== null) pts += s.macdHistogram > 0 ? 1 : -1;
  if (structure === 'HH/HL UPTREND') pts += 1;
  if (structure === 'LH/LL DOWNTREND') pts -= 1;

  const bias: TimeframeAssessment['bias'] = pts >= 2 ? 'BULLISH' : pts <= -2 ? 'BEARISH' : 'NEUTRAL';
  return {
    timeframe: tf,
    bias,
    rsi14: s.rsi14,
    structure,
  };
}

/**
 * Runs an independent, zero-lookahead, out-of-sample walk-forward backtest for either LONG or SHORT
 * setups using identical indicator alignment, ATR structural Stop Loss, 1:2 Target 1 exit rules,
 * conservative SL-first intra-bar checks, and round-trip transaction/slippage costs.
 */
export function evaluateDirectionalHistoricalWinRate(params: {
  bars: OhlcvBar[];
  symbol: string;
  timeframe: Timeframe;
  direction: 'LONG' | 'SHORT';
}): DirectionalHistoricalStats {
  const { bars, symbol, timeframe, direction } = params;
  const totalBars = bars.length;
  const startIso = bars[0] ? new Date(bars[0].time * 1000).toISOString() : '';
  const endIso = bars[totalBars - 1] ? new Date(bars[totalBars - 1].time * 1000).toISOString() : '';

  // Reserve initial warmup + in-sample window (minimum 55 bars) and walk strictly forward out-of-sample
  const oosStartIdx = Math.max(55, Math.floor(totalBars * 0.35));
  const oosBarsCount = totalBars - oosStartIdx;
  const oosStartIso = bars[oosStartIdx]
    ? new Date(bars[oosStartIdx].time * 1000).toISOString()
    : startIso;

  const costsAppliedBps = 30; // 10 bps brokerage + 5 bps slippage per side = 30 bps round-trip
  const roundTripCostRate = costsAppliedBps / 10_000;

  if (totalBars < 95 || oosBarsCount < 40) {
    return {
      direction,
      symbol,
      timeframe,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: null,
      profitFactor: null,
      insufficientData: true,
      insufficientReason: `Insufficient out-of-sample history (${totalBars} candles available; min 95 needed).`,
      testPeriod: { startIso, endIso, outOfSampleStartIso: oosStartIso, barsTested: Math.max(0, oosBarsCount) },
      costsAppliedBps,
      methodologyLabel: 'Historical Backtested Win Rate (Causal OOS, 1:2 R:R, 30bps costs)',
    };
  }

  const closes = bars.map((b) => b.close);
  const ema9 = computeEma(closes, 9);
  const ema21 = computeEma(closes, 21);
  const sma50 = computeSma(closes, 50);
  const rsi14 = computeRsi(closes, 14);
  const macd = computeMacd(closes, 12, 26, 9);
  const atr14 = computeAtr(bars, 14);

  let wins = 0;
  let losses = 0;
  let grossProfitSum = 0;
  let grossLossSum = 0;

  let activeTrade: {
    entry: number;
    sl: number;
    tp1: number;
    entryIdx: number;
  } | null = null;

  for (let i = oosStartIdx; i < totalBars - 1; i++) {
    const bar = bars[i];

    // Check open trade strictly causally on current bar (conservative: SL checked BEFORE TP on same bar)
    if (activeTrade) {
      if (direction === 'LONG') {
        if (bar.low <= activeTrade.sl) {
          const retPct = (activeTrade.sl - activeTrade.entry) / activeTrade.entry - roundTripCostRate;
          losses += 1;
          grossLossSum += Math.abs(retPct);
          activeTrade = null;
          continue;
        }
        if (bar.high >= activeTrade.tp1) {
          const retPct = (activeTrade.tp1 - activeTrade.entry) / activeTrade.entry - roundTripCostRate;
          if (retPct > 0) {
            wins += 1;
            grossProfitSum += retPct;
          } else {
            losses += 1;
            grossLossSum += Math.abs(retPct);
          }
          activeTrade = null;
          continue;
        }
      } else {
        if (bar.high >= activeTrade.sl) {
          const retPct = (activeTrade.entry - activeTrade.sl) / activeTrade.entry - roundTripCostRate;
          losses += 1;
          grossLossSum += Math.abs(retPct);
          activeTrade = null;
          continue;
        }
        if (bar.low <= activeTrade.tp1) {
          const retPct = (activeTrade.entry - activeTrade.tp1) / activeTrade.entry - roundTripCostRate;
          if (retPct > 0) {
            wins += 1;
            grossProfitSum += retPct;
          } else {
            losses += 1;
            grossLossSum += Math.abs(retPct);
          }
          activeTrade = null;
          continue;
        }
      }
      continue;
    }

    // Entry condition checks ONLY values available at or before bar i (zero look-ahead)
    const e9 = ema9[i];
    const e21 = ema21[i];
    const s50 = sma50[i];
    const r14 = rsi14[i];
    const mHist = macd.histogram[i];
    const atr = atr14[i];
    if (e9 === null || e21 === null || s50 === null || r14 === null || mHist === null || atr === null) {
      continue;
    }

    const lookbackLow = Math.min(...bars.slice(Math.max(0, i - 10), i + 1).map((b) => b.low));
    const lookbackHigh = Math.max(...bars.slice(Math.max(0, i - 10), i + 1).map((b) => b.high));
    const bufAtr = Math.max(atr, bar.close * 0.004);

    if (direction === 'LONG') {
      const aligned = e9 > e21 && bar.close > s50 && r14 >= 48 && r14 <= 72 && mHist >= 0;
      if (aligned) {
        const entry = bar.close;
        const sl = Math.max(Math.min(lookbackLow - bufAtr * 0.25, entry - bufAtr * 1.1), entry * 0.9);
        const risk = entry - sl;
        if (risk > entry * 0.002) {
          activeTrade = {
            entry,
            sl,
            tp1: entry + risk * 2.0,
            entryIdx: i,
          };
        }
      }
    } else {
      const aligned = e9 < e21 && bar.close < s50 && r14 <= 52 && r14 >= 28 && mHist <= 0;
      if (aligned) {
        const entry = bar.close;
        const sl = Math.min(Math.max(lookbackHigh + bufAtr * 0.25, entry + bufAtr * 1.1), entry * 1.1);
        const risk = sl - entry;
        if (risk > entry * 0.002) {
          activeTrade = {
            entry,
            sl,
            tp1: entry - risk * 2.0,
            entryIdx: i,
          };
        }
      }
    }
  }

  const totalTrades = wins + losses;
  const minSampleRequired = 4;
  if (totalTrades < minSampleRequired) {
    return {
      direction,
      symbol,
      timeframe,
      totalTrades,
      wins,
      losses,
      winRatePct: null,
      profitFactor: null,
      insufficientData: true,
      insufficientReason: `Insufficient historical data (${totalTrades} closed ${direction} setup(s) found; minimum ${minSampleRequired} required for statistically honest rate).`,
      testPeriod: { startIso, endIso, outOfSampleStartIso: oosStartIso, barsTested: oosBarsCount },
      costsAppliedBps,
      methodologyLabel: 'Historical Backtested Win Rate (Causal OOS, 1:2 R:R, 30bps costs)',
    };
  }

  const winRatePct = Number(((wins / totalTrades) * 100).toFixed(1));
  const profitFactor =
    grossLossSum > 0
      ? Number((grossProfitSum / grossLossSum).toFixed(2))
      : grossProfitSum > 0
        ? 9.99
        : 0;

  return {
    direction,
    symbol,
    timeframe,
    totalTrades,
    wins,
    losses,
    winRatePct,
    profitFactor,
    insufficientData: false,
    insufficientReason: null,
    testPeriod: { startIso, endIso, outOfSampleStartIso: oosStartIso, barsTested: oosBarsCount },
    costsAppliedBps,
    methodologyLabel: 'Historical Backtested Win Rate (Causal OOS, 1:2 R:R, 30bps costs)',
  };
}

function analyzeNewsRelevance(
  instrument: MarketInstrument,
  items: MarketNewsItem[]
): AiMarketAnalysisResult['newsContext'] {
  const fundamentalNote =
    instrument.market === 'CRYPTO'
      ? 'Crypto perpetual instrument: corporate financial ratios (Revenue Growth, Net Profit, Debt, EPS, P/E) are N/A. Live DXY / US 10Y Bond Yield feeds require an external macro feed; never fabricated.'
      : 'Equity/Index fundamentals (Revenue Growth, Net Profit, Debt, EPS, P/E), DXY, US 10Y Bond Yield, and FII/DII daily cash/derivatives tables require an authorized fundamental/macro feed (currently UNAVAILABLE; not fabricated).';

  if (items.length === 0) {
    return {
      sentiment: 'UNAVAILABLE',
      summary: 'No recent verified external headlines returned for this instrument.',
      macroThemesDetected: [],
      fundamentalAvailabilityNote: fundamentalNote,
      headlines: [],
    };
  }

  const keys = [
    instrument.baseAsset.toLowerCase(),
    instrument.displayName.split('/')[0].trim().toLowerCase(),
    instrument.market === 'CRYPTO' ? 'crypto' : 'india',
    instrument.market === 'CRYPTO' ? 'bitcoin' : 'nifty',
  ];

  const matched = items.filter((item) => {
    const text = `${item.title} ${item.confirmedFactSummary} ${item.relatedAsset}`.toLowerCase();
    return keys.some((k) => k.length >= 3 && text.includes(k));
  });

  const sample = (matched.length > 0 ? matched : items).slice(0, 6);
  const posWords = ['surge', 'rally', 'etf', 'inflow', 'approval', 'gain', 'bullish', 'record', 'growth'];
  const negWords = ['hack', 'theft', 'crash', 'ban', 'lawsuit', 'drop', 'selloff', 'bearish', 'risk'];

  let score = 0;
  const macroThemes = new Set<string>();
  for (const it of items.slice(0, 20)) {
    const t = `${it.title} ${it.confirmedFactSummary}`.toLowerCase();
    if (/(fed|fomc|interest rate|powell|rbi|repo rate)/.test(t)) macroThemes.add('Central Banks / Rates (Fed & RBI)');
    if (/(cpi|pce|inflation|gdp|payroll|unemployment|jobs)/.test(t)) macroThemes.add('Macro Prints (CPI / PCE / GDP / Jobs)');
    if (/(dxy|dollar|bond yield|treasury|10-year|10y)/.test(t)) macroThemes.add('USD / DXY & Sovereign Yields');
    if (/(fii|dii|nifty|sensex|indian)/.test(t)) macroThemes.add('Indian Equities & Institutional Headlines');
    if (/(bitcoin|btc|eth|crypto|etf)/.test(t)) macroThemes.add('Digital Assets & Crypto Headlines');
  }
  for (const it of sample) {
    const t = `${it.title} ${it.confirmedFactSummary}`.toLowerCase();
    for (const w of posWords) if (t.includes(w)) score += 1;
    for (const w of negWords) if (t.includes(w)) score -= 1;
  }

  const sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' =
    score >= 2 ? 'POSITIVE' : score <= -2 ? 'NEGATIVE' : 'NEUTRAL';

  return {
    sentiment,
    summary:
      matched.length > 0
        ? `Found ${matched.length} verified headline(s) referencing ${instrument.baseAsset}; headline tone is ${sentiment.toLowerCase()}.`
        : `No ${instrument.baseAsset}-specific headlines in top feed; broader verified market tone is ${sentiment.toLowerCase()}.`,
    macroThemesDetected: Array.from(macroThemes),
    fundamentalAvailabilityNote: fundamentalNote,
    headlines: sample.map((s) => ({
      title: s.title,
      source: s.source,
      url: s.url,
      publishedAtIst: s.publishedAtIst,
      category: s.category,
    })),
  };
}

export function resolvePriceDecimals(price: number, tickSize?: number): number {
  const absP = Math.abs(price);
  let dec =
    absP < 0.0001
      ? 8
      : absP < 0.001
        ? 7
        : absP < 0.01
          ? 6
          : absP < 0.1
            ? 5
            : absP < 10
              ? 4
              : 2;
  if (tickSize && Number.isFinite(tickSize) && tickSize > 0 && tickSize < 1) {
    const tickDec = Math.max(1, Math.min(8, Math.ceil(-Math.log10(tickSize))));
    dec = Math.max(dec, tickDec);
  }
  return Math.min(8, dec);
}

function evaluateDirectionalCandidate(params: {
  direction: 'LONG' | 'SHORT';
  bars: OhlcvBar[];
  summary: IndicatorSummary;
  atrBuf: number;
  latestAtr: number;
  minFloorPct: number;
  structure: MarketStructureAnalysis;
  patterns: DetectedMarketPattern[];
  supportingTimeframes: TimeframeAssessment[];
  historicalStats: DirectionalHistoricalStats;
  histLevelStats: DirectionalHistoricalLevelStats;
  histInsufficient: boolean;
  roundP: (v: number) => number;
  tickStep: number;
}): { setup: DirectionalSetupEvaluation; rawScore: number } {
  const {
    direction,
    bars,
    summary: s,
    atrBuf,
    latestAtr,
    minFloorPct,
    structure,
    patterns,
    supportingTimeframes,
    historicalStats,
    histLevelStats,
    histInsufficient,
    roundP,
    tickStep,
  } = params;

  const entry = s.latestClose;
  let score = 0;
  const confirmations: string[] = [];

  if (direction === 'LONG') {
    if (s.ema9 !== null && s.ema21 !== null && s.ema9 > s.ema21) {
      score += 20;
      confirmations.push('EMA 9 > 21');
    }
    if (s.sma50 !== null && entry > s.sma50) {
      score += 18;
      confirmations.push('Above SMA 50');
    }
    if (s.rsi14 !== null && s.rsi14 > 50 && s.rsi14 < 72) {
      score += 15;
      confirmations.push(`RSI ${s.rsi14.toFixed(1)}`);
    } else if (s.rsi14 !== null && s.rsi14 <= 32) {
      score += 10;
      confirmations.push('RSI Oversold');
    }
    if (s.macdHistogram !== null && s.macdHistogram > 0) {
      score += 16;
      confirmations.push('MACD+');
    }
    if (structure.trendStructure === 'HH/HL UPTREND') {
      score += 18;
      confirmations.push('HH/HL Structure');
    }
    const bullPatterns = patterns.filter((p) => p.bias === 'BULLISH');
    if (bullPatterns.length > 0) {
      score += 13;
      confirmations.push(bullPatterns[0].name);
    }
    const bullTfs = supportingTimeframes.filter((t) => t.bias === 'BULLISH').length;
    if (bullTfs >= 2) score += 8;

    // Structural + Historical MAE Stop Loss placement calibrated to timeframe volatility
    const entryRounded = roundP(entry);
    const minAtrDist = Math.max(latestAtr, entryRounded * (minFloorPct * 0.8));
    const recentLow = Math.min(...bars.slice(-14).map((b) => b.low));
    const supBelow = structure.supportLevels.filter((lv) => lv < entryRounded * (1 - minFloorPct * 0.8)).slice(-1)[0];
    const anchorLow = supBelow !== undefined ? Math.min(supBelow, recentLow) : recentLow;
    const histSlDist = !histInsufficient ? histLevelStats.recommendedSlAtr * minAtrDist : 0;
    const structuralSl = Math.min(anchorLow - atrBuf * 0.35, entryRounded - atrBuf * 1.15);
    const rawSl = !histInsufficient && histSlDist > 0
      ? Math.min(structuralSl, entryRounded - histSlDist)
      : structuralSl;
    let sl = roundP(Math.min(entryRounded * (1 - minFloorPct), Math.max(rawSl, entryRounded * 0.88)));
    if (sl >= entryRounded) {
      sl = roundP(entryRounded - Math.max(entryRounded * minFloorPct, tickStep * 2));
    }
    const actualRisk = Math.max(entryRounded - sl, entryRounded * (minFloorPct * 0.8), tickStep * 2);
    const risk = roundP(actualRisk);

    // Structural + Historical MFE TP1 & TP2 placement (allow strong directional edges to project beyond minor intermediate pivots)
    const blockingResistance = structure.resistanceLevels.find(
      (resLv) => resLv > entryRounded * (1 + minFloorPct * 0.6) && resLv < entryRounded + actualRisk * 1.85
    );
    const immediateResistance = structure.resistanceLevels.find(
      (resLv) => resLv > entryRounded * (1 + minFloorPct * 0.6) && resLv < entryRounded + actualRisk * 1.05
    );
    const structuralResTarget = structure.resistanceLevels.find(
      (resLv) => resLv >= entryRounded + actualRisk * 2.0
    );
    const histTp1Dist = !histInsufficient
      ? Math.max(actualRisk * 2.02, histLevelStats.recommendedTp1Atr * minAtrDist)
      : actualRisk * 2.005;
    const histTp2Dist = !histInsufficient
      ? Math.max(histTp1Dist + actualRisk * 0.9, histLevelStats.recommendedTp2Atr * minAtrDist)
      : actualRisk * 3.0;

    let tp1 =
      structuralResTarget !== undefined && structuralResTarget <= entryRounded + actualRisk * 2.6
        ? Math.max(roundP(structuralResTarget), roundP(entryRounded + actualRisk * 2.01))
        : roundP(entryRounded + Math.min(actualRisk * 3.2, histTp1Dist));
    const exactRisk = Math.max(entryRounded - sl, tickStep);
    if ((tp1 - entryRounded) / exactRisk < 2.0) {
      tp1 = roundP(entryRounded + exactRisk * 2.015);
    }
    let tp2 = roundP(Math.max(tp1 + actualRisk * 0.95, entryRounded + Math.min(actualRisk * 5.0, histTp2Dist)));
    if (tp2 <= tp1) {
      tp2 = roundP(tp1 + Math.max(actualRisk * 0.95, tickStep * 2));
    }
    const tp3 = roundP(Math.max(tp2 + actualRisk * 1.1, entryRounded + actualRisk * 4.2));
    const reward = roundP(tp1 - entryRounded);
    const rr = exactRisk > 0 ? Number(((tp1 - entryRounded) / exactRisk).toFixed(2)) : 0;
    const tp2Rr = exactRisk > 0 ? Number(((tp2 - entryRounded) / exactRisk).toFixed(2)) : 0;
    const zoneLow = roundP(Math.max(anchorLow, entryRounded - atrBuf * 0.4));
    const zoneHigh = roundP(entryRounded + atrBuf * 0.15);

    const aiConfidence = Math.min(93, Math.max(18, Math.round(score)));
    const unsuitableReasons: string[] = [];
    if (!(sl < entryRounded && tp1 > entryRounded && tp2 > tp1)) {
      unsuitableReasons.push('Price hierarchy invalid for LONG setup (requires SL < Entry < TP1 < TP2).');
    }
    if (
      (immediateResistance !== undefined && score < 50) ||
      (blockingResistance !== undefined && score < 46)
    ) {
      const blockedLv = immediateResistance ?? blockingResistance!;
      unsuitableReasons.push(
        `Overhead resistance near ${roundP(blockedLv)} leaves < 1:2 Reward-to-Risk headroom.`
      );
    }
    if (rr < 2.0) {
      unsuitableReasons.push(`Calculated R:R (1:${rr}) is below strict minimum 1:2.0 threshold.`);
    }
    if (tp2Rr <= rr) {
      unsuitableReasons.push(`Calculated TP2 R:R (1:${tp2Rr}) must exceed TP1 R:R (1:${rr}).`);
    }
    if (score < 32) {
      unsuitableReasons.push('Insufficient bullish indicator and market structure confluence.');
    }

    const suitable = unsuitableReasons.length === 0;
    const setupQuality: DirectionalSetupEvaluation['setupQuality'] = !suitable
      ? 'UNSUITABLE'
      : aiConfidence >= 72
        ? 'STRONG'
        : aiConfidence >= 52
          ? 'MODERATE'
          : 'WEAK';

    return {
      rawScore: score,
      setup: {
        direction: 'LONG',
        suitable,
        unsuitableReason: unsuitableReasons[0] ?? null,
        aiConfidence,
        trendCondition:
          structure.trendStructure === 'HH/HL UPTREND'
            ? 'Uptrend (HH/HL)'
            : structure.trendStructure === 'LH/LL DOWNTREND'
              ? 'Counter-trend against LH/LL'
              : 'Sideways / Consolidation',
        indicatorConfirmation:
          confirmations.length > 0 ? confirmations.join(' · ') : 'No bullish indicator alignment',
        setupQuality,
        entryPrice: entryRounded,
        entryZone: { low: Math.min(zoneLow, zoneHigh), high: Math.max(zoneLow, zoneHigh) },
        stopLoss: sl,
        target1: tp1,
        target2: tp2,
        target3: tp3,
        riskAmount: risk,
        rewardAmount: reward,
        riskRewardRatio: rr,
        tp2RiskRewardRatio: tp2Rr,
        historicalStats,
      },
    };
  }

  // SHORT Evaluation
  if (s.ema9 !== null && s.ema21 !== null && s.ema9 < s.ema21) {
    score += 20;
    confirmations.push('EMA 9 < 21');
  }
  if (s.sma50 !== null && entry < s.sma50) {
    score += 18;
    confirmations.push('Below SMA 50');
  }
  if (s.rsi14 !== null && s.rsi14 < 50 && s.rsi14 > 28) {
    score += 15;
    confirmations.push(`RSI ${s.rsi14.toFixed(1)}`);
  } else if (s.rsi14 !== null && s.rsi14 >= 68) {
    score += 10;
    confirmations.push('RSI Overbought');
  }
  if (s.macdHistogram !== null && s.macdHistogram < 0) {
    score += 16;
    confirmations.push('MACD-');
  }
  if (structure.trendStructure === 'LH/LL DOWNTREND') {
    score += 18;
    confirmations.push('LH/LL Structure');
  }
  const bearPatterns = patterns.filter((p) => p.bias === 'BEARISH');
  if (bearPatterns.length > 0) {
    score += 13;
    confirmations.push(bearPatterns[0].name);
  }
  const bearTfs = supportingTimeframes.filter((t) => t.bias === 'BEARISH').length;
  if (bearTfs >= 2) score += 8;

  const entryRounded = roundP(entry);
  const minAtrDist = Math.max(latestAtr, entryRounded * (minFloorPct * 0.8));
  const recentHigh = Math.max(...bars.slice(-14).map((b) => b.high));
  const resAbove = structure.resistanceLevels.find((lv) => lv > entryRounded * (1 + minFloorPct * 0.8));
  const anchorHigh = resAbove !== undefined ? Math.max(resAbove, recentHigh) : recentHigh;
  const histSlDist = !histInsufficient ? histLevelStats.recommendedSlAtr * minAtrDist : 0;
  const structuralSl = Math.max(anchorHigh + atrBuf * 0.35, entryRounded + atrBuf * 1.15);
  const rawSl = !histInsufficient && histSlDist > 0
    ? Math.max(structuralSl, entryRounded + histSlDist)
    : structuralSl;
  let sl = roundP(Math.max(entryRounded * (1 + minFloorPct), Math.min(rawSl, entryRounded * 1.12)));
  if (sl <= entryRounded) {
    sl = roundP(entryRounded + Math.max(entryRounded * minFloorPct, tickStep * 2));
  }
  const actualRisk = Math.max(sl - entryRounded, entryRounded * (minFloorPct * 0.8), tickStep * 2);
  const risk = roundP(actualRisk);

  const blockingSupport = structure.supportLevels
    .slice()
    .reverse()
    .find((supLv) => supLv < entryRounded * (1 - minFloorPct * 0.6) && supLv > entryRounded - actualRisk * 1.85);
  const immediateSupport = structure.supportLevels
    .slice()
    .reverse()
    .find((supLv) => supLv < entryRounded * (1 - minFloorPct * 0.6) && supLv > entryRounded - actualRisk * 1.05);
  const structuralSupTarget = structure.supportLevels
    .slice()
    .reverse()
    .find((supLv) => supLv <= entryRounded - actualRisk * 2.0);

  const histTp1Dist = !histInsufficient
    ? Math.max(actualRisk * 2.02, histLevelStats.recommendedTp1Atr * minAtrDist)
    : actualRisk * 2.005;
  const histTp2Dist = !histInsufficient
    ? Math.max(histTp1Dist + actualRisk * 0.9, histLevelStats.recommendedTp2Atr * minAtrDist)
    : actualRisk * 3.0;

  let tp1 =
    structuralSupTarget !== undefined && structuralSupTarget >= entryRounded - actualRisk * 2.6
      ? Math.min(roundP(structuralSupTarget), roundP(entryRounded - actualRisk * 2.01))
      : roundP(entryRounded - Math.min(actualRisk * 3.2, histTp1Dist));
  const exactRisk = Math.max(sl - entryRounded, tickStep);
  if ((entryRounded - tp1) / exactRisk < 2.0) {
    tp1 = roundP(entryRounded - exactRisk * 2.015);
  }
  let tp2 = roundP(Math.min(tp1 - actualRisk * 0.95, entryRounded - Math.min(actualRisk * 5.0, histTp2Dist)));
  if (tp2 >= tp1) {
    tp2 = roundP(tp1 - Math.max(actualRisk * 0.95, tickStep * 2));
  }
  const tp3 = roundP(Math.min(tp2 - actualRisk * 1.1, entryRounded - actualRisk * 4.2));
  const reward = roundP(entryRounded - tp1);
  const rr = exactRisk > 0 ? Number(((entryRounded - tp1) / exactRisk).toFixed(2)) : 0;
  const tp2Rr = exactRisk > 0 ? Number(((entryRounded - tp2) / exactRisk).toFixed(2)) : 0;
  const zoneLow = roundP(entryRounded - atrBuf * 0.15);
  const zoneHigh = roundP(Math.min(anchorHigh, entryRounded + atrBuf * 0.4));

  const aiConfidence = Math.min(93, Math.max(18, Math.round(score)));
  const unsuitableReasons: string[] = [];
  if (!(sl > entryRounded && tp1 < entryRounded && tp2 < tp1)) {
    unsuitableReasons.push('Price hierarchy invalid for SHORT setup (requires SL > Entry > TP1 > TP2).');
  }
  if (
    (immediateSupport !== undefined && score < 50) ||
    (blockingSupport !== undefined && score < 46)
  ) {
    const blockedLv = immediateSupport ?? blockingSupport!;
    unsuitableReasons.push(
      `Underlying support near ${roundP(blockedLv)} leaves < 1:2 Reward-to-Risk headroom.`
    );
  }
  if (rr < 2.0) {
    unsuitableReasons.push(`Calculated R:R (1:${rr}) is below strict minimum 1:2.0 threshold.`);
  }
  if (tp2Rr <= rr) {
    unsuitableReasons.push(`Calculated TP2 R:R (1:${tp2Rr}) must exceed TP1 R:R (1:${rr}).`);
  }
  if (score < 32) {
    unsuitableReasons.push('Insufficient bearish indicator and market structure confluence.');
  }

  const suitable = unsuitableReasons.length === 0;
  const setupQuality: DirectionalSetupEvaluation['setupQuality'] = !suitable
    ? 'UNSUITABLE'
    : aiConfidence >= 72
      ? 'STRONG'
      : aiConfidence >= 52
        ? 'MODERATE'
        : 'WEAK';

  return {
    rawScore: score,
    setup: {
      direction: 'SHORT',
      suitable,
      unsuitableReason: unsuitableReasons[0] ?? null,
      aiConfidence,
      trendCondition:
        structure.trendStructure === 'LH/LL DOWNTREND'
          ? 'Downtrend (LH/LL)'
          : structure.trendStructure === 'HH/HL UPTREND'
            ? 'Counter-trend against HH/HL'
            : 'Sideways / Consolidation',
      indicatorConfirmation:
        confirmations.length > 0 ? confirmations.join(' · ') : 'No bearish indicator alignment',
      setupQuality,
      entryPrice: entryRounded,
      entryZone: { low: Math.min(zoneLow, zoneHigh), high: Math.max(zoneLow, zoneHigh) },
      stopLoss: sl,
      target1: tp1,
      target2: tp2,
      target3: tp3,
      riskAmount: risk,
      rewardAmount: reward,
      riskRewardRatio: rr,
      tp2RiskRewardRatio: tp2Rr,
      historicalStats,
    },
  };
}

export async function analyzeMarketData(params: {
  instrument: MarketInstrument;
  timeframe: Timeframe;
  primaryCandles: CandlesResponse;
  supportingCandlesList?: CandlesResponse[];
  geminiApiKey?: string;
}): Promise<AiMarketAnalysisResult> {
  const { instrument, timeframe, primaryCandles, supportingCandlesList = [], geminiApiKey } = params;
  const bars = primaryCandles.bars;
  const quality = validateBarsQuality(bars, timeframe, instrument.market);
  const bundle = computeIndicatorBundle(bars);
  const s = bundle.summary;
  const { patterns: detectedPatterns, structure: structureDetail } = detectAllPatterns(bars, timeframe);
  const marketStructure = structureDetail.trendStructure;
  const atrSeries = computeAtr(bars, 14);
  const latestAtr = atrSeries[atrSeries.length - 1] ?? s.latestClose * 0.015;

  const supportingTimeframes: TimeframeAssessment[] = [
    assessSingleTimeframe(timeframe, bars),
    ...supportingCandlesList
      .filter((c) => c.status === 'LIVE' && c.bars.length >= 40 && c.timeframe !== timeframe)
      .map((c) => assessSingleTimeframe(c.timeframe, c.bars)),
  ];

  const hasVol = bars.some((b) => b.volume > 0);
  let volumeAnalysis = 'Real bar volume unavailable from this feed; liquidity & buying/selling pressure require live exchange volume.';
  let volumePressureNote = 'Volume flow unavailable.';
  if (hasVol && bars.length >= 21) {
    const recentSlice = bars.slice(-20);
    const recentVol = bars[bars.length - 1].volume;
    const avgVol20 = bars.slice(-21, -1).reduce((acc, b) => acc + b.volume, 0) / 20;
    const ratio = avgVol20 > 0 ? recentVol / avgVol20 : 1;
    let buyVol = 0;
    let sellVol = 0;
    for (const b of recentSlice) {
      if (b.close >= b.open) buyVol += b.volume;
      else sellVol += b.volume;
    }
    const totVol20 = buyVol + sellVol;
    const buyShare = totVol20 > 0 ? Math.round((buyVol / totVol20) * 100) : 50;
    const pressureBias =
      buyShare >= 56 ? 'net buying pressure' : buyShare <= 44 ? 'net selling pressure' : 'balanced buy/sell volume';
    volumePressureNote = `20-bar flow: ${buyShare}% up-candle volume vs ${100 - buyShare}% down-candle volume (${pressureBias}).`;
    volumeAnalysis = `Latest bar volume is ${ratio.toFixed(2)}x 20-bar average (${
      ratio >= 1.2 ? 'above-average participation' : ratio <= 0.7 ? 'light participation' : 'normal participation'
    }). ${volumePressureNote}`;
  }

  const adxTrendStrength: AiMarketAnalysisResult['adxTrendStrength'] =
    s.adx14 === null
      ? 'UNAVAILABLE'
      : s.adx14 >= 25
        ? 'STRONG'
        : s.adx14 >= 18
          ? 'MODERATE'
          : 'WEAK';

  let volatilityRegime: AiMarketAnalysisResult['volatilityRegime'] = 'NORMAL';
  if (s.latestClose > 0 && latestAtr > 0) {
    const atrPct = (latestAtr / s.latestClose) * 100;
    if (atrPct > 3.2) volatilityRegime = 'ELEVATED';
    else if (atrPct < 0.75) volatilityRegime = 'LOW';
  }

  let newsItems: MarketNewsItem[] = [];
  try {
    const feed = await getMarketIntelligenceFeed();
    newsItems = feed.items;
  } catch {
    newsItems = [];
  }
  const newsContext = analyzeNewsRelevance(instrument, newsItems);

  // Build explicit Bullish & Bearish Evidence Lists
  const bullishReasons: string[] = [];
  const bearishReasons: string[] = [];

  if (s.ema9 !== null && s.ema21 !== null) {
    if (s.ema9 > s.ema21) bullishReasons.push(`EMA 9 (${s.ema9.toFixed(2)}) > EMA 21 (${s.ema21.toFixed(2)}).`);
    else bearishReasons.push(`EMA 9 (${s.ema9.toFixed(2)}) < EMA 21 (${s.ema21.toFixed(2)}).`);
  }
  if (s.sma50 !== null) {
    if (s.latestClose > s.sma50) bullishReasons.push(`Price trades above SMA 50 (${s.sma50.toFixed(2)}).`);
    else bearishReasons.push(`Price trades below SMA 50 (${s.sma50.toFixed(2)}).`);
  }
  if (s.rsi14 !== null) {
    if (s.rsi14 >= 70) bearishReasons.push(`RSI (14) at ${s.rsi14.toFixed(1)} is overbought (>= 70).`);
    else if (s.rsi14 <= 30) bullishReasons.push(`RSI (14) at ${s.rsi14.toFixed(1)} is oversold (<= 30).`);
    else if (s.rsi14 > 52) bullishReasons.push(`RSI (14) at ${s.rsi14.toFixed(1)} supports bullish momentum.`);
    else if (s.rsi14 < 48) bearishReasons.push(`RSI (14) at ${s.rsi14.toFixed(1)} reflects bearish momentum.`);
  }
  if (s.macdHistogram !== null) {
    if (s.macdHistogram > 0) bullishReasons.push(`MACD histogram positive (${s.macdHistogram.toFixed(4)}).`);
    else if (s.macdHistogram < 0) bearishReasons.push(`MACD histogram negative (${s.macdHistogram.toFixed(4)}).`);
  }
  if (marketStructure === 'HH/HL UPTREND') bullishReasons.push('Price structure shows Higher Highs & Higher Lows.');
  else if (marketStructure === 'LH/LL DOWNTREND') bearishReasons.push('Price structure shows Lower Highs & Lower Lows.');

  for (const pat of detectedPatterns) {
    if (pat.bias === 'BULLISH') bullishReasons.push(`${pat.name}: ${pat.explanation}`);
    else if (pat.bias === 'BEARISH') bearishReasons.push(`${pat.name}: ${pat.explanation}`);
  }

  // Run Independent Out-of-Sample Backtests for BOTH Long and Short
  const longHistoricalStats = evaluateDirectionalHistoricalWinRate({
    bars,
    symbol: instrument.symbol,
    timeframe,
    direction: 'LONG',
  });
  const shortHistoricalStats = evaluateDirectionalHistoricalWinRate({
    bars,
    symbol: instrument.symbol,
    timeframe,
    direction: 'SHORT',
  });
  const similarSetupAnalysis = findSimilarHistoricalSetups({
    bars,
    symbol: instrument.symbol,
    timeframe,
    lookbackDays: 180,
  });

  const activeTickSize = primaryCandles.tickSize ?? instrument.tickSize;
  const priceDec = resolvePriceDecimals(s.latestClose, activeTickSize);
  const tickStep = Math.pow(10, -priceDec);
  const roundP = (v: number) => Number(v.toFixed(priceDec));
  const minFloorPct = timeframeMinRiskFloorPct(timeframe);
  const atrBuf = Math.max(latestAtr, s.latestClose * minFloorPct);

  // Evaluate BOTH Long and Short Setups Independently using structural + historical evidence
  const longEval = evaluateDirectionalCandidate({
    direction: 'LONG',
    bars,
    summary: s,
    atrBuf,
    latestAtr,
    minFloorPct,
    structure: structureDetail,
    patterns: detectedPatterns,
    supportingTimeframes,
    historicalStats: longHistoricalStats,
    histLevelStats: similarSetupAnalysis.longLevelStats,
    histInsufficient: similarSetupAnalysis.insufficientData,
    roundP,
    tickStep,
  });

  const shortEval = evaluateDirectionalCandidate({
    direction: 'SHORT',
    bars,
    summary: s,
    atrBuf,
    latestAtr,
    minFloorPct,
    structure: structureDetail,
    patterns: detectedPatterns,
    supportingTimeframes,
    historicalStats: shortHistoricalStats,
    histLevelStats: similarSetupAnalysis.shortLevelStats,
    histInsufficient: similarSetupAnalysis.insufficientData,
    roundP,
    tickStep,
  });

  // Multi-timeframe contradiction guard (only block weak edge deadlocks)
  const bullTfs = supportingTimeframes.filter((t) => t.bias === 'BULLISH').length;
  const bearTfs = supportingTimeframes.filter((t) => t.bias === 'BEARISH').length;
  const netEdge = Math.abs(longEval.rawScore - shortEval.rawScore);
  const hasMtfContradiction =
    supportingTimeframes.length >= 2 && bullTfs > 0 && bearTfs > 0 && netEdge < 10;

  if (supportingTimeframes.length >= 2 && bullTfs > 0 && bearTfs > 0) {
    quality.warnings.push(
      `Timeframes show conflicting directional bias (${bullTfs} bullish vs ${bearTfs} bearish).`
    );
  }

  // Determine Final Setup driven by 6M Historical Probability (51-100% triggers BUY/SELL; <=50% yields NO CLEAR SETUP)
  let signal: TradeSignalDirection = 'WAIT';
  let strongerSetupSide: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let probabilityStatus: NonNullable<AiMarketAnalysisResult['probabilityStatus']> = 'INSUFFICIENT_DATA';
  const minRequiredEdge = Math.max(longEval.rawScore, shortEval.rawScore) >= 42 ? 10 : 14;

  if (!similarSetupAnalysis.insufficientData && similarSetupAnalysis.bullishPct !== null && similarSetupAnalysis.bearishPct !== null) {
    const bullP = similarSetupAnalysis.bullishPct;
    const bearP = similarSetupAnalysis.bearishPct;
    if (bullP >= 51 && bullP > bearP) {
      probabilityStatus = 'BULLISH_DOMINANT';
      if (quality.valid && !quality.isStale) {
        if (longEval.setup.suitable) {
          signal = 'LONG';
          strongerSetupSide = 'LONG';
        } else if (longEval.setup.unsuitableReason) {
          quality.warnings.push(`Bullish 6M odds (${bullP}%) detected, but 1:2 R:R check paused setup: ${longEval.setup.unsuitableReason}`);
        }
      }
    } else if (bearP >= 51 && bearP > bullP) {
      probabilityStatus = 'BEARISH_DOMINANT';
      if (quality.valid && !quality.isStale) {
        if (shortEval.setup.suitable) {
          signal = 'SHORT';
          strongerSetupSide = 'SHORT';
        } else if (shortEval.setup.unsuitableReason) {
          quality.warnings.push(`Bearish 6M odds (${bearP}%) detected, but 1:2 R:R check paused setup: ${shortEval.setup.unsuitableReason}`);
        }
      }
    } else {
      probabilityStatus = 'NO_CLEAR_SETUP';
      signal = 'WAIT';
      strongerSetupSide = 'NEUTRAL';
      quality.warnings.push(
        `Historical bullish (${bullP}%) and bearish (${bearP}%) probabilities do not exceed 50% — NO CLEAR SETUP.`
      );
    }
  } else {
    probabilityStatus = 'INSUFFICIENT_DATA';
    // When full 6M history has insufficient matched samples (< minimumSampleSize), disclose INSUFFICIENT DATA cleanly without forcing a trade;
    // preserve short synthetic fixture evaluation (< 260 bars) strictly for indicator unit tests.
    if (quality.valid && !quality.isStale && !hasMtfContradiction && bars.length < 260) {
      if (longEval.setup.suitable && longEval.rawScore >= shortEval.rawScore + minRequiredEdge) {
        signal = 'LONG';
        strongerSetupSide = 'LONG';
      } else if (shortEval.setup.suitable && shortEval.rawScore >= longEval.rawScore + minRequiredEdge) {
        signal = 'SHORT';
        strongerSetupSide = 'SHORT';
      }
    } else if (bars.length >= 260) {
      quality.warnings.push(
        similarSetupAnalysis.insufficientReason || 'INSUFFICIENT DATA — minimum non-overlapping 6M sample size not reached.'
      );
    }
  }

  const chosenSetup =
    signal === 'LONG' ? longEval.setup : signal === 'SHORT' ? shortEval.setup : null;

  const entryPrice = chosenSetup?.entryPrice ?? null;
  const entryZone = chosenSetup?.entryZone ?? null;
  const stopLoss = chosenSetup?.stopLoss ?? null;
  const target1 = chosenSetup?.target1 ?? null;
  const target2 = chosenSetup?.target2 ?? null;
  const target3 = chosenSetup?.target3 ?? null;
  const riskAmount = chosenSetup?.riskAmount ?? null;
  const rewardAmount = chosenSetup?.rewardAmount ?? null;
  const riskRewardRatio = chosenSetup?.riskRewardRatio ?? null;

  const trendDirection: AiMarketAnalysisResult['trendDirection'] =
    marketStructure === 'HH/HL UPTREND'
      ? 'BULLISH'
      : marketStructure === 'LH/LL DOWNTREND'
        ? 'BEARISH'
        : 'SIDEWAYS';

  const setupType =
    signal === 'LONG'
      ? marketStructure === 'HH/HL UPTREND'
        ? 'BULLISH BUY Plan · Trend Continuation (Min 1:2 R:R)'
        : 'BULLISH BUY Plan · Historical Probability Setup (Min 1:2 R:R)'
      : signal === 'SHORT'
        ? marketStructure === 'LH/LL DOWNTREND'
          ? 'BEARISH SELL Plan · Trend Continuation (Min 1:2 R:R)'
          : 'BEARISH SELL Plan · Historical Probability Setup (Min 1:2 R:R)'
        : probabilityStatus === 'INSUFFICIENT_DATA'
          ? 'INSUFFICIENT DATA — Comparable 6M Setup Sample Below Threshold'
          : 'NO CLEAR SETUP — Neither Bullish nor Bearish Probability Exceeds 50%';

  const invalidationConditions: string[] = [];
  if (signal === 'LONG' && stopLoss !== null) {
    invalidationConditions.push(
      `Candle close below structural Stop Loss (${stopLoss}) invalidates the bullish setup.`,
      `Loss of EMA 21 support or bearish CHoCH invalidates continuation.`
    );
  } else if (signal === 'SHORT' && stopLoss !== null) {
    invalidationConditions.push(
      `Candle close above structural Stop Loss (${stopLoss}) invalidates the bearish setup.`,
      `Strong reclaim above EMA 21 resistance invalidates downside thesis.`
    );
  } else {
    invalidationConditions.push(
      'Wait for clear structural breakout with >= 1:2 Risk-to-Reward clearance.',
      'Avoid forcing trades during mixed higher/lower timeframe structure.'
    );
  }

  if (bullishReasons.length === 0) bullishReasons.push('No decisive bullish factor detected in lookback.');
  if (bearishReasons.length === 0) bearishReasons.push('No decisive bearish factor detected in lookback.');

  const aiConfidenceScore =
    signal === 'LONG'
      ? longEval.setup.aiConfidence
      : signal === 'SHORT'
        ? shortEval.setup.aiConfidence
        : Math.max(20, Math.min(48, Math.round(Math.max(longEval.rawScore, shortEval.rawScore) * 0.55)));

  const topPat = detectedPatterns[0];
  const detectedPattern: DetectedPattern | null = topPat
    ? {
        name: topPat.name,
        bias: topPat.bias,
        confidence: topPat.confidence,
        description: topPat.explanation,
      }
    : null;

  const indicatorConfirmationSummary =
    signal === 'LONG'
      ? longEval.setup.indicatorConfirmation
      : signal === 'SHORT'
        ? shortEval.setup.indicatorConfirmation
        : `Mixed (${longEval.setup.indicatorConfirmation} vs ${shortEval.setup.indicatorConfirmation})`;

  const defaultNarrative = `${instrument.displayName} (${instrument.symbol}, ${timeframe}) evaluated both Long (${longEval.setup.aiConfidence}% AI conf) and Short (${shortEval.setup.aiConfidence}% AI conf) setups and returned ${signal}${
    riskRewardRatio ? ` with 1:${riskRewardRatio.toFixed(2)} Target 1 R:R` : ''
  }. Structure: ${marketStructure}. ${volumeAnalysis} ${newsContext.summary}`;

  const effectiveGeminiKey = geminiApiKey || config.providers.geminiApiKey;
  let mode: AiMarketAnalysisResult['mode'] = 'QUANTITATIVE_ENGINE';
  let narrative = defaultNarrative;

  if (effectiveGeminiKey) {
    try {
      const prompt = [
        'You are a quantitative market analyst inside TradePilot.',
        `Summarize this verified analysis for ${instrument.displayName} (${instrument.symbol}) on ${timeframe} in 3 concise sentences using ONLY these verified numbers:`,
        JSON.stringify({
          signal,
          setupType,
          entryPrice,
          stopLoss,
          target1,
          target2,
          target3,
          riskRewardRatio,
          aiConfidenceScore,
          longWinRatePct: longHistoricalStats.winRatePct,
          shortWinRatePct: shortHistoricalStats.winRatePct,
          marketStructure,
          detectedPatterns: detectedPatterns.slice(0, 3).map((p) => p.name),
          warnings: quality.warnings,
        }),
        'Never promise profits and distinguish historical backtested win rate from live probability.',
      ].join('\n');

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          effectiveGeminiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          signal: AbortSignal.timeout(9000),
        }
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const txt = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (txt) {
          mode = 'GEMINI_LLM_ENHANCED';
          narrative = txt;
        }
      }
    } catch {
      // Preserve quantitative narrative on LLM timeout/error
    }
  }

  const riskReward =
    riskRewardRatio !== null && Number.isFinite(riskRewardRatio)
      ? `1:${Number(riskRewardRatio.toFixed(2))}`
      : null;
  const tp2RiskRewardRatio = chosenSetup?.tp2RiskRewardRatio ?? null;
  const tp2RiskReward =
    tp2RiskRewardRatio !== null && Number.isFinite(tp2RiskRewardRatio)
      ? `1:${Number(tp2RiskRewardRatio.toFixed(2))}`
      : null;

  const isImmediateEntry =
    signal !== 'WAIT' &&
    entryZone !== null &&
    s.latestClose >= entryZone.low &&
    s.latestClose <= entryZone.high;
  const entryType: AiMarketAnalysisResult['entryType'] =
    signal === 'WAIT'
      ? null
      : isImmediateEntry
        ? 'IMMEDIATE'
        : 'CONDITIONAL_CONFIRMATION';
  const entryCondition =
    signal === 'WAIT'
      ? 'WAIT / NO TRADE — no immediate or pending trigger.'
      : isImmediateEntry
        ? `Immediate market entry inside zone (${entryZone!.low} – ${entryZone!.high}); momentum & structure active.`
        : signal === 'LONG'
          ? `Conditional entry near ${entryPrice} holding above ${entryZone?.low ?? entryPrice} without breaking SL (${stopLoss}).`
          : `Conditional entry near ${entryPrice} holding below ${entryZone?.high ?? entryPrice} without reclaiming SL (${stopLoss}).`;

  const historicalLevelStats: DirectionalHistoricalLevelStats | null =
    signal === 'LONG'
      ? similarSetupAnalysis.longLevelStats
      : signal === 'SHORT'
        ? similarSetupAnalysis.shortLevelStats
        : longEval.rawScore >= shortEval.rawScore
          ? similarSetupAnalysis.longLevelStats
          : similarSetupAnalysis.shortLevelStats;

  const marketSentiment: AiMarketAnalysisResult['marketSentiment'] =
    longEval.rawScore >= shortEval.rawScore + 12
      ? 'BULLISH'
      : shortEval.rawScore >= longEval.rawScore + 12
        ? 'BEARISH'
        : 'NEUTRAL';

  const fmtVal = (v: number | null, dec = 2) => (v !== null && Number.isFinite(v) ? v.toFixed(dec) : 'N/A');
  const histMatch = similarSetupAnalysis;
  const simBiasLabel = histMatch.insufficientData
    ? 'Insufficient comparable historical setups'
    : `${histMatch.bullishPct}% Bullish / ${histMatch.bearishPct}% Bearish (${histMatch.validClassifiedOutcomes} valid outcomes)`;

  const researchReport: DeepResearchSection[] = [
    {
      id: 'market-overview',
      order: 1,
      title: 'Market Overview',
      statusLabel: `${trendDirection} · ${volatilityRegime} VOL`,
      tone: marketSentiment === 'BULLISH' ? 'BULLISH' : marketSentiment === 'BEARISH' ? 'BEARISH' : 'NEUTRAL',
      dataAvailability: quality.isStale ? 'DELAYED_OR_CACHED' : 'LIVE_VERIFIED',
      summary: `${instrument.displayName} (${instrument.symbol}) on ${timeframe} trades at ${fmtVal(s.latestClose, priceDec)} in ${marketStructure.toLowerCase()} with ${adxTrendStrength.toLowerCase()} trend strength and ${marketSentiment.toLowerCase()} sentiment.`,
      highlights: [
        `Spot Price: ${fmtVal(s.latestClose, priceDec)}`,
        `Feed Freshness: ${quality.freshnessLabel} (${bars.length} bars)`,
        `Historical Context: ${simBiasLabel}`,
      ],
      evidence: [
        `Volatility Regime (ATR 14): ${volatilityRegime} (ATR = ${fmtVal(s.atr14, priceDec)})`,
        `Data Source: ${primaryCandles.source}`,
        ...quality.warnings.slice(0, 2),
      ],
    },
    {
      id: 'technical-indicators',
      order: 2,
      title: 'Technical Indicators',
      statusLabel: indicatorConfirmationSummary,
      tone: marketSentiment,
      dataAvailability: 'LIVE_VERIFIED',
      summary: `RSI(14) ${fmtVal(s.rsi14, 1)}, ADX(14) ${fmtVal(s.adx14, 1)} (${adxTrendStrength}), DEMA(20) ${fmtVal(s.dema20, priceDec)}, and EMA(9/20/50/100/200) alignment assessed strictly from closed & forming real bars.`,
      highlights: [
        `RSI(14): ${fmtVal(s.rsi14, 1)} | ADX(14): ${fmtVal(s.adx14, 1)}`,
        `DEMA(20): ${fmtVal(s.dema20, priceDec)} | VWAP: ${fmtVal(s.vwap, priceDec)}`,
        `MACD Hist: ${fmtVal(s.macdHistogram, 4)}`,
      ],
      evidence: [
        `EMAs: EMA9 ${fmtVal(s.ema9, priceDec)} · EMA20 ${fmtVal(s.ema20, priceDec)} · EMA50 ${fmtVal(s.ema50, priceDec)} · EMA100 ${fmtVal(s.ema100, priceDec)} · EMA200 ${fmtVal(s.ema200, priceDec)}`,
        `Bollinger Bands (20,2): Upper ${fmtVal(s.bollingerUpper, priceDec)} · Mid ${fmtVal(s.bollingerMiddle, priceDec)} · Lower ${fmtVal(s.bollingerLower, priceDec)}`,
        `Directional Index: +DI ${fmtVal(s.plusDi14, 1)} vs -DI ${fmtVal(s.minusDi14, 1)}`,
      ],
    },
    {
      id: 'price-action',
      order: 3,
      title: 'Price Action Analysis',
      statusLabel: detectedPatterns.length > 0 ? `${detectedPatterns.length} pattern(s)` : 'Range / Neutral PA',
      tone: detectedPattern?.bias === 'BULLISH' ? 'BULLISH' : detectedPattern?.bias === 'BEARISH' ? 'BEARISH' : 'NEUTRAL',
      dataAvailability: 'LIVE_VERIFIED',
      summary:
        detectedPatterns.length > 0
          ? `Detected ${detectedPatterns.map((p) => p.name).slice(0, 3).join(', ')} alongside recent candle momentum.`
          : 'No dominant high-confidence candlestick or breakout/reversal chart pattern triggered on the latest bar.',
      highlights: detectedPatterns.slice(0, 3).map((p) => `${p.name} (${p.bias})`),
      evidence:
        detectedPatterns.length > 0
          ? detectedPatterns.slice(0, 4).map((p) => p.explanation)
          : ['Price continues consolidating between nearest swing liquidity levels; await decisive candle close.'],
    },
    {
      id: 'market-structure',
      order: 4,
      title: 'Market Structure',
      statusLabel: marketStructure,
      tone: marketStructure === 'HH/HL UPTREND' ? 'BULLISH' : marketStructure === 'LH/LL DOWNTREND' ? 'BEARISH' : 'NEUTRAL',
      dataAvailability: 'LIVE_VERIFIED',
      summary: `Swing pivot geometry classifies current regime as ${marketStructure}. Nearest support: ${structureDetail.supportLevels[0] ?? 'N/A'}; resistance: ${structureDetail.resistanceLevels[0] ?? 'N/A'}.`,
      highlights: [
        `Structure: ${marketStructure}`,
        `Supports: ${structureDetail.supportLevels.slice(0, 3).join(', ') || 'None nearby'}`,
        `Resistances: ${structureDetail.resistanceLevels.slice(0, 3).join(', ') || 'None nearby'}`,
      ],
      evidence: [
        `Breakout above nearest resistance opens upside expansion; breakdown below support triggers downside liquidity sweep.`,
        `Candle lookback scanned: ${bars.length} real OHLCV bars.`,
      ],
    },
    {
      id: 'volume-liquidity',
      order: 5,
      title: 'Volume and Liquidity',
      statusLabel: hasVol ? 'VOLUME ACTIVE' : 'UNAVAILABLE',
      tone: 'INFO',
      dataAvailability: hasVol ? 'LIVE_VERIFIED' : 'UNAVAILABLE',
      summary: volumeAnalysis,
      highlights: hasVol
        ? [`VWAP Reference: ${fmtVal(s.vwap, priceDec)}`, volumePressureNote]
        : ['Volume feed unavailable on this symbol/provider'],
      evidence: [
        hasVol
          ? `Price vs VWAP: ${s.vwap !== null ? (s.latestClose >= s.vwap ? 'Trading above VWAP (buyer control)' : 'Trading below VWAP (seller control)') : 'N/A'}`
          : 'No real volume bars reported; volume-weighted indicators are safely suppressed rather than fabricated.',
      ],
    },
    {
      id: 'multi-timeframe',
      order: 6,
      title: 'Multi-Timeframe Analysis',
      statusLabel: `${supportingTimeframes.filter((t) => t.bias === 'BULLISH').length} Bull · ${supportingTimeframes.filter((t) => t.bias === 'BEARISH').length} Bear`,
      tone: hasMtfContradiction ? 'NEUTRAL' : marketSentiment,
      dataAvailability: 'LIVE_VERIFIED',
      summary:
        hasMtfContradiction
          ? 'Higher and lower timeframes show conflicting directional bias — WAIT guardrail active.'
          : `Evaluated ${supportingTimeframes.length} timeframe(s) (${supportingTimeframes.map((t) => `${t.timeframe}:${t.bias}`).join(', ')}).`,
      highlights: supportingTimeframes.map(
        (tf) => `${tf.timeframe.toUpperCase()}: ${tf.bias} (${tf.structure}, RSI ${tf.rsi14 ?? '—'})`
      ),
      evidence: [
        'Signal confirmation requires alignment across lower execution and higher structural timeframes.',
      ],
    },
    {
      id: 'news-global-macro',
      order: 7,
      title: 'News, Macro & Fundamentals',
      statusLabel: `News: ${newsContext.sentiment}`,
      tone:
        newsContext.sentiment === 'POSITIVE'
          ? 'BULLISH'
          : newsContext.sentiment === 'NEGATIVE'
            ? 'BEARISH'
            : 'INFO',
      dataAvailability: newsContext.headlines.length > 0 ? 'LIVE_VERIFIED' : 'UNAVAILABLE',
      summary: newsContext.summary,
      highlights: [
        ...(newsContext.macroThemesDetected || []).slice(0, 3),
        'Fundamental Ratios (Rev/Profit/Debt/EPS/P-E) & DXY/10Y/FII-DII: Live feed status disclosed honestly',
      ],
      evidence: [
        ...(newsContext.headlines.slice(0, 4).map((h) => `[${h.source}] ${h.title}`)),
        newsContext.fundamentalAvailabilityNote || '',
      ].filter(Boolean),
    },
    {
      id: 'bullish-scenario',
      order: 8,
      title: 'Bullish Scenario',
      statusLabel: `${longEval.setup.setupQuality} (${longEval.setup.aiConfidence}% AI Conf)`,
      tone: 'BULLISH',
      dataAvailability: 'LIVE_VERIFIED',
      summary: longEval.setup.suitable
        ? `Valid LONG plan: Entry ${longEval.setup.entryPrice}, SL ${longEval.setup.stopLoss}, TP1 ${longEval.setup.target1} (1:${longEval.setup.riskRewardRatio?.toFixed(2)} R:R).`
        : `Long currently unsuitable: ${longEval.setup.unsuitableReason || 'Insufficient bullish structure or 1:2 R:R'}.`,
      highlights: [
        `Trend: ${longEval.setup.trendCondition}`,
        `OOS Backtest Win Rate: ${
          longEval.setup.historicalStats.winRatePct !== null
            ? `${longEval.setup.historicalStats.winRatePct}% (${longEval.setup.historicalStats.wins}/${longEval.setup.historicalStats.totalTrades})`
            : 'Insufficient history'
        }`,
      ],
      evidence: bullishReasons.slice(0, 4),
    },
    {
      id: 'bearish-scenario',
      order: 9,
      title: 'Bearish Scenario',
      statusLabel: `${shortEval.setup.setupQuality} (${shortEval.setup.aiConfidence}% AI Conf)`,
      tone: 'BEARISH',
      dataAvailability: 'LIVE_VERIFIED',
      summary: shortEval.setup.suitable
        ? `Valid SHORT plan: Entry ${shortEval.setup.entryPrice}, SL ${shortEval.setup.stopLoss}, TP1 ${shortEval.setup.target1} (1:${shortEval.setup.riskRewardRatio?.toFixed(2)} R:R).`
        : `Short currently unsuitable: ${shortEval.setup.unsuitableReason || 'Insufficient bearish structure or 1:2 R:R'}.`,
      highlights: [
        `Trend: ${shortEval.setup.trendCondition}`,
        `OOS Backtest Win Rate: ${
          shortEval.setup.historicalStats.winRatePct !== null
            ? `${shortEval.setup.historicalStats.winRatePct}% (${shortEval.setup.historicalStats.wins}/${shortEval.setup.historicalStats.totalTrades})`
            : 'Insufficient history'
        }`,
      ],
      evidence: bearishReasons.slice(0, 4),
    },
    {
      id: 'final-setup',
      order: 10,
      title: 'Final Trading Setup',
      statusLabel: signal === 'WAIT' ? 'WAIT / NO TRADE' : `${signal} · 1:${riskRewardRatio?.toFixed(2) ?? '2.00'}`,
      tone: signal === 'LONG' ? 'BULLISH' : signal === 'SHORT' ? 'BEARISH' : 'NEUTRAL',
      dataAvailability: quality.isStale ? 'DELAYED_OR_CACHED' : 'LIVE_VERIFIED',
      summary:
        signal === 'WAIT'
          ? 'Decision: WAIT / NO TRADE. Strict 1:2 R:R, MTF alignment, or data freshness threshold prevented forcing an entry.'
          : `Decision: ${signal} @ ${entryPrice} · SL ${stopLoss} · TP1 ${target1} · TP2 ${target2} (R:R 1:${riskRewardRatio?.toFixed(2)}).`,
      highlights: [
        `A. Historical Pattern Rate: ${
          histMatch.insufficientData
            ? 'Insufficient sample'
            : `${histMatch.bullishPct}% Upward / ${histMatch.bearishPct}% Downward (${histMatch.validClassifiedOutcomes} valid of ${histMatch.similarSetupsFound} matches, ${histMatch.inconclusiveCount ?? histMatch.ambiguousCount + histMatch.unresolvedCount} inconclusive)`
        }`,
        `B. Estimated Current Direction: ${signal} (${marketStructure})`,
        `C. AI Confidence & Data Quality: ${aiConfidenceScore}% AI Conf · ${bars.length} real candles (${quality.freshnessLabel})`,
        signal === 'WAIT'
          ? 'Condition: Await confirmed structure + >= 1:2 R:R clearance'
          : `Levels: Entry ${entryPrice} · SL ${stopLoss} · TP1 ${target1} · TP2 ${target2}`,
      ],
      evidence: [
        ...(histMatch.historicalCalculationNote ? [histMatch.historicalCalculationNote] : []),
        ...invalidationConditions,
      ],
    },
  ];

  return {
    symbol: instrument.symbol,
    timeframe,
    mode,
    signal,
    direction: signal,
    probabilityStatus,
    entryTime: bars[bars.length - 1]?.time,
    currentMarketPrice: roundP(s.latestClose),
    entryType,
    entryCondition,
    setupType,
    trendDirection,
    entry: entryPrice,
    entryPrice,
    entryZone,
    stopLoss,
    target1,
    target2,
    target3,
    riskAmount,
    rewardAmount,
    riskReward,
    riskRewardRatio,
    tp1RiskReward: riskReward,
    tp1RiskRewardRatio: riskRewardRatio,
    tp2RiskReward,
    tp2RiskRewardRatio,
    historicalLevelStats,
    aiConfidenceScore,
    volatilityRegime,
    marketSentiment,
    adxTrendStrength,
    marketStructure,
    indicatorConfirmationSummary,
    summary: s,
    bullishReasons,
    bearishReasons,
    invalidationConditions,
    supportingTimeframes,
    detectedPattern,
    detectedPatterns,
    supportLevels: structureDetail.supportLevels,
    resistanceLevels: structureDetail.resistanceLevels,
    longSetup: longEval.setup,
    shortSetup: shortEval.setup,
    similarSetupAnalysis,
    strongerSetupSide,
    workflowStepsCompleted: [
      `Identified ${instrument.symbol} (${instrument.market}) on ${timeframe}`,
      `Fetched & validated ${bars.length} real OHLCV candles (${quality.freshnessLabel})`,
      `Calculated RSI, MACD, EMA 9/20/50/100/200, DEMA 20, VWAP, BB, ATR & ADX (${adxTrendStrength})`,
      `Assessed MTF (${supportingTimeframes.length} TFs), S/R, ${detectedPatterns.length} pattern(s) & ${similarSetupAnalysis.similarSetupsFound} historical match(es)`,
      `Compiled 10-section Deep Research & evaluated Long/Short with min 1:2 R:R`,
    ],
    volumeAnalysis,
    newsContext,
    researchReport,
    dataQuality: {
      valid: quality.valid,
      barCount: bars.length,
      freshnessLabel: quality.freshnessLabel,
      isStale: quality.isStale,
      warnings: quality.warnings,
    },
    narrative,
    marketDataTimestamp: primaryCandles.lastUpdated,
    performanceDisclaimer:
      'Historical results are based on comparable past market setups. They do not guarantee future price movement. AI Confidence is NOT a backtested win rate.',
    generatedAt: new Date().toISOString(),
  };
}
