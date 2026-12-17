import { config } from '../../config.js';
import type { MarketInstrument } from '../catalog.js';
import { getMarketSessionInfo, type CandlesResponse, type QuoteSnapshot, type Timeframe } from '../types.js';
import { providerHealth, trackedFetchJson } from './baseAdapter.js';

const COINDCX_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h'];

interface CoinDcxTickerRow {
  market: string;
  last_price: string;
  high: string;
  low: string;
  volume: string;
  change_24_hour: string;
  timestamp: number;
}

interface CoinDcxCandleRow {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  time: number; // ms
}

let tickerSnapshotCache: { byMarket: Map<string, CoinDcxTickerRow>; expiresAt: number } | null = null;
const candleCache = new Map<string, { value: CandlesResponse; expiresAt: number }>();

providerHealth.register({
  id: 'coindcx_public',
  name: 'CoinDCX Market Data API',
  markets: ['CRYPTO'],
  configured: true,
  commercialDisplayAllowed: config.licensing.commercialCryptoLicensed,
  licenseNotice:
    'CoinDCX public endpoints permit internal/evaluation analytics; commercial redistribution requires CoinDCX API Broker or Enterprise partnership.',
});

function mapCoinDcxInterval(tf: Timeframe): string | null {
  switch (tf) {
    case '1m':
    case '5m':
    case '15m':
    case '30m':
    case '1h':
    case '4h':
      return tf;
    default:
      return null;
  }
}

export async function fetchCoinDcxQuotes(
  instruments: MarketInstrument[],
  fxRate: number | null
): Promise<QuoteSnapshot[]> {
  const now = Date.now();
  if (!tickerSnapshotCache || tickerSnapshotCache.expiresAt <= now) {
    const rows = await trackedFetchJson<CoinDcxTickerRow[]>(
      'coindcx_public',
      'https://api.coindcx.com/exchange/ticker'
    );
    const byMarket = new Map<string, CoinDcxTickerRow>();
    for (const r of rows) {
      byMarket.set(r.market, r);
    }
    tickerSnapshotCache = { byMarket, expiresAt: now + 5000 };
  } else {
    providerHealth.recordCacheHit('coindcx_public');
  }

  return instruments.map((inst) => {
    const row = tickerSnapshotCache?.byMarket.get(inst.symbol);
    if (!row) {
      return {
        symbol: inst.symbol,
        displayName: inst.displayName,
        market: inst.market,
        exchange: 'COINDCX',
        currency: 'USD',
        status: 'UPSTREAM_UNAVAILABLE',
        price: null,
        inrPrice: null,
        open: null,
        high24h: null,
        low24h: null,
        prevClose: null,
        change: null,
        changePercent: null,
        volume24h: null,
        source: 'CoinDCX Public Market Data API',
        licenseScope: config.licensing.commercialCryptoLicensed
          ? 'COMMERCIAL_PAID_KEY'
          : 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Market data via CoinDCX Public API',
        supportedTimeframes: COINDCX_TIMEFRAMES,
        marketSession: getMarketSessionInfo(inst.market),
        timestamp: new Date().toISOString(),
        message: 'Pair not found on CoinDCX ticker.',
      };
    }

    const price = Number(row.last_price);
    const pct = Number(row.change_24_hour || 0);
    const prevClose = pct !== -100 ? price / (1 + pct / 100) : price;
    return {
      symbol: inst.symbol,
      displayName: inst.displayName,
      market: inst.market,
      exchange: 'COINDCX',
      currency: 'USD',
      status: 'LIVE',
      price,
      inrPrice: fxRate ? Number((price * fxRate).toFixed(2)) : null,
      open: Number(prevClose.toFixed(4)),
      high24h: Number(row.high),
      low24h: Number(row.low),
      prevClose: Number(prevClose.toFixed(4)),
      change: Number((price - prevClose).toFixed(4)),
      changePercent: pct,
      volume24h: Number(row.volume),
      source: 'CoinDCX Public Market Data API',
      licenseScope: config.licensing.commercialCryptoLicensed
        ? 'COMMERCIAL_PAID_KEY'
        : 'PUBLIC_DEV_NON_COMMERCIAL',
      attribution: 'Market data via CoinDCX Public API',
      supportedTimeframes: COINDCX_TIMEFRAMES,
      marketSession: getMarketSessionInfo(inst.market),
      timestamp: new Date().toISOString(),
    };
  });
}

export async function fetchCoinDcxCandles(
  inst: MarketInstrument,
  timeframe: Timeframe,
  limit = 250
): Promise<CandlesResponse> {
  const interval = mapCoinDcxInterval(timeframe) ?? '1h';
  const pair = inst.coinDcxPair || `B-${inst.baseAsset}_USDT`;
  const cacheKey = `${pair}:${interval}:${limit}`;
  const now = Date.now();
  const cached = candleCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    providerHealth.recordCacheHit('coindcx_public');
    return cached.value;
  }

  try {
    const raw = await trackedFetchJson<CoinDcxCandleRow[]>(
      'coindcx_public',
      `https://public.coindcx.com/market_data/candles?pair=${encodeURIComponent(
        pair
      )}&interval=${encodeURIComponent(interval)}&limit=${Math.min(limit, 500)}`
    );
    const bars = raw
      .map((r) => ({
        time: Math.floor(r.time / 1000),
        open: Number(r.open),
        high: Number(r.high),
        low: Number(r.low),
        close: Number(r.close),
        volume: Number(r.volume),
      }))
      .sort((a, b) => a.time - b.time);

    const res: CandlesResponse = {
      symbol: inst.symbol,
      timeframe: mapCoinDcxInterval(timeframe) ? timeframe : '1h',
      currency: 'USD',
      status: bars.length > 0 ? 'LIVE' : 'UPSTREAM_UNAVAILABLE',
      bars,
      source: 'CoinDCX Public Market Data API',
      licenseScope: config.licensing.commercialCryptoLicensed
        ? 'COMMERCIAL_PAID_KEY'
        : 'PUBLIC_DEV_NON_COMMERCIAL',
      attribution: 'OHLCV candles via CoinDCX Public Market Data API',
      supportedTimeframes: COINDCX_TIMEFRAMES,
      marketSession: getMarketSessionInfo(inst.market),
      lastUpdated: new Date().toISOString(),
    };
    candleCache.set(cacheKey, { value: res, expiresAt: now + 10000 });
    return res;
  } catch {
    return {
      symbol: inst.symbol,
      timeframe,
      currency: 'USD',
      status: 'UPSTREAM_UNAVAILABLE',
      bars: [],
      source: 'CoinDCX Public Market Data API',
      licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
      attribution: 'CoinDCX candles temporarily unavailable',
      supportedTimeframes: COINDCX_TIMEFRAMES,
      marketSession: getMarketSessionInfo(inst.market),
      lastUpdated: new Date().toISOString(),
      message: 'CoinDCX candle feed temporarily unavailable.',
    };
  }
}
