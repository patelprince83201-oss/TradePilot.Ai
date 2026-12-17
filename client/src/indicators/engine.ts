import type { OhlcvBar } from '../types';
import type { IndicatorSource } from './types';

export function extractSource(bars: OhlcvBar[], source: IndicatorSource = 'close'): number[] {
  switch (source) {
    case 'open':
      return bars.map((b) => b.open);
    case 'high':
      return bars.map((b) => b.high);
    case 'low':
      return bars.map((b) => b.low);
    case 'hl2':
      return bars.map((b) => (b.high + b.low) / 2);
    case 'hlc3':
      return bars.map((b) => (b.high + b.low + b.close) / 3);
    case 'close':
    default:
      return bars.map((b) => b.close);
  }
}

export function calcWma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const weightSum = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let acc = 0;
    for (let j = 0; j < period; j++) {
      acc += values[i - period + 1 + j] * (j + 1);
    }
    out[i] = Number((acc / weightSum).toFixed(6));
  }
  return out;
}

export function calcSma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = Number((sum / period).toFixed(6));
  }
  return out;
}

export function calcEma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = Number(ema.toFixed(6));
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = Number(ema.toFixed(6));
  }
  return out;
}

export function calcDema(values: number[], period = 20): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period * 2 - 1) return out;
  const ema1 = calcEma(values, period);
  const validVals: number[] = [];
  const validIndices: number[] = [];
  for (let i = 0; i < ema1.length; i++) {
    const v = ema1[i];
    if (v !== null) {
      validVals.push(v);
      validIndices.push(i);
    }
  }
  const ema2 = calcEma(validVals, period);
  for (let j = 0; j < ema2.length; j++) {
    const idx = validIndices[j];
    const e1 = ema1[idx];
    const e2 = ema2[j];
    if (e1 !== null && e2 !== null) {
      out[idx] = Number((2 * e1 - e2).toFixed(6));
    }
  }
  return out;
}

export function calcAtr(bars: OhlcvBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (period <= 0 || bars.length <= period) return out;

  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    tr.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - prevClose),
        Math.abs(bars[i].low - prevClose)
      )
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = Number(atr.toFixed(6));
  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = Number(atr.toFixed(6));
  }
  return out;
}

export function calcVwap(bars: OhlcvBar[]): {
  available: boolean;
  values: Array<number | null>;
} {
  const hasVol = bars.some((b) => b.volume > 0);
  if (!hasVol) {
    return { available: false, values: new Array(bars.length).fill(null) };
  }
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let cumPV = 0;
  let cumVol = 0;
  for (let i = 0; i < bars.length; i++) {
    const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const vol = Math.max(0, bars[i].volume);
    cumPV += tp * vol;
    cumVol += vol;
    out[i] = cumVol > 0 ? Number((cumPV / cumVol).toFixed(6)) : null;
  }
  return { available: true, values: out };
}

export function calcSupertrend(
  bars: OhlcvBar[],
  period = 10,
  multiplier = 3
): {
  supertrend: Array<number | null>;
  direction: Array<1 | -1 | null>;
} {
  const atr = calcAtr(bars, period);
  const supertrend: Array<number | null> = new Array(bars.length).fill(null);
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
    supertrend[i] = Number((prevDir === 1 ? finalLower : finalUpper).toFixed(6));
  }

  return { supertrend, direction };
}

function midpointHighLow(bars: OhlcvBar[], endIdx: number, period: number): number | null {
  if (endIdx < period - 1) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    if (bars[i].high > hi) hi = bars[i].high;
    if (bars[i].low < lo) lo = bars[i].low;
  }
  return Number(((hi + lo) / 2).toFixed(6));
}

export function calcIchimoku(
  bars: OhlcvBar[],
  tenkanP = 9,
  kijunP = 26,
  senkouBP = 52
): {
  tenkan: Array<number | null>;
  kijun: Array<number | null>;
  senkouA: Array<number | null>;
  senkouB: Array<number | null>;
} {
  const tenkan: Array<number | null> = new Array(bars.length).fill(null);
  const kijun: Array<number | null> = new Array(bars.length).fill(null);
  const senkouA: Array<number | null> = new Array(bars.length).fill(null);
  const senkouB: Array<number | null> = new Array(bars.length).fill(null);

  for (let i = 0; i < bars.length; i++) {
    tenkan[i] = midpointHighLow(bars, i, tenkanP);
    kijun[i] = midpointHighLow(bars, i, kijunP);
    // Plot Span A & Span B displaced forward by kijunP onto existing historical bars
    const targetIdx = i + kijunP;
    if (targetIdx < bars.length) {
      if (tenkan[i] !== null && kijun[i] !== null) {
        senkouA[targetIdx] = Number((((tenkan[i]! + kijun[i]!) / 2)).toFixed(6));
      }
      const sb = midpointHighLow(bars, i, senkouBP);
      if (sb !== null) senkouB[targetIdx] = sb;
    }
  }

  return { tenkan, kijun, senkouA, senkouB };
}

export function calcRsi(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gainSum += d;
    else lossSum += Math.abs(d);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }
  return out;
}

export function calcMacd(closes: number[], fast = 12, slow = 26, signalPeriod = 9) {
  const emaF = calcEma(closes, fast);
  const emaS = calcEma(closes, slow);
  const macd: Array<number | null> = closes.map((_, i) =>
    emaF[i] !== null && emaS[i] !== null ? Number((emaF[i]! - emaS[i]!).toFixed(6)) : null
  );
  const validVals: number[] = [];
  const validIdx: number[] = [];
  macd.forEach((v, idx) => {
    if (v !== null) {
      validVals.push(v);
      validIdx.push(idx);
    }
  });
  const sigRaw = calcEma(validVals, signalPeriod);
  const signal: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);
  sigRaw.forEach((sv, j) => {
    const orig = validIdx[j];
    if (sv !== null) {
      signal[orig] = sv;
      histogram[orig] = Number((macd[orig]! - sv).toFixed(6));
    }
  });
  return { macd, signal, histogram };
}

export function calcStochastic(
  bars: OhlcvBar[],
  kPeriod = 14,
  dPeriod = 3,
  smooth = 3
): { k: Array<number | null>; d: Array<number | null> } {
  const rawK: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = kPeriod - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const span = hi - lo;
    rawK[i] = span === 0 ? 50 : Number((((bars[i].close - lo) / span) * 100).toFixed(2));
  }

  // Smooth %K
  const validRawIdx: number[] = [];
  const validRawVals: number[] = [];
  rawK.forEach((v, idx) => {
    if (v !== null) {
      validRawIdx.push(idx);
      validRawVals.push(v);
    }
  });
  const smoothed = calcSma(validRawVals, smooth);
  const k: Array<number | null> = new Array(bars.length).fill(null);
  const kVals: number[] = [];
  const kIdx: number[] = [];
  smoothed.forEach((v, j) => {
    if (v !== null) {
      const idx = validRawIdx[j];
      k[idx] = v;
      kVals.push(v);
      kIdx.push(idx);
    }
  });

  const dRaw = calcSma(kVals, dPeriod);
  const d: Array<number | null> = new Array(bars.length).fill(null);
  dRaw.forEach((v, j) => {
    if (v !== null) d[kIdx[j]] = v;
  });

  return { k, d };
}

export function calcAdx(
  bars: OhlcvBar[],
  period = 14
): {
  adx: Array<number | null>;
  plusDi: Array<number | null>;
  minusDi: Array<number | null>;
} {
  const n = bars.length;
  const adx: Array<number | null> = new Array(n).fill(null);
  const plusDi: Array<number | null> = new Array(n).fill(null);
  const minusDi: Array<number | null> = new Array(n).fill(null);
  if (n < period * 2 + 1) return { adx, plusDi, minusDi };

  const tr: number[] = new Array(n).fill(0);
  const dmPlus: number[] = new Array(n).fill(0);
  const dmMinus: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    dmPlus[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    dmMinus[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
  }

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 1; i <= period; i++) {
    smTr += tr[i];
    smPlus += dmPlus[i];
    smMinus += dmMinus[i];
  }

  const dxArr: Array<number | null> = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPlus = smPlus - smPlus / period + dmPlus[i];
      smMinus = smMinus - smMinus / period + dmMinus[i];
    }
    const pdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    plusDi[i] = Number(pdi.toFixed(2));
    minusDi[i] = Number(mdi.toFixed(2));
    const sumDi = pdi + mdi;
    dxArr[i] = sumDi > 0 ? (100 * Math.abs(pdi - mdi)) / sumDi : 0;
  }

  let adxSum = 0;
  for (let i = period; i < period * 2; i++) {
    adxSum += dxArr[i] ?? 0;
  }
  let adxVal = adxSum / period;
  adx[period * 2 - 1] = Number(adxVal.toFixed(2));
  for (let i = period * 2; i < n; i++) {
    adxVal = (adxVal * (period - 1) + (dxArr[i] ?? 0)) / period;
    adx[i] = Number(adxVal.toFixed(2));
  }

  return { adx, plusDi, minusDi };
}

export function calcCci(bars: OhlcvBar[], period = 20): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (period <= 0 || bars.length < period) return out;
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const smaTp = calcSma(tp, period);
  for (let i = period - 1; i < bars.length; i++) {
    const mean = smaTp[i]!;
    let devSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      devSum += Math.abs(tp[j] - mean);
    }
    const meanDev = devSum / period;
    out[i] = meanDev === 0 ? 0 : Number(((tp[i] - mean) / (0.015 * meanDev)).toFixed(2));
  }
  return out;
}

export function calcBollinger(closes: number[], period = 20, stdDevMult = 2) {
  const middle = calcSma(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = middle[i];
    if (m === null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / period);
    upper[i] = Number((m + stdDevMult * sd).toFixed(6));
    lower[i] = Number((m - stdDevMult * sd).toFixed(6));
  }
  return { upper, middle, lower };
}

export function calcKeltner(bars: OhlcvBar[], emaPeriod = 20, atrPeriod = 10, mult = 2) {
  const closes = bars.map((b) => b.close);
  const middle = calcEma(closes, emaPeriod);
  const atr = calcAtr(bars, atrPeriod);
  const upper: Array<number | null> = new Array(bars.length).fill(null);
  const lower: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = 0; i < bars.length; i++) {
    if (middle[i] !== null && atr[i] !== null) {
      upper[i] = Number((middle[i]! + mult * atr[i]!).toFixed(6));
      lower[i] = Number((middle[i]! - mult * atr[i]!).toFixed(6));
    }
  }
  return { upper, middle, lower };
}

export function calcObv(bars: OhlcvBar[]): {
  available: boolean;
  values: Array<number | null>;
} {
  const hasVol = bars.some((b) => b.volume > 0);
  if (!hasVol || bars.length === 0) {
    return { available: false, values: new Array(bars.length).fill(null) };
  }
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let obv = 0;
  out[0] = 0;
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].close > bars[i - 1].close) obv += bars[i].volume;
    else if (bars[i].close < bars[i - 1].close) obv -= bars[i].volume;
    out[i] = Number(obv.toFixed(2));
  }
  return { available: true, values: out };
}

export interface VolumeProfileBucket {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  isPoc: boolean;
}

export function calcVolumeProfile(
  bars: OhlcvBar[],
  bins = 24
): { available: boolean; pocPrice: number | null; buckets: VolumeProfileBucket[] } {
  const totalVol = bars.reduce((acc, b) => acc + Math.max(0, b.volume), 0);
  if (totalVol <= 0 || bars.length === 0) {
    return { available: false, pocPrice: null, buckets: [] };
  }

  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of bars) {
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
    return { available: false, pocPrice: null, buckets: [] };
  }

  const safeBins = Math.min(60, Math.max(8, Math.round(bins)));
  const step = (maxP - minP) / safeBins;
  const volBins = new Array<number>(safeBins).fill(0);

  for (const b of bars) {
    const tp = (b.high + b.low + b.close) / 3;
    const idx = Math.min(safeBins - 1, Math.max(0, Math.floor((tp - minP) / step)));
    volBins[idx] += Math.max(0, b.volume);
  }

  let maxVol = -1;
  let pocIdx = 0;
  volBins.forEach((v, idx) => {
    if (v > maxVol) {
      maxVol = v;
      pocIdx = idx;
    }
  });

  const buckets: VolumeProfileBucket[] = volBins.map((v, idx) => {
    const priceLow = minP + idx * step;
    const priceHigh = priceLow + step;
    return {
      priceLow,
      priceHigh,
      priceMid: (priceLow + priceHigh) / 2,
      volume: Number(v.toFixed(2)),
      isPoc: idx === pocIdx,
    };
  });

  return {
    available: true,
    pocPrice: Number(buckets[pocIdx].priceMid.toFixed(4)),
    buckets,
  };
}

export function calcRoc(values: number[], period = 12): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length <= period) return out;
  for (let i = period; i < values.length; i++) {
    const prev = values[i - period];
    if (prev !== 0) {
      out[i] = Number((((values[i] - prev) / prev) * 100).toFixed(4));
    }
  }
  return out;
}

export function calcDonchian(
  bars: OhlcvBar[],
  period = 20
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const n = bars.length;
  const upper: Array<number | null> = new Array(n).fill(null);
  const middle: Array<number | null> = new Array(n).fill(null);
  const lower: Array<number | null> = new Array(n).fill(null);
  if (period <= 0 || n < period) return { upper, middle, lower };

  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    upper[i] = Number(hi.toFixed(6));
    lower[i] = Number(lo.toFixed(6));
    middle[i] = Number(((hi + lo) / 2).toFixed(6));
  }
  return { upper, middle, lower };
}

export function calcParabolicSar(
  bars: OhlcvBar[],
  step = 0.02,
  maxStep = 0.2
): {
  sar: Array<number | null>;
  trend: Array<1 | -1 | null>;
} {
  const n = bars.length;
  const sar: Array<number | null> = new Array(n).fill(null);
  const trend: Array<1 | -1 | null> = new Array(n).fill(null);
  if (n < 3) return { sar, trend };

  let isUp = bars[1].close >= bars[0].close;
  let ep = isUp ? Math.max(bars[0].high, bars[1].high) : Math.min(bars[0].low, bars[1].low);
  let sarVal = isUp ? Math.min(bars[0].low, bars[1].low) : Math.max(bars[0].high, bars[1].high);
  let af = step;

  sar[1] = Number(sarVal.toFixed(6));
  trend[1] = isUp ? 1 : -1;

  for (let i = 2; i < n; i++) {
    let nextSar = sarVal + af * (ep - sarVal);

    if (isUp) {
      nextSar = Math.min(nextSar, bars[i - 1].low, bars[i - 2].low);
      if (bars[i].low < nextSar) {
        isUp = false;
        nextSar = ep;
        ep = bars[i].low;
        af = step;
      } else if (bars[i].high > ep) {
        ep = bars[i].high;
        af = Math.min(maxStep, af + step);
      }
    } else {
      nextSar = Math.max(nextSar, bars[i - 1].high, bars[i - 2].high);
      if (bars[i].high > nextSar) {
        isUp = true;
        nextSar = ep;
        ep = bars[i].high;
        af = step;
      } else if (bars[i].low < ep) {
        ep = bars[i].low;
        af = Math.min(maxStep, af + step);
      }
    }

    sarVal = nextSar;
    sar[i] = Number(sarVal.toFixed(6));
    trend[i] = isUp ? 1 : -1;
  }

  return { sar, trend };
}
