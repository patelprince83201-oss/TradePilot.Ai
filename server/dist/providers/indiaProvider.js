import { getMarketSessionInfo } from './types.js';
import { config } from '../config.js';
import { fetchAngelOneQuote, fetchDhanHqQuote, fetchKiteQuote, registerIndianProvidersHealth, } from './adapters/indiaAdapters.js';
registerIndianProvidersHealth();
const TWELVEDATA_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h'];
const UPSTOX_TIMEFRAMES = ['1m', '30m'];
const ALPHAVANTAGE_TIMEFRAMES = [];
const indiaQuoteCache = new Map();
const indiaCandleCache = new Map();
function resolveCreds(userCreds) {
    return {
        twelveDataApiKey: userCreds?.twelveDataApiKey || config.providers.twelveDataApiKey || undefined,
        alphaVantageApiKey: userCreds?.alphaVantageApiKey || config.providers.alphaVantageApiKey || undefined,
        upstoxAccessToken: userCreds?.upstoxAccessToken || config.providers.upstoxAccessToken || undefined,
    };
}
function mapTwelveDataInterval(tf) {
    switch (tf) {
        case '1m':
            return '1min';
        case '5m':
            return '5min';
        case '15m':
            return '15min';
        case '30m':
            return '30min';
        case '1h':
            return '1h';
        case '4h':
            return '4h';
        default:
            return null;
    }
}
export function getIndiaSupportedTimeframes(creds) {
    const c = resolveCreds(creds);
    if (c.twelveDataApiKey)
        return TWELVEDATA_TIMEFRAMES;
    if (c.upstoxAccessToken)
        return UPSTOX_TIMEFRAMES;
    if (c.alphaVantageApiKey)
        return ALPHAVANTAGE_TIMEFRAMES;
    return TWELVEDATA_TIMEFRAMES;
}
export async function fetchIndiaQuote(inst, userCreds) {
    const creds = resolveCreds(userCreds);
    const now = Date.now();
    const cacheKey = `${inst.symbol}:${Boolean(creds.twelveDataApiKey)}:${Boolean(creds.upstoxAccessToken)}:${Boolean(creds.alphaVantageApiKey)}`;
    const cached = indiaQuoteCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        return cached.value;
    }
    // 1. Authorized Twelve Data API
    if (creds.twelveDataApiKey && inst.twelveDataSymbol) {
        try {
            const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(inst.twelveDataSymbol)}&apikey=${encodeURIComponent(creds.twelveDataApiKey)}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
            const data = (await res.json());
            if (data.status !== 'error' && data.close) {
                const price = Number(data.close);
                const prevClose = Number(data.previous_close || data.open || price);
                const change = Number(data.change ?? price - prevClose);
                const changePercent = Number(data.percent_change ?? (prevClose > 0 ? (change / prevClose) * 100 : 0));
                const quote = {
                    symbol: inst.symbol,
                    displayName: inst.displayName,
                    market: inst.market,
                    exchange: inst.exchange,
                    currency: 'INR',
                    status: 'LIVE',
                    price,
                    inrPrice: price,
                    open: Number(data.open || price),
                    high24h: Number(data.high || price),
                    low24h: Number(data.low || price),
                    prevClose,
                    change,
                    changePercent,
                    volume24h: Number(data.volume || 0),
                    source: 'Twelve Data API',
                    licenseScope: 'COMMERCIAL_PAID_KEY',
                    attribution: 'Authorized Twelve Data feed (verify Pro/Enterprise NSE/BSE commercial display plan for multi-user deployment)',
                    supportedTimeframes: TWELVEDATA_TIMEFRAMES,
                    marketSession: getMarketSessionInfo(inst.market),
                    timestamp: new Date().toISOString(),
                };
                indiaQuoteCache.set(cacheKey, { value: quote, expiresAt: now + 15000 });
                return quote;
            }
        }
        catch {
            // Fall through to next authorized provider or return honest error
        }
    }
    // 2. Personal Upstox v2 BYOK (strictly Personal Use Only)
    if (creds.upstoxAccessToken && inst.upstoxInstrumentKey) {
        try {
            const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(inst.upstoxInstrumentKey)}`;
            const res = await fetch(url, {
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${creds.upstoxAccessToken}`,
                },
                signal: AbortSignal.timeout(8000),
            });
            if (res.ok) {
                const json = (await res.json());
                const entry = json.data ? Object.values(json.data)[0] : undefined;
                if (entry && typeof entry.last_price === 'number') {
                    const price = entry.last_price;
                    const prevClose = entry.ohlc?.close || entry.ohlc?.open || price;
                    const change = entry.net_change ?? price - prevClose;
                    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;
                    const quote = {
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
                        change,
                        changePercent,
                        volume24h: entry.volume ?? 0,
                        source: 'Upstox v2 API (Personal BYOK)',
                        licenseScope: 'PERSONAL_BYOK_ONLY',
                        attribution: 'Personal Upstox broker session ONLY — SEBI/Upstox rules prohibit public display or redistribution',
                        supportedTimeframes: UPSTOX_TIMEFRAMES,
                        marketSession: getMarketSessionInfo(inst.market),
                        timestamp: new Date().toISOString(),
                    };
                    indiaQuoteCache.set(cacheKey, { value: quote, expiresAt: now + 5000 });
                    return quote;
                }
            }
        }
        catch {
            // Fall through
        }
    }
    // 3. Backend .env Personal Broker Adapters (DhanHQ, Angel One SmartAPI, Zerodha Kite)
    const dhanQuote = await fetchDhanHqQuote(inst);
    if (dhanQuote) {
        indiaQuoteCache.set(cacheKey, { value: dhanQuote, expiresAt: now + 5000 });
        return dhanQuote;
    }
    const angelQuote = await fetchAngelOneQuote(inst);
    if (angelQuote) {
        indiaQuoteCache.set(cacheKey, { value: angelQuote, expiresAt: now + 5000 });
        return angelQuote;
    }
    const kiteQuote = await fetchKiteQuote(inst);
    if (kiteQuote) {
        indiaQuoteCache.set(cacheKey, { value: kiteQuote, expiresAt: now + 5000 });
        return kiteQuote;
    }
    // 4. Alpha Vantage BYOK (Equities)
    if (creds.alphaVantageApiKey && inst.alphaVantageSymbol) {
        try {
            const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(inst.alphaVantageSymbol)}&apikey=${encodeURIComponent(creds.alphaVantageApiKey)}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
            const data = (await res.json());
            const gq = data['Global Quote'];
            if (gq && gq['05. price']) {
                const price = Number(gq['05. price']);
                const prevClose = Number(gq['08. previous close'] || price);
                const change = Number(gq['09. change'] || price - prevClose);
                const pct = Number((gq['10. change percent'] || '0').replace('%', ''));
                const quote = {
                    symbol: inst.symbol,
                    displayName: inst.displayName,
                    market: inst.market,
                    exchange: inst.exchange,
                    currency: 'INR',
                    status: 'LIVE',
                    price,
                    inrPrice: price,
                    open: Number(gq['02. open'] || price),
                    high24h: Number(gq['03. high'] || price),
                    low24h: Number(gq['04. low'] || price),
                    prevClose,
                    change,
                    changePercent: pct,
                    volume24h: Number(gq['06. volume'] || 0),
                    source: 'Alpha Vantage API',
                    licenseScope: 'PERSONAL_BYOK_ONLY',
                    attribution: 'Alpha Vantage market data API (verify commercial license before redistribution)',
                    supportedTimeframes: ALPHAVANTAGE_TIMEFRAMES,
                    marketSession: getMarketSessionInfo(inst.market),
                    timestamp: new Date().toISOString(),
                };
                indiaQuoteCache.set(cacheKey, { value: quote, expiresAt: now + 30000 });
                return quote;
            }
        }
        catch {
            // Fall through
        }
    }
    const hasAnyKey = Boolean(creds.twelveDataApiKey ||
        creds.upstoxAccessToken ||
        creds.alphaVantageApiKey ||
        (config.providers.dhanClientId && config.providers.dhanAccessToken) ||
        (config.providers.angelOneApiKey && config.providers.angelOneJwtToken) ||
        (config.providers.kiteApiKey && config.providers.kiteAccessToken));
    return {
        symbol: inst.symbol,
        displayName: inst.displayName,
        market: inst.market,
        exchange: inst.exchange,
        currency: 'INR',
        status: hasAnyKey ? 'UPSTREAM_UNAVAILABLE' : 'UNCONFIGURED_LICENSED_FEED',
        price: null,
        inrPrice: null,
        open: null,
        high24h: null,
        low24h: null,
        prevClose: null,
        change: null,
        changePercent: null,
        volume24h: null,
        source: hasAnyKey ? 'Configured Indian Market Provider' : 'No Licensed Indian Feed Connected',
        licenseScope: 'UNCONFIGURED',
        attribution: 'NSE/BSE commercial display requires NSE Data & Analytics / BSE Market Data license or authorized vendor key',
        supportedTimeframes: getIndiaSupportedTimeframes(creds),
        marketSession: getMarketSessionInfo(inst.market),
        timestamp: new Date().toISOString(),
        message: hasAnyKey
            ? 'Configured Indian market API did not return a quote for this symbol (check symbol plan entitlement or token expiry).'
            : 'Connect an authorized Twelve Data, Alpha Vantage, or personal Upstox API key in Data Connections to load real NSE/BSE quotes. TradePilot never scrapes exchanges or generates fake prices.',
    };
}
export async function fetchIndiaCandles(inst, timeframe, limit = 200, userCreds, range) {
    const creds = resolveCreds(userCreds);
    const now = Date.now();
    const cacheKey = `${inst.symbol}:${timeframe}:${limit}:${range?.startTimeSec ?? ''}:${range?.endTimeSec ?? ''}:${Boolean(creds.twelveDataApiKey)}:${Boolean(creds.upstoxAccessToken)}`;
    const cached = indiaCandleCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        return cached.value;
    }
    if (creds.twelveDataApiKey && inst.twelveDataSymbol) {
        try {
            const interval = mapTwelveDataInterval(timeframe) ?? '4h';
            const startDate = range?.startTimeSec
                ? `&start_date=${encodeURIComponent(new Date(range.startTimeSec * 1000).toISOString().slice(0, 10))}`
                : '';
            const endDate = range?.endTimeSec
                ? `&end_date=${encodeURIComponent(new Date(range.endTimeSec * 1000).toISOString().slice(0, 10))}`
                : '';
            const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(inst.twelveDataSymbol)}&interval=${interval}&outputsize=${Math.min(limit, 500)}${startDate}${endDate}&apikey=${encodeURIComponent(creds.twelveDataApiKey)}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
            const data = (await res.json());
            if (data.status !== 'error' && Array.isArray(data.values) && data.values.length > 0) {
                const bars = data.values
                    .map((v) => ({
                    time: Math.floor(new Date(v.datetime).getTime() / 1000),
                    open: Number(v.open),
                    high: Number(v.high),
                    low: Number(v.low),
                    close: Number(v.close),
                    volume: Number(v.volume || 0),
                }))
                    .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.close))
                    .sort((a, b) => a.time - b.time);
                const result = {
                    symbol: inst.symbol,
                    timeframe: mapTwelveDataInterval(timeframe) ? timeframe : '4h',
                    currency: 'INR',
                    status: 'LIVE',
                    bars,
                    source: 'Twelve Data API',
                    licenseScope: 'COMMERCIAL_PAID_KEY',
                    attribution: 'Historical OHLCV via Twelve Data API',
                    supportedTimeframes: TWELVEDATA_TIMEFRAMES,
                    marketSession: getMarketSessionInfo(inst.market),
                    lastUpdated: new Date().toISOString(),
                    historicalCoverage: {
                        earliestTimestamp: bars[0]?.time ?? null,
                        latestTimestamp: bars[bars.length - 1]?.time ?? null,
                        barsCount: bars.length,
                        hasMoreHistory: bars.length >= Math.min(limit, 500),
                        coverageNote: bars.length > 0
                            ? `Loaded ${bars.length} Twelve Data candles.`
                            : 'No bars returned.',
                    },
                };
                indiaCandleCache.set(cacheKey, { value: result, expiresAt: now + 30000 });
                return result;
            }
        }
        catch {
            // Fall through
        }
    }
    if (creds.alphaVantageApiKey && inst.alphaVantageSymbol && ALPHAVANTAGE_TIMEFRAMES.includes(timeframe)) {
        try {
            const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(inst.alphaVantageSymbol)}&outputsize=compact&apikey=${encodeURIComponent(creds.alphaVantageApiKey)}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
            const data = (await res.json());
            const series = data['Time Series (Daily)'];
            if (series) {
                const bars = Object.entries(series)
                    .map(([dateStr, v]) => ({
                    time: Math.floor(new Date(`${dateStr}T09:15:00+05:30`).getTime() / 1000),
                    open: Number(v['1. open']),
                    high: Number(v['2. high']),
                    low: Number(v['3. low']),
                    close: Number(v['4. close']),
                    volume: Number(v['5. volume']),
                }))
                    .sort((a, b) => a.time - b.time)
                    .slice(-limit);
                const result = {
                    symbol: inst.symbol,
                    timeframe,
                    currency: 'INR',
                    status: 'LIVE',
                    bars,
                    source: 'Alpha Vantage API',
                    licenseScope: 'PERSONAL_BYOK_ONLY',
                    attribution: 'Daily OHLCV via Alpha Vantage API',
                    supportedTimeframes: ALPHAVANTAGE_TIMEFRAMES,
                    marketSession: getMarketSessionInfo(inst.market),
                    lastUpdated: new Date().toISOString(),
                    historicalCoverage: {
                        earliestTimestamp: bars[0]?.time ?? null,
                        latestTimestamp: bars[bars.length - 1]?.time ?? null,
                        barsCount: bars.length,
                        hasMoreHistory: false,
                        coverageNote: `Loaded ${bars.length} Alpha Vantage daily candles.`,
                    },
                };
                indiaCandleCache.set(cacheKey, { value: result, expiresAt: now + 60000 });
                return result;
            }
        }
        catch {
            // Fall through
        }
    }
    const hasAnyKey = Boolean(creds.twelveDataApiKey ||
        creds.upstoxAccessToken ||
        creds.alphaVantageApiKey ||
        (config.providers.dhanClientId && config.providers.dhanAccessToken) ||
        (config.providers.angelOneApiKey && config.providers.angelOneJwtToken) ||
        (config.providers.kiteApiKey && config.providers.kiteAccessToken));
    return {
        symbol: inst.symbol,
        timeframe,
        currency: 'INR',
        status: hasAnyKey ? 'UPSTREAM_UNAVAILABLE' : 'UNCONFIGURED_LICENSED_FEED',
        bars: [],
        source: hasAnyKey ? 'Configured Indian Market Provider' : 'No Licensed Indian Feed Connected',
        licenseScope: 'UNCONFIGURED',
        attribution: 'Authorized NSE/BSE market data connection required',
        supportedTimeframes: getIndiaSupportedTimeframes(creds),
        marketSession: getMarketSessionInfo(inst.market),
        lastUpdated: new Date().toISOString(),
        message: hasAnyKey
            ? 'No historical OHLCV bars returned by your configured Indian provider for this timeframe/symbol.'
            : 'Real NSE/BSE & Index charts require connecting an authorized Twelve Data, Alpha Vantage, or personal Upstox key in Data Connections. TradePilot refuses to display synthetic or scraped charts.',
    };
}
