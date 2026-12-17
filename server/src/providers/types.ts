import type { MarketCategory } from './catalog.js';

export const ALL_TIMEFRAMES = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
] as const;

export type Timeframe = (typeof ALL_TIMEFRAMES)[number];

export function timeframeToSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '3m':
      return 180;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '2h':
      return 7200;
    case '4h':
      return 14400;
  }
}

export interface OhlcvBar {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type FeedStatus = 'LIVE' | 'UNCONFIGURED_LICENSED_FEED' | 'UPSTREAM_UNAVAILABLE';

export type LicenseScope =
  | 'PUBLIC_DEV_NON_COMMERCIAL'
  | 'COMMERCIAL_PAID_KEY'
  | 'PERSONAL_BYOK_ONLY'
  | 'UNCONFIGURED';

export interface MarketSessionInfo {
  isOpen: boolean;
  label: string;
}

export function getMarketSessionInfo(market: MarketCategory): MarketSessionInfo {
  if (market === 'CRYPTO') {
    return { isOpen: true, label: '24/7 Market Open' };
  }
  // Indian market hours: Mon-Fri 09:15 to 15:30 IST (UTC+05:30)
  const nowUtcMs = Date.now();
  const istDate = new Date(nowUtcMs + 330 * 60 * 1000);
  const day = istDate.getUTCDay(); // 0=Sun, 6=Sat
  const minutes = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  const isWeekday = day >= 1 && day <= 5;
  const isMarketHours = minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
  if (isWeekday && isMarketHours) {
    return { isOpen: true, label: 'NSE/BSE Open (IST)' };
  }
  return { isOpen: false, label: 'NSE/BSE Closed (IST)' };
}

export interface QuoteSnapshot {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  exchange: string;
  currency: 'USD' | 'INR';
  status: FeedStatus;
  price: number | null;
  inrPrice: number | null;
  open: number | null;
  high24h: number | null;
  low24h: number | null;
  prevClose: number | null;
  change: number | null;
  changePercent: number | null;
  volume24h: number | null;
  source: string;
  licenseScope: LicenseScope;
  attribution: string;
  supportedTimeframes: Timeframe[];
  marketSession: MarketSessionInfo;
  timestamp: string;
  message?: string;
}

export type HistoricalRangePreset =
  | '1D'
  | '1W'
  | '1M'
  | '3M'
  | '6M'
  | '1Y'
  | '2Y'
  | '3Y'
  | '5Y'
  | 'ALL';

export function rangePresetToSeconds(preset: HistoricalRangePreset): number {
  switch (preset) {
    case '1D':
      return 86400;
    case '1W':
      return 7 * 86400;
    case '1M':
      return 30 * 86400;
    case '3M':
      return 90 * 86400;
    case '6M':
      return 180 * 86400;
    case '1Y':
      return 365 * 86400;
    case '2Y':
      return 2 * 365 * 86400;
    case '3Y':
      return 3 * 365 * 86400;
    case '5Y':
      return 5 * 365 * 86400;
    case 'ALL':
      return 10 * 365 * 86400;
  }
}

export interface CandlesResponse {
  symbol: string;
  timeframe: Timeframe;
  currency: 'USD' | 'INR';
  status: FeedStatus;
  bars: OhlcvBar[];
  tickSize?: number;
  source: string;
  licenseScope: LicenseScope;
  attribution: string;
  supportedTimeframes: Timeframe[];
  marketSession: MarketSessionInfo;
  lastUpdated: string;
  message?: string;
  historicalCoverage?: {
    requestedRange?: HistoricalRangePreset;
    requestedStartSec?: number;
    earliestTimestamp: number | null;
    latestTimestamp: number | null;
    barsCount: number;
    hasMoreHistory: boolean;
    partialCoverage?: boolean;
    batchesFetched?: number;
    fromCacheCount?: number;
    gapCount?: number;
    advisory?: string;
    coverageNote: string;
  };
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  status: FeedStatus;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  source: string;
  timestamp: string;
  message?: string;
}
