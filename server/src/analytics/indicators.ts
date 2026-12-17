import type { OhlcvBar } from '../providers/types.js';

export function computeSma(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return result;

  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = Number((sum / period).toFixed(6));
    }
  }
  return result;
}

export function computeEma(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  result[period - 1] = Number(ema.toFixed(6));

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = Number(ema.toFixed(6));
  }
  return result;
}

export function computeDema(values: number[], period = 20): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period * 2 - 1) return result;

  const ema1 = computeEma(values, period);
  const validVals: number[] = [];
  const validIndices: number[] = [];
  for (let i = 0; i < ema1.length; i++) {
    const v = ema1[i];
    if (v !== null) {
      validVals.push(v);
      validIndices.push(i);
    }
  }
  const ema2Raw = computeEma(validVals, period);
  for (let j = 0; j < ema2Raw.length; j++) {
    const e2 = ema2Raw[j];
    const idx = validIndices[j];
    const e1 = ema1[idx];
    if (e2 !== null && e1 !== null) {
      result[idx] = Number((2 * e1 - e2).toFixed(6));
    }
  }
  return result;
}

export function computeAdxLatest(
  bars: OhlcvBar[],
  period = 14
): { adx: number | null; plusDi: number | null; minusDi: number | null } {
  if (bars.length < period * 2 + 1) {
    return { adx: null, plusDi: null, minusDi: null };
  }
  const tr: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];

  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const down = bars[i - 1].low - bars[i].low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - bars[i - 1].close),
        Math.abs(bars[i].low - bars[i - 1].close)
      )
    );
  }

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 0; i < period; i++) {
    smTr += tr[i];
    smPlus += plusDm[i];
    smMinus += minusDm[i];
  }

  const dxList: number[] = [];
  let lastPlusDi: number | null = null;
  let lastMinusDi: number | null = null;

  for (let i = period; i < tr.length; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPlus = smPlus - smPlus / period + plusDm[i];
      smMinus = smMinus - smMinus / period + minusDm[i];
    }
    const pDi = smTr > 0 ? (smPlus / smTr) * 100 : 0;
    const mDi = smTr > 0 ? (smMinus / smTr) * 100 : 0;
    lastPlusDi = Number(pDi.toFixed(2));
    lastMinusDi = Number(mDi.toFixed(2));
    const sumDi = pDi + mDi;
    dxList.push(sumDi > 0 ? (Math.abs(pDi - mDi) / sumDi) * 100 : 0);
  }

  if (dxList.length < period) {
    return { adx: null, plusDi: lastPlusDi, minusDi: lastMinusDi };
  }
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return {
    adx: Number(adx.toFixed(2)),
    plusDi: lastPlusDi,
    minusDi: lastMinusDi,
  };
}

export function computeRsi(closes: number[], period = 14): Array<number | null> {
  const result: Array<number | null> = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }
  return result;
}

export function computeMacd(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  macd: Array<number | null>;
  signal: Array<number | null>;
  histogram: Array<number | null>;
} {
  const emaFast = computeEma(closes, fast);
  const emaSlow = computeEma(closes, slow);

  const macd: Array<number | null> = closes.map((_, i) => {
    const f = emaFast[i];
    const s = emaSlow[i];
    if (f === null || s === null) return null;
    return Number((f - s).toFixed(6));
  });

  const validMacdValues: number[] = [];
  const validIndices: number[] = [];
  macd.forEach((val, idx) => {
    if (val !== null) {
      validMacdValues.push(val);
      validIndices.push(idx);
    }
  });

  const signalRaw = computeEma(validMacdValues, signalPeriod);
  const signal: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);

  signalRaw.forEach((sigVal, j) => {
    const origIdx = validIndices[j];
    if (sigVal !== null) {
      signal[origIdx] = sigVal;
      const m = macd[origIdx];
      if (m !== null) {
        histogram[origIdx] = Number((m - sigVal).toFixed(6));
      }
    }
  });

  return { macd, signal, histogram };
}

export function computeBollingerBands(
  closes: number[],
  period = 20,
  stdDevMult = 2
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const middle = computeSma(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = closes[j] - mean;
      sqSum += diff * diff;
    }
    const sd = Math.sqrt(sqSum / period);
    upper[i] = Number((mean + stdDevMult * sd).toFixed(6));
    lower[i] = Number((mean - stdDevMult * sd).toFixed(6));
  }

  return { upper, middle, lower };
}

export function computeAtr(bars: OhlcvBar[], period = 14): Array<number | null> {
  const result: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return result;

  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    const range1 = bars[i].high - bars[i].low;
    const range2 = Math.abs(bars[i].high - prevClose);
    const range3 = Math.abs(bars[i].low - prevClose);
    tr.push(Math.max(range1, range2, range3));
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += tr[i];
  }
  let atr = sum / period;
  result[period] = Number(atr.toFixed(6));

  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    result[i] = Number(atr.toFixed(6));
  }
  return result;
}

export function computeVwap(bars: OhlcvBar[]): Array<number | null> {
  const result: Array<number | null> = new Array(bars.length).fill(null);
  let cumulativePV = 0;
  let cumulativeVol = 0;

  for (let i = 0; i < bars.length; i++) {
    const typicalPrice = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const vol = bars[i].volume > 0 ? bars[i].volume : 0;
    cumulativePV += typicalPrice * vol;
    cumulativeVol += vol;
    result[i] = cumulativeVol > 0 ? Number((cumulativePV / cumulativeVol).toFixed(6)) : null;
  }
  return result;
}

export interface IndicatorSummary {
  latestClose: number;
  ema9: number | null;
  ema20: number | null;
  ema21: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  dema20: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  adx14: number | null;
  plusDi14: number | null;
  minusDi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bollingerUpper: number | null;
  bollingerMiddle: number | null;
  bollingerLower: number | null;
  atr14: number | null;
  vwap: number | null;
  supportLevels: number[];
  resistanceLevels: number[];
}

export interface IndicatorBundle {
  series: {
    time: number[];
    ema9: Array<number | null>;
    ema21: Array<number | null>;
    sma50: Array<number | null>;
    sma200: Array<number | null>;
    rsi14: Array<number | null>;
    macd: Array<number | null>;
    macdSignal: Array<number | null>;
    macdHistogram: Array<number | null>;
    bbUpper: Array<number | null>;
    bbMiddle: Array<number | null>;
    bbLower: Array<number | null>;
    vwap: Array<number | null>;
  };
  summary: IndicatorSummary;
}

export function computeIndicatorBundle(bars: OhlcvBar[]): IndicatorBundle {
  const closes = bars.map((b) => b.close);
  const ema9 = computeEma(closes, 9);
  const ema20 = computeEma(closes, 20);
  const ema21 = computeEma(closes, 21);
  const ema50 = computeEma(closes, 50);
  const ema100 = computeEma(closes, 100);
  const ema200 = computeEma(closes, 200);
  const dema20 = computeDema(closes, 20);
  const sma50 = computeSma(closes, 50);
  const sma200 = computeSma(closes, 200);
  const rsi14 = computeRsi(closes, 14);
  const adxLatest = computeAdxLatest(bars, 14);
  const macdRes = computeMacd(closes, 12, 26, 9);
  const bb = computeBollingerBands(closes, 20, 2);
  const atr14 = computeAtr(bars, 14);
  const vwap = computeVwap(bars);

  const last = bars.length - 1;

  // Identify swing support & resistance from recent 80 bars
  const lookback = bars.slice(-80);
  const supports: number[] = [];
  const resistances: number[] = [];
  for (let i = 2; i < lookback.length - 2; i++) {
    const c = lookback[i];
    if (
      c.low <= lookback[i - 1].low &&
      c.low <= lookback[i - 2].low &&
      c.low <= lookback[i + 1].low &&
      c.low <= lookback[i + 2].low
    ) {
      supports.push(c.low);
    }
    if (
      c.high >= lookback[i - 1].high &&
      c.high >= lookback[i - 2].high &&
      c.high >= lookback[i + 1].high &&
      c.high >= lookback[i + 2].high
    ) {
      resistances.push(c.high);
    }
  }

  const latestClose = last >= 0 ? closes[last] : 0;
  const dedupNearest = (levels: number[], below: boolean) => {
    const filtered = levels
      .filter((lvl) => (below ? lvl <= latestClose : lvl >= latestClose))
      .sort((a, b) => (below ? b - a : a - b));
    const unique: number[] = [];
    for (const lvl of filtered) {
      if (unique.every((u) => Math.abs(u - lvl) / Math.max(latestClose, 1) > 0.004)) {
        unique.push(Number(lvl.toFixed(4)));
      }
      if (unique.length >= 3) break;
    }
    return unique;
  };

  return {
    series: {
      time: bars.map((b) => b.time),
      ema9,
      ema21,
      sma50,
      sma200,
      rsi14,
      macd: macdRes.macd,
      macdSignal: macdRes.signal,
      macdHistogram: macdRes.histogram,
      bbUpper: bb.upper,
      bbMiddle: bb.middle,
      bbLower: bb.lower,
      vwap,
    },
    summary: {
      latestClose,
      ema9: last >= 0 ? ema9[last] : null,
      ema20: last >= 0 ? ema20[last] : null,
      ema21: last >= 0 ? ema21[last] : null,
      ema50: last >= 0 ? ema50[last] : null,
      ema100: last >= 0 ? ema100[last] : null,
      ema200: last >= 0 ? ema200[last] : null,
      dema20: last >= 0 ? dema20[last] : null,
      sma50: last >= 0 ? sma50[last] : null,
      sma200: last >= 0 ? sma200[last] : null,
      rsi14: last >= 0 ? rsi14[last] : null,
      adx14: adxLatest.adx,
      plusDi14: adxLatest.plusDi,
      minusDi14: adxLatest.minusDi,
      macd: last >= 0 ? macdRes.macd[last] : null,
      macdSignal: last >= 0 ? macdRes.signal[last] : null,
      macdHistogram: last >= 0 ? macdRes.histogram[last] : null,
      bollingerUpper: last >= 0 ? bb.upper[last] : null,
      bollingerMiddle: last >= 0 ? bb.middle[last] : null,
      bollingerLower: last >= 0 ? bb.lower[last] : null,
      atr14: last >= 0 ? atr14[last] : null,
      vwap: last >= 0 ? vwap[last] : null,
      supportLevels: dedupNearest(supports, true),
      resistanceLevels: dedupNearest(resistances, false),
    },
  };
}
