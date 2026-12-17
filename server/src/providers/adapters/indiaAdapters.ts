import { config } from '../../config.js';
import type { MarketInstrument } from '../catalog.js';
import { getMarketSessionInfo, type QuoteSnapshot } from '../types.js';
import { providerHealth, trackedFetchJson } from './baseAdapter.js';

export function registerIndianProvidersHealth() {
  providerHealth.register({
    id: 'twelvedata',
    name: 'Twelve Data API',
    markets: ['NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'],
    configured: Boolean(config.providers.twelveDataApiKey),
    commercialDisplayAllowed:
      Boolean(config.providers.twelveDataApiKey) && config.licensing.commercialIndiaLicensed,
    licenseNotice:
      'Supports NSE/BSE & global equities. Standard plans are personal/internal; commercial multi-user display requires Twelve Data Pro/Enterprise + exchange reporting.',
  });

  providerHealth.register({
    id: 'alphavantage',
    name: 'Alpha Vantage API',
    markets: ['NSE_STOCK', 'BSE_STOCK'],
    configured: Boolean(config.providers.alphaVantageApiKey),
    commercialDisplayAllowed:
      Boolean(config.providers.alphaVantageApiKey) && config.licensing.commercialIndiaLicensed,
    licenseNotice:
      'Equity & news sentiment API. Commercial redistribution requires a separate commercial agreement.',
  });

  providerHealth.register({
    id: 'upstox',
    name: 'Upstox v2 API (Personal Broker)',
    markets: ['NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'],
    configured: Boolean(config.providers.upstoxAccessToken),
    commercialDisplayAllowed: false,
    licenseNotice:
      'STRICTLY single-user personal account analysis ONLY. Commercial public display is prohibited by SEBI & Upstox terms.',
  });

  providerHealth.register({
    id: 'dhanhq',
    name: 'DhanHQ v2 API (Personal Broker)',
    markets: ['NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'],
    configured: Boolean(config.providers.dhanClientId && config.providers.dhanAccessToken),
    commercialDisplayAllowed: false,
    licenseNotice:
      'STRICTLY single-user personal account analysis ONLY. DhanHQ forbids commercial redistribution to third parties.',
  });

  providerHealth.register({
    id: 'angelone',
    name: 'Angel One SmartAPI (Personal Broker)',
    markets: ['NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'],
    configured: Boolean(config.providers.angelOneApiKey && config.providers.angelOneJwtToken),
    commercialDisplayAllowed: false,
    licenseNotice:
      'STRICTLY single-user personal account analysis ONLY. Angel One SmartAPI prohibits commercial feed redistribution.',
  });

  providerHealth.register({
    id: 'kite',
    name: 'Zerodha Kite Connect (Personal Broker)',
    markets: ['NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'],
    configured: Boolean(config.providers.kiteApiKey && config.providers.kiteAccessToken),
    commercialDisplayAllowed: false,
    licenseNotice:
      'STRICTLY single-user personal account analysis ONLY. Zerodha Kite Connect prohibits public/commercial market data display.',
  });
}

export async function fetchDhanHqQuote(inst: MarketInstrument): Promise<QuoteSnapshot | null> {
  if (!config.providers.dhanClientId || !config.providers.dhanAccessToken || !inst.dhanSecurityId) {
    return null;
  }
  try {
    const segment =
      inst.market === 'INDIA_INDEX'
        ? 'IDX_I'
        : inst.exchange === 'BSE'
          ? 'BSE_EQ'
          : 'NSE_EQ';

    const resp = await trackedFetchJson<{
      data?: Record<
        string,
        Record<
          string,
          {
            last_price?: number;
            ohlc?: { open?: number; high?: number; low?: number; close?: number };
            volume?: number;
          }
        >
      >;
    }>('dhanhq', 'https://api.dhan.co/v2/marketfeed/quote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'client-id': config.providers.dhanClientId,
        'access-token': config.providers.dhanAccessToken,
      },
      body: JSON.stringify({ [segment]: [inst.dhanSecurityId] }),
    });

    const entry = resp.data?.[segment]?.[String(inst.dhanSecurityId)];
    if (!entry || typeof entry.last_price !== 'number') return null;

    const price = entry.last_price;
    const prevClose = entry.ohlc?.close || entry.ohlc?.open || price;
    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

    return {
      symbol: inst.symbol,
      displayName: inst.displayName,
      market: inst.market,
      exchange: inst.exchange,
      currency: 'INR',
      status: 'LIVE',
      price,
      inrPrice: price,
      open: entry.ohlc?.open ?? price,
      high24h: entry.ohlc?.high ?? price,
      low24h: entry.ohlc?.low ?? price,
      prevClose,
      change: Number(change.toFixed(2)),
      changePercent: Number(changePercent.toFixed(2)),
      volume24h: entry.volume ?? 0,
      source: 'DhanHQ v2 API (Personal BYOK)',
      licenseScope: 'PERSONAL_BYOK_ONLY',
      attribution:
        'DhanHQ personal session ONLY — SEBI/DhanHQ prohibit commercial redistribution',
      supportedTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h'],
      marketSession: getMarketSessionInfo(inst.market),
      timestamp: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function fetchAngelOneQuote(inst: MarketInstrument): Promise<QuoteSnapshot | null> {
  if (!config.providers.angelOneApiKey || !config.providers.angelOneJwtToken || !inst.angelToken) {
    return null;
  }
  try {
    const exch = inst.exchange === 'BSE' ? 'BSE' : 'NSE';
    const resp = await trackedFetchJson<{
      status?: boolean;
      data?: {
        fetched?: Array<{
          ltp?: number;
          open?: number;
          high?: number;
          low?: number;
          close?: number;
          tradeVolume?: number;
        }>;
      };
    }>(
      'angelone',
      'https://apiconnect.angelone.in/rest/secure/angelbroking/market/v1/quote/',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PrivateKey': config.providers.angelOneApiKey,
          Authorization: `Bearer ${config.providers.angelOneJwtToken}`,
          'X-UserType': 'USER',
          'X-SourceID': 'WEB',
        },
        body: JSON.stringify({
          mode: 'FULL',
          exchangeTokens: { [exch]: [inst.angelToken] },
        }),
      }
    );

    const row = resp.data?.fetched?.[0];
    if (!row || typeof row.ltp !== 'number') return null;

    const price = row.ltp;
    const prevClose = row.close || row.open || price;
    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

    return {
      symbol: inst.symbol,
      displayName: inst.displayName,
      market: inst.market,
      exchange: inst.exchange,
      currency: 'INR',
      status: 'LIVE',
      price,
      inrPrice: price,
      open: row.open ?? price,
      high24h: row.high ?? price,
      low24h: row.low ?? price,
      prevClose,
      change: Number(change.toFixed(2)),
      changePercent: Number(changePercent.toFixed(2)),
      volume24h: row.tradeVolume ?? 0,
      source: 'Angel One SmartAPI (Personal BYOK)',
      licenseScope: 'PERSONAL_BYOK_ONLY',
      attribution:
        'Angel One SmartAPI personal session ONLY — commercial redistribution prohibited',
      supportedTimeframes: ['1m', '3m', '5m', '15m', '30m', '1h', '4h'],
      marketSession: getMarketSessionInfo(inst.market),
      timestamp: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function fetchKiteQuote(inst: MarketInstrument): Promise<QuoteSnapshot | null> {
  if (!config.providers.kiteApiKey || !config.providers.kiteAccessToken || !inst.kiteSymbol) {
    return null;
  }
  try {
    const resp = await trackedFetchJson<{
      status?: string;
      data?: Record<
        string,
        {
          last_price?: number;
          ohlc?: { open?: number; high?: number; low?: number; close?: number };
          volume?: number;
        }
      >;
    }>(
      'kite',
      `https://api.kite.trade/quote?i=${encodeURIComponent(inst.kiteSymbol)}`,
      {
        headers: {
          'X-Kite-Version': '3',
          Authorization: `token ${config.providers.kiteApiKey}:${config.providers.kiteAccessToken}`,
        },
      }
    );

    const row = resp.data?.[inst.kiteSymbol];
    if (!row || typeof row.last_price !== 'number') return null;

    const price = row.last_price;
    const prevClose = row.ohlc?.close || row.ohlc?.open || price;
    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

    return {
      symbol: inst.symbol,
      displayName: inst.displayName,
      market: inst.market,
      exchange: inst.exchange,
      currency: 'INR',
      status: 'LIVE',
      price,
      inrPrice: price,
      open: row.ohlc?.open ?? price,
      high24h: row.ohlc?.high ?? price,
      low24h: row.ohlc?.low ?? price,
      prevClose,
      change: Number(change.toFixed(2)),
      changePercent: Number(changePercent.toFixed(2)),
      volume24h: row.volume ?? 0,
      source: 'Zerodha Kite Connect (Personal BYOK)',
      licenseScope: 'PERSONAL_BYOK_ONLY',
      attribution:
        'Zerodha Kite Connect personal session ONLY — public/commercial display prohibited',
      supportedTimeframes: ['1m', '3m', '5m', '15m', '30m', '1h', '4h'],
      marketSession: getMarketSessionInfo(inst.market),
      timestamp: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
