import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_CATALOG } from './catalog.js';
import {
  aggregateDailyToMonthly,
  DELTA_NATIVE_TIMEFRAMES,
  DELTA_SUPPORTED_TIMEFRAMES,
  validateAndSanitizeBars,
} from './deltaProvider.js';
import type { OhlcvBar } from './types.js';

describe('Delta Exchange Provider Validation & Aggregation', () => {
  it('maps all crypto catalog instruments to authoritative Delta Exchange symbols and tick sizes', () => {
    const cryptos = MARKET_CATALOG.filter((m) => m.market === 'CRYPTO');
    assert.ok(cryptos.length >= 8);
    for (const c of cryptos) {
      assert.equal(c.exchange, 'DELTA');
      assert.ok(c.deltaSymbol && c.deltaSymbol.endsWith('USD'));
      assert.ok(typeof c.tickSize === 'number' && c.tickSize > 0);
    }
    const btc = cryptos.find((c) => c.symbol === 'BTCUSDT');
    assert.equal(btc?.deltaSymbol, 'BTCUSD');
    assert.equal(btc?.tickSize, 0.5);
    assert.deepEqual(DELTA_NATIVE_TIMEFRAMES, ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h']);
    assert.deepEqual(DELTA_SUPPORTED_TIMEFRAMES, ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h']);
    assert.ok(!DELTA_SUPPORTED_TIMEFRAMES.includes('6h' as never));
    assert.ok(!DELTA_SUPPORTED_TIMEFRAMES.includes('1d' as never));
    assert.ok(!DELTA_SUPPORTED_TIMEFRAMES.includes('1w' as never));
    assert.ok(!DELTA_SUPPORTED_TIMEFRAMES.includes('1M' as never));
  });

  it('validates OHLCV integrity, deduplicates timestamps, sorts ascending, and counts gaps without fabrication', () => {
    const t0 = 1_700_000_000;
    const raw = [
      // Duplicate timestamp (keep latest)
      { time: t0 + 7200, open: 105, high: 112, low: 103, close: 110, volume: 15 },
      { time: t0 + 7200, open: 105, high: 113, low: 103, close: 111, volume: 20 },
      // Malformed (high < close)
      { time: t0 + 10800, open: 100, high: 95, low: 90, close: 102, volume: 10 },
      // Negative price
      { time: t0 + 14400, open: -1, high: 10, low: 1, close: 5, volume: 5 },
      // Earliest bar (followed by gap skipping t0 + 3600)
      { time: t0, open: 100, high: 106, low: 98, close: 104, volume: 12 },
    ];

    const res = validateAndSanitizeBars(raw, '1h');
    assert.equal(res.rejectedCount, 2);
    assert.equal(res.duplicateCount, 1);
    assert.equal(res.gapCount, 1); // t0 -> t0 + 7200 is 2h (> 1h)
    assert.equal(res.bars.length, 2);
    assert.equal(res.bars[0].time, t0);
    assert.equal(res.bars[1].time, t0 + 7200);
    assert.equal(res.bars[1].close, 111);
  });

  it('aggregates daily bars into accurate UTC calendar-month OHLCV and skips leading partial stub', () => {
    const d = (iso: string, o: number, h: number, l: number, c: number, v: number): OhlcvBar => ({
      time: Math.floor(new Date(iso).getTime() / 1000),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v,
    });

    const dailyBars: OhlcvBar[] = [
      // Partial stub Dec 2023 (starts Dec 29) -> should be excluded so no 3-day distortion
      d('2023-12-29T00:00:00Z', 42000, 42500, 41500, 42100, 100),
      d('2023-12-30T00:00:00Z', 42100, 42600, 41900, 42300, 120),
      // Full Jan 2024
      d('2024-01-01T00:00:00Z', 42300, 43000, 42000, 42800, 200),
      d('2024-01-15T00:00:00Z', 42800, 49000, 41000, 43500, 350),
      d('2024-01-31T00:00:00Z', 43500, 44000, 42200, 42900, 150),
      // Feb 2024
      d('2024-02-01T00:00:00Z', 42900, 44500, 42500, 44200, 180),
      d('2024-02-28T00:00:00Z', 44200, 62000, 43800, 61000, 420),
    ];

    const monthly = aggregateDailyToMonthly(dailyBars);
    assert.equal(monthly.length, 2);

    assert.equal(monthly[0].time, Math.floor(Date.UTC(2024, 0, 1) / 1000));
    assert.equal(monthly[0].open, 42300);
    assert.equal(monthly[0].high, 49000);
    assert.equal(monthly[0].low, 41000);
    assert.equal(monthly[0].close, 42900);
    assert.equal(monthly[0].volume, 700);

    assert.equal(monthly[1].time, Math.floor(Date.UTC(2024, 1, 1) / 1000));
    assert.equal(monthly[1].open, 42900);
    assert.equal(monthly[1].high, 62000);
    assert.equal(monthly[1].low, 42500);
    assert.equal(monthly[1].close, 61000);
    assert.equal(monthly[1].volume, 600);
  });
});
