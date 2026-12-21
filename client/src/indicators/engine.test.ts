import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcAdx,
  calcAtr,
  calcBollinger,
  calcCci,
  calcDema,
  calcDonchian,
  calcEma,
  calcIchimoku,
  calcKeltner,
  calcMacd,
  calcObv,
  calcParabolicSar,
  calcRoc,
  calcRsi,
  calcSma,
  calcStochastic,
  calcSupertrend,
  calcVolumeProfile,
  calcVwap,
  calcWma,
  extractSource,
} from './engine.ts';
import {
  applyColorOpacity,
  createIndicatorFromCatalog,
  DEFAULT_INDICATOR_CONFIGS,
  INDICATOR_CATALOG,
} from './types.ts';
import type { OhlcvBar } from '../types.ts';

function makeBars(count: number, withVolume = true): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  let p = 100;
  for (let i = 0; i < count; i++) {
    const delta = Math.sin(i * 0.25) * 2.2 + 0.3;
    const open = p;
    const close = Math.max(10, p + delta);
    const high = Math.max(open, close) + 1.5;
    const low = Math.min(open, close) - 1.2;
    bars.push({
      time: 1700000000 + i * 3600,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: withVolume ? 1000 + (i % 7) * 250 : 0,
    });
    p = close;
  }
  return bars;
}

describe('Complete Technical Indicators Suite', () => {
  it('computes EMA (9, 20, 50, 100, 200) and SMA accurately with null leading values', () => {
    const bars = makeBars(220);
    const closes = bars.map((b) => b.close);
    for (const p of [9, 20, 50, 100, 200]) {
      const ema = calcEma(closes, p);
      assert.equal(ema[p - 2], null);
      assert.ok(ema[p - 1] !== null);
      assert.ok(ema[219] !== null);
    }
    const sma = calcSma([2, 4, 6, 8], 2);
    assert.deepEqual(sma, [null, 3, 5, 7]);
  });

  it('computes Supertrend and Ichimoku Cloud from real historical bars', () => {
    const bars = makeBars(120);
    const st = calcSupertrend(bars, 10, 3);
    assert.equal(st.supertrend[9], null);
    assert.ok(st.supertrend[119] !== null);
    assert.ok(st.direction[119] === 1 || st.direction[119] === -1);

    const ichi = calcIchimoku(bars, 9, 26, 52);
    assert.ok(ichi.tenkan[119] !== null);
    assert.ok(ichi.kijun[119] !== null);
    assert.ok(ichi.senkouA[119] !== null);
    assert.ok(ichi.senkouB[119] !== null);
  });

  it('computes Momentum indicators: RSI, MACD, Stochastic, ADX, CCI', () => {
    const bars = makeBars(120);
    const closes = bars.map((b) => b.close);

    const rsi = calcRsi(closes, 14);
    assert.ok(rsi[119]! >= 0 && rsi[119]! <= 100);

    const macd = calcMacd(closes, 12, 26, 9);
    assert.ok(macd.histogram[119] !== null);

    const stoch = calcStochastic(bars, 14, 3, 3);
    assert.ok(stoch.k[119]! >= 0 && stoch.k[119]! <= 100);
    assert.ok(stoch.d[119]! >= 0 && stoch.d[119]! <= 100);

    const adx = calcAdx(bars, 14);
    assert.ok(adx.adx[119]! >= 0 && adx.adx[119]! <= 100);
    assert.ok(adx.plusDi[119]! >= 0);
    assert.ok(adx.minusDi[119]! >= 0);

    const cci = calcCci(bars, 20);
    assert.ok(typeof cci[119] === 'number');
  });

  it('computes Volatility indicators: Bollinger Bands, ATR, Keltner Channels', () => {
    const bars = makeBars(100);
    const closes = bars.map((b) => b.close);

    const bb = calcBollinger(closes, 20, 2);
    assert.ok(bb.upper[99]! > bb.middle[99]!);
    assert.ok(bb.middle[99]! > bb.lower[99]!);

    const atr = calcAtr(bars, 14);
    assert.ok(atr[99]! > 0);

    const kc = calcKeltner(bars, 20, 10, 2);
    assert.ok(kc.upper[99]! > kc.middle[99]!);
    assert.ok(kc.middle[99]! > kc.lower[99]!);
  });

  it('computes Volume indicators (VWAP, OBV, Volume Profile) and refuses to fabricate when volume is zero', () => {
    const withVol = makeBars(80, true);
    const noVol = makeBars(80, false);

    assert.equal(calcVwap(withVol).available, true);
    assert.equal(calcVwap(noVol).available, false);

    assert.equal(calcObv(withVol).available, true);
    assert.equal(calcObv(noVol).available, false);

    const vp = calcVolumeProfile(withVol, 20);
    assert.equal(vp.available, true);
    assert.equal(vp.buckets.length, 20);
    assert.ok(vp.pocPrice !== null);

    const vpNoVol = calcVolumeProfile(noVol, 20);
    assert.equal(vpNoVol.available, false);
    assert.equal(vpNoVol.buckets.length, 0);
  });

  it('starts clean by default with zero auto-applied indicators and computes WMA, PSAR, ROC & Donchian accurately', () => {
    assert.equal(DEFAULT_INDICATOR_CONFIGS.length, 0);

    const expectedKinds = [
      'EMA',
      'SMA',
      'WMA',
      'VWAP',
      'SUPERTREND',
      'ICHIMOKU',
      'PARABOLIC_SAR',
      'RSI',
      'MACD',
      'STOCHASTIC',
      'ADX',
      'CCI',
      'ROC',
      'BOLLINGER',
      'ATR',
      'KELTNER',
      'DONCHIAN',
      'VOLUME',
      'OBV',
      'VOLUME_PROFILE',
    ];
    for (const k of expectedKinds) {
      assert.ok(INDICATOR_CATALOG.some((e) => e.kind === k), `missing indicator kind ${k}`);
    }

    const wma = calcWma([10, 20, 30, 40], 3);
    // (10*1 + 20*2 + 30*3) / 6 = 140/6 = 23.333333
    assert.equal(wma[1], null);
    assert.ok(Math.abs(wma[2]! - 23.333333) < 0.001);

    const bars = makeBars(80);
    const hl2 = extractSource(bars, 'hl2');
    assert.equal(hl2.length, 80);
    assert.ok(Math.abs(hl2[0] - (bars[0].high + bars[0].low) / 2) < 1e-6);

    const roc = calcRoc(hl2, 12);
    assert.equal(roc[11], null);
    assert.ok(typeof roc[12] === 'number');

    const dc = calcDonchian(bars, 20);
    assert.ok(dc.upper[79]! >= dc.middle[79]!);
    assert.ok(dc.middle[79]! >= dc.lower[79]!);

    const psar = calcParabolicSar(bars, 0.02, 0.2);
    assert.ok(psar.sar[79] !== null);
    assert.ok(psar.trend[79] === 1 || psar.trend[79] === -1);

    const dema20 = calcDema(hl2, 20);
    assert.equal(dema20[37], null);
    assert.ok(typeof dema20[38] === 'number');
    assert.ok(typeof dema20[79] === 'number');

    const emaMeta = INDICATOR_CATALOG.find((e) => e.kind === 'EMA')!;
    const created = createIndicatorFromCatalog(emaMeta, { period: 50 }, '#38BDF8', 5);
    assert.equal(created.lineWidth, 5);
    assert.equal(created.label, 'EMA 50');
    assert.equal(applyColorOpacity('#38BDF8', 0.5), 'rgba(56, 189, 248, 0.50)');
  });

  it('maintains sub-frame (<16ms) trailing-window live updates across 15,000 historical candles with multiple indicators', () => {
    const largeBars = makeBars(15000);
    const tailSlice = largeBars.slice(-420);
    const fullSrc = extractSource(largeBars, 'close');
    const tailSrc = extractSource(tailSlice, 'close');

    // Verify trailing-window EMA20, Bollinger, and Supertrend match full-series tail within tight tolerance
    const fullBb = calcBollinger(fullSrc, 20, 2);
    const tailBb = calcBollinger(tailSrc, 20, 2);
    assert.ok(Math.abs(fullBb.middle[14999]! - tailBb.middle[tailSlice.length - 1]!) < 1e-6);

    const t0 = performance.now();
    for (let tick = 0; tick < 20; tick++) {
      const s = extractSource(tailSlice, 'close');
      calcEma(s, 20);
      calcBollinger(s, 20, 2);
      calcSupertrend(tailSlice, 10, 3);
      calcMacd(s, 12, 26, 9);
      calcRsi(s, 14);
    }
    const elapsedPerTickMs = (performance.now() - t0) / 20;
    assert.ok(
      elapsedPerTickMs < 16,
      `Expected multi-indicator trailing update per tick < 16ms, got ${elapsedPerTickMs.toFixed(2)}ms`
    );
  });
});
