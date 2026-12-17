import { config } from '../config.js';
import { db } from '../db.js';
import { decryptSecret } from '../security.js';
import { providerHealth } from './adapters/baseAdapter.js';
import {
  findInstrument,
  getFullCatalog,
  type MarketCategory,
  type MarketInstrument,
} from './catalog.js';
import { ensureDeltaCryptoCatalogLoaded } from './deltaProvider.js';
import {
  fetchCryptoCandles,
  fetchCryptoOrderBook,
  fetchCryptoQuotesBatch,
} from './cryptoProvider.js';
import {
  fetchIndiaCandles,
  fetchIndiaQuote,
  type IndiaCredentials,
} from './indiaProvider.js';
import type { CandlesResponse, HistoricalRangePreset, OrderBookSnapshot, QuoteSnapshot, Timeframe } from './types.js';

export function getUserProviderCredentials(userId?: string): IndiaCredentials & {
  geminiApiKey?: string;
  coinGeckoApiKey?: string;
} {
  if (!userId) return {};
  const rows = db
    .prepare('SELECT provider, encrypted_key FROM api_connections WHERE user_id = ?')
    .all(userId) as Array<{ provider: string; encrypted_key: string }>;

  const creds: IndiaCredentials & { geminiApiKey?: string; coinGeckoApiKey?: string } = {};
  for (const row of rows) {
    try {
      const value = decryptSecret(row.encrypted_key);
      if (row.provider === 'twelvedata') creds.twelveDataApiKey = value;
      if (row.provider === 'alphavantage') creds.alphaVantageApiKey = value;
      if (row.provider === 'upstox') creds.upstoxAccessToken = value;
      if (row.provider === 'gemini') creds.geminiApiKey = value;
      if (row.provider === 'coingecko') creds.coinGeckoApiKey = value;
    } catch {
      // Skip malformed key
    }
  }
  return creds;
}

export function isPaidSubscriber(userId?: string): boolean {
  if (!userId) return false;
  const sub = db
    .prepare("SELECT plan_id FROM subscriptions WHERE user_id = ? AND status = 'active'")
    .get(userId) as { plan_id: string } | undefined;
  return sub?.plan_id === 'pro' || sub?.plan_id === 'institutional';
}

export function applyCommercialLicensingGuard(
  quote: QuoteSnapshot,
  userId?: string
): QuoteSnapshot {
  if (!config.licensing.enforceCommercialLicensing) return quote;
  if (!isPaidSubscriber(userId)) return quote;
  if (quote.status !== 'LIVE') return quote;

  const isCryptoLicensed =
    quote.market === 'CRYPTO' && config.licensing.commercialCryptoLicensed;
  const isIndiaLicensed =
    quote.market !== 'CRYPTO' &&
    config.licensing.commercialIndiaLicensed &&
    quote.licenseScope === 'COMMERCIAL_PAID_KEY';

  if (isCryptoLicensed || isIndiaLicensed) return quote;

  return {
    ...quote,
    status: 'UNCONFIGURED_LICENSED_FEED',
    price: null,
    inrPrice: null,
    message:
      'Commercial display & redistribution rights have not been verified for paid subscribers on this provider. Configure an enterprise-licensed feed and set COMMERCIAL_*_LICENSED=true.',
  };
}

export function searchCatalogInstruments(
  query: string,
  market?: MarketCategory
): MarketInstrument[] {
  const q = query.trim().toLowerCase();
  return getFullCatalog(market).filter((inst) => {
    if (market && inst.market !== market) return false;
    if (!q) return true;
    return (
      inst.symbol.toLowerCase().includes(q) ||
      inst.displayName.toLowerCase().includes(q) ||
      inst.baseAsset.toLowerCase().includes(q) ||
      inst.exchange.toLowerCase().includes(q) ||
      (inst.sector?.toLowerCase().includes(q) ?? false)
    );
  });
}

export function getProviderHealthSnapshot() {
  return {
    providers: providerHealth.getAll(),
    licensingFlags: {
      commercialCryptoLicensed: config.licensing.commercialCryptoLicensed,
      commercialIndiaLicensed: config.licensing.commercialIndiaLicensed,
      enforceCommercialLicensing: config.licensing.enforceCommercialLicensing,
      selfHostedPersonalMode: config.licensing.selfHostedPersonalMode,
      cryptoPrimaryProvider: config.providers.cryptoPrimaryProvider,
    },
    timestamp: new Date().toISOString(),
  };
}

export async function getQuotesForMarket(
  market?: MarketCategory,
  userId?: string
): Promise<QuoteSnapshot[]> {
  if (!market || market === 'CRYPTO') {
    await ensureDeltaCryptoCatalogLoaded().catch(() => {});
  }
  const instruments = getFullCatalog(market);

  const cryptoInst = instruments.filter((i) => i.market === 'CRYPTO');
  const indiaInst = instruments.filter((i) => i.market !== 'CRYPTO');
  const userCreds = getUserProviderCredentials(userId);

  const [cryptoQuotes, indiaQuotes] = await Promise.all([
    cryptoInst.length > 0 ? fetchCryptoQuotesBatch(cryptoInst) : Promise.resolve([]),
    indiaInst.length > 0
      ? Promise.all(indiaInst.map((inst) => fetchIndiaQuote(inst, userCreds)))
      : Promise.resolve([]),
  ]);

  const bySymbol = new Map<string, QuoteSnapshot>();
  for (const q of [...cryptoQuotes, ...indiaQuotes]) {
    bySymbol.set(q.symbol, applyCommercialLicensingGuard(q, userId));
  }
  return instruments.map((i) => bySymbol.get(i.symbol)!);
}

async function resolveInstrument(symbol: string): Promise<MarketInstrument | undefined> {
  const hit = findInstrument(symbol);
  if (hit) return hit;
  await ensureDeltaCryptoCatalogLoaded().catch(() => {});
  return findInstrument(symbol);
}

export async function getQuoteForSymbol(
  symbol: string,
  userId?: string
): Promise<QuoteSnapshot | null> {
  const inst = await resolveInstrument(symbol);
  if (!inst) return null;
  if (inst.market === 'CRYPTO') {
    const [quote] = await fetchCryptoQuotesBatch([inst]);
    return quote ? applyCommercialLicensingGuard(quote, userId) : null;
  }
  const userCreds = getUserProviderCredentials(userId);
  const q = await fetchIndiaQuote(inst, userCreds);
  return applyCommercialLicensingGuard(q, userId);
}

export async function getCandlesForSymbol(
  symbol: string,
  timeframe: Timeframe,
  limit = 300,
  userId?: string,
  range?: {
    startTimeSec?: number;
    endTimeSec?: number;
    rangePreset?: HistoricalRangePreset;
    forceFresh?: boolean;
  }
): Promise<CandlesResponse | null> {
  const inst = await resolveInstrument(symbol);
  if (!inst) return null;

  if (config.licensing.enforceCommercialLicensing && isPaidSubscriber(userId)) {
    const ok =
      inst.market === 'CRYPTO'
        ? config.licensing.commercialCryptoLicensed
        : config.licensing.commercialIndiaLicensed;
    if (!ok) {
      return {
        symbol: inst.symbol,
        timeframe,
        currency: inst.quoteCurrency,
        status: 'UNCONFIGURED_LICENSED_FEED',
        bars: [],
        source: 'Commercial Licensing Gate',
        licenseScope: 'UNCONFIGURED',
        attribution: 'Commercial display license verification required for paid subscribers',
        supportedTimeframes: ['1m', '5m', '15m', '1h', '4h'],
        marketSession: { isOpen: inst.market === 'CRYPTO', label: inst.market === 'CRYPTO' ? '24/7 Market Open' : 'NSE/BSE' },
        lastUpdated: new Date().toISOString(),
        message:
          'Commercial data licensing and redistribution rights must be verified before serving OHLCV feeds to paid subscribers.',
      };
    }
  }

  if (inst.market === 'CRYPTO') {
    return fetchCryptoCandles(inst, timeframe, limit, range);
  }
  const userCreds = getUserProviderCredentials(userId);
  return fetchIndiaCandles(inst, timeframe, limit, userCreds, range);
}

export async function getOrderBookForSymbol(symbol: string): Promise<OrderBookSnapshot | null> {
  const inst = await resolveInstrument(symbol);
  if (!inst) return null;
  if (inst.market === 'CRYPTO') {
    return fetchCryptoOrderBook(inst);
  }
  return {
    symbol: inst.symbol,
    status: 'UNCONFIGURED_LICENSED_FEED',
    bids: [],
    asks: [],
    source: 'NSE/BSE Level-2 Order Book',
    timestamp: new Date().toISOString(),
    message: 'Level-2 Indian exchange depth requires direct exchange or SEBI-authorized vendor licensing.',
  };
}
