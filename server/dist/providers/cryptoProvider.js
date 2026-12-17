import { getMarketSessionInfo, timeframeToSeconds, } from './types.js';
import { config } from '../config.js';
import { providerHealth, trackedFetchJson } from './adapters/baseAdapter.js';
import { fetchCoinDcxCandles, fetchCoinDcxQuotes } from './adapters/coindcxAdapter.js';
import { fetchDeltaCandles, fetchDeltaOrderBook, fetchDeltaQuotes, } from './deltaProvider.js';
providerHealth.register({
    id: 'binance_public',
    name: 'Binance Public Data API',
    markets: ['CRYPTO'],
    configured: true,
    commercialDisplayAllowed: config.licensing.commercialCryptoLicensed,
    licenseNotice: 'Public REST/WebSocket spot market data. Commercial SaaS display/redistribution requires Binance Link / institutional license.',
});
providerHealth.register({
    id: 'coinbase_public',
    name: 'Coinbase Exchange Public API',
    markets: ['CRYPTO'],
    configured: true,
    commercialDisplayAllowed: config.licensing.commercialCryptoLicensed,
    licenseNotice: 'Native exchange public ticker & candle fallback. Do not imply Coinbase endorsement or redistribute raw feeds.',
});
providerHealth.register({
    id: 'coingecko',
    name: 'CoinGecko API (FX & Reference)',
    markets: ['CRYPTO'],
    configured: true,
    commercialDisplayAllowed: Boolean(config.providers.coinGeckoApiKey) && config.licensing.commercialCryptoLicensed,
    licenseNotice: 'Keyless API is for evaluation only; commercial display requires paid COINGECKO_API_KEY + prominent attribution.',
});
const BINANCE_TIMEFRAMES = [
    '1m',
    '3m',
    '5m',
    '15m',
    '30m',
    '1h',
    '4h',
];
const COINBASE_TIMEFRAMES = ['1m', '5m', '15m', '1h'];
const BINANCE_BASE = 'https://data-api.binance.vision/api/v3';
const COINBASE_BASE = 'https://api.exchange.coinbase.com';
const tickerCache = new Map();
const candleCache = new Map();
let usdInrCache = null;
async function fetchJsonWithTimeout(url, providerId = 'binance_public', timeoutMs = 8000) {
    return trackedFetchJson(providerId, url, {}, timeoutMs);
}
export async function getUsdToInrRate() {
    const now = Date.now();
    if (usdInrCache && usdInrCache.expiresAt > now) {
        return usdInrCache.value;
    }
    try {
        const fx = await fetchJsonWithTimeout('https://api.frankfurter.app/latest?from=USD&to=INR', 'coingecko', 5000);
        if (fx.rates?.INR && Number.isFinite(fx.rates.INR)) {
            usdInrCache = { value: fx.rates.INR, expiresAt: now + 10 * 60 * 1000 };
            return fx.rates.INR;
        }
    }
    catch {
        // Fallback to CoinGecko USDT/INR real reference
    }
    try {
        const headers = {};
        if (config.providers.coinGeckoApiKey) {
            headers['x-cg-demo-api-key'] = config.providers.coinGeckoApiKey;
        }
        const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=inr', {
            headers,
            signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
            const data = (await res.json());
            if (data.tether?.inr && Number.isFinite(data.tether.inr)) {
                usdInrCache = { value: data.tether.inr, expiresAt: now + 10 * 60 * 1000 };
                return data.tether.inr;
            }
        }
    }
    catch {
        // Return null cleanly; never invent an FX rate
    }
    return null;
}
export async function fetchCryptoQuotesBatch(instruments) {
    const now = Date.now();
    const fxRate = await getUsdToInrRate();
    const deltaInst = instruments.filter((i) => Boolean(i.deltaSymbol));
    const otherInst = instruments.filter((i) => !i.deltaSymbol);
    const deltaQuotes = deltaInst.length > 0 ? await fetchDeltaQuotes(deltaInst, fxRate) : [];
    if (otherInst.length === 0) {
        return deltaQuotes;
    }
    if (config.providers.cryptoPrimaryProvider === 'coindcx') {
        try {
            const dc = await fetchCoinDcxQuotes(otherInst, fxRate);
            return [...deltaQuotes, ...dc];
        }
        catch {
            // Fall back to Binance below
        }
    }
    const missing = otherInst.filter((inst) => {
        const cached = tickerCache.get(inst.symbol);
        if (cached && cached.expiresAt > now) {
            providerHealth.recordCacheHit('binance_public');
            return false;
        }
        return true;
    });
    if (missing.length > 0) {
        const binanceSymbols = missing
            .map((m) => m.binanceSymbol)
            .filter((s) => Boolean(s));
        if (binanceSymbols.length > 0) {
            try {
                const symbolsParam = encodeURIComponent(JSON.stringify(binanceSymbols));
                const rows = await fetchJsonWithTimeout(`${BINANCE_BASE}/ticker/24hr?symbols=${symbolsParam}`, 'binance_public');
                const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
                for (const inst of missing) {
                    const row = inst.binanceSymbol ? bySymbol.get(inst.binanceSymbol) : undefined;
                    if (!row)
                        continue;
                    const price = Number(row.lastPrice);
                    const quote = {
                        symbol: inst.symbol,
                        displayName: inst.displayName,
                        market: inst.market,
                        exchange: 'BINANCE',
                        currency: 'USD',
                        status: 'LIVE',
                        price,
                        inrPrice: fxRate ? Number((price * fxRate).toFixed(2)) : null,
                        open: Number(row.openPrice),
                        high24h: Number(row.highPrice),
                        low24h: Number(row.lowPrice),
                        prevClose: Number(row.prevClosePrice),
                        change: Number(row.priceChange),
                        changePercent: Number(row.priceChangePercent),
                        volume24h: Number(row.volume),
                        source: 'Binance Public Data API (data-api.binance.vision)',
                        licenseScope: config.licensing.commercialCryptoLicensed
                            ? 'COMMERCIAL_PAID_KEY'
                            : 'PUBLIC_DEV_NON_COMMERCIAL',
                        attribution: 'Live spot market data via Binance Public Data API; FX via Frankfurter/CoinGecko',
                        supportedTimeframes: BINANCE_TIMEFRAMES,
                        marketSession: getMarketSessionInfo(inst.market),
                        timestamp: new Date().toISOString(),
                    };
                    tickerCache.set(inst.symbol, { value: quote, expiresAt: now + 3000 });
                }
            }
            catch {
                // Fallback to CoinDCX, then Coinbase
                try {
                    const coindcxRows = await fetchCoinDcxQuotes(missing, fxRate);
                    for (const q of coindcxRows) {
                        if (q.status === 'LIVE')
                            tickerCache.set(q.symbol, { value: q, expiresAt: now + 5000 });
                    }
                }
                catch {
                    await Promise.all(missing.map((inst) => fetchSingleCoinbaseQuote(inst, fxRate)));
                }
            }
        }
    }
    return instruments.map((inst) => {
        const cached = tickerCache.get(inst.symbol);
        if (cached) {
            return cached.value;
        }
        return {
            symbol: inst.symbol,
            displayName: inst.displayName,
            market: inst.market,
            exchange: inst.exchange,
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
            source: 'Binance / Coinbase Public API',
            licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
            attribution: 'Upstream quote temporarily unreachable',
            supportedTimeframes: BINANCE_TIMEFRAMES,
            marketSession: getMarketSessionInfo(inst.market),
            timestamp: new Date().toISOString(),
            message: 'Real-time upstream crypto market feed temporarily unavailable.',
        };
    });
}
async function fetchSingleCoinbaseQuote(inst, fxRate) {
    const product = `${inst.baseAsset}-USD`;
    try {
        const [ticker, stats] = await Promise.all([
            fetchJsonWithTimeout(`${COINBASE_BASE}/products/${product}/ticker`, 'coinbase_public'),
            fetchJsonWithTimeout(`${COINBASE_BASE}/products/${product}/stats`, 'coinbase_public'),
        ]);
        const price = Number(ticker.price);
        const open = Number(stats.open);
        const change = price - open;
        const changePercent = open > 0 ? (change / open) * 100 : 0;
        const quote = {
            symbol: inst.symbol,
            displayName: inst.displayName,
            market: inst.market,
            exchange: 'COINBASE',
            currency: 'USD',
            status: 'LIVE',
            price,
            inrPrice: fxRate ? Number((price * fxRate).toFixed(2)) : null,
            open,
            high24h: Number(stats.high),
            low24h: Number(stats.low),
            prevClose: open,
            change,
            changePercent,
            volume24h: Number(stats.volume || ticker.volume),
            source: 'Coinbase Exchange Public API',
            licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
            attribution: 'Spot market data via Coinbase Exchange Public API',
            supportedTimeframes: COINBASE_TIMEFRAMES,
            marketSession: getMarketSessionInfo(inst.market),
            timestamp: new Date().toISOString(),
        };
        tickerCache.set(inst.symbol, { value: quote, expiresAt: Date.now() + 5000 });
    }
    catch {
        // Leave uncached so caller receives honest UPSTREAM_UNAVAILABLE
    }
}
function mapCoinbaseGranularity(tf) {
    switch (tf) {
        case '1m':
            return 60;
        case '5m':
            return 300;
        case '15m':
            return 900;
        case '1h':
            return 3600;
        default:
            return null;
    }
}
export async function fetchCryptoCandles(inst, timeframe, limit = 300, range) {
    if (inst.deltaSymbol) {
        return fetchDeltaCandles(inst, timeframe, limit, range);
    }
    const safeLimit = Math.min(Math.max(limit, 50), 5000);
    const startMs = range?.startTimeSec ? range.startTimeSec * 1000 : undefined;
    const endMs = range?.endTimeSec ? range.endTimeSec * 1000 : undefined;
    const cacheKey = `${inst.symbol}:${timeframe}:${safeLimit}:${startMs ?? ''}:${endMs ?? ''}:${range?.rangePreset ?? ''}`;
    const now = Date.now();
    const cached = candleCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        providerHealth.recordCacheHit('binance_public');
        return cached.value;
    }
    if (config.providers.cryptoPrimaryProvider === 'coindcx' && !startMs && !endMs && safeLimit <= 1000) {
        const dcRes = await fetchCoinDcxCandles(inst, timeframe, safeLimit);
        if (dcRes.status === 'LIVE')
            return dcRes;
    }
    if (inst.binanceSymbol) {
        try {
            // Paginate backwards cleanly up to 5 batches (max 5,000 bars) when deep history or custom start/end requested
            const maxBatches = safeLimit > 1000 || startMs ? 5 : 1;
            const byTime = new Map();
            let cursorEndMs = endMs ?? Date.now();
            let lastBatchLen = 0;
            for (let page = 0; page < maxBatches; page++) {
                const batchSize = Math.min(1000, Math.max(50, safeLimit - byTime.size));
                const qs = `symbol=${encodeURIComponent(inst.binanceSymbol)}&interval=${timeframe}&limit=${batchSize}&endTime=${cursorEndMs}`;
                const url = page === 0 && !endMs && !startMs
                    ? `${BINANCE_BASE}/klines?symbol=${encodeURIComponent(inst.binanceSymbol)}&interval=${timeframe}&limit=${Math.min(1000, safeLimit)}`
                    : `${BINANCE_BASE}/klines?${qs}`;
                const raw = await fetchJsonWithTimeout(url, 'binance_public');
                lastBatchLen = raw.length;
                if (raw.length === 0)
                    break;
                let earliestBatchMs = Number.MAX_SAFE_INTEGER;
                for (const row of raw) {
                    const tSec = Math.floor(row[0] / 1000);
                    if (row[0] < earliestBatchMs)
                        earliestBatchMs = row[0];
                    if (startMs && row[0] < startMs)
                        continue;
                    byTime.set(tSec, {
                        time: tSec,
                        open: Number(row[1]),
                        high: Number(row[2]),
                        low: Number(row[3]),
                        close: Number(row[4]),
                        volume: Number(row[5]),
                    });
                }
                if (raw.length < batchSize || byTime.size >= safeLimit)
                    break;
                if (startMs && earliestBatchMs <= startMs)
                    break;
                cursorEndMs = earliestBatchMs - 1;
            }
            const bars = Array.from(byTime.values())
                .sort((a, b) => a.time - b.time)
                .slice(-safeLimit);
            const tfSec = timeframeToSeconds(timeframe);
            const earliestTimestamp = bars[0]?.time ?? null;
            const latestTimestamp = bars[bars.length - 1]?.time ?? null;
            const hasMoreHistory = lastBatchLen >= 500 || (startMs !== undefined && earliestTimestamp !== null && earliestTimestamp * 1000 > startMs + tfSec * 1000);
            const ttl = endMs !== undefined
                ? 120_000 // Immutable past pages cache longer cleanly
                : timeframe === '1m'
                    ? 5000
                    : timeframe === '3m' || timeframe === '5m'
                        ? 10000
                        : 25000;
            const result = {
                symbol: inst.symbol,
                timeframe,
                currency: 'USD',
                status: 'LIVE',
                bars,
                source: 'Binance Public Data API (data-api.binance.vision)',
                licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
                attribution: 'Historical & live OHLCV candles via Binance Public Data API',
                supportedTimeframes: BINANCE_TIMEFRAMES,
                marketSession: getMarketSessionInfo(inst.market),
                lastUpdated: new Date().toISOString(),
                historicalCoverage: {
                    requestedRange: range?.rangePreset,
                    earliestTimestamp,
                    latestTimestamp,
                    barsCount: bars.length,
                    hasMoreHistory,
                    coverageNote: bars.length > 0
                        ? `Loaded ${bars.length} real candles (${new Date(bars[0].time * 1000).toISOString().slice(0, 10)} → ${new Date(bars[bars.length - 1].time * 1000).toISOString().slice(0, 10)}).`
                        : 'No historical bars returned.',
                },
            };
            candleCache.set(cacheKey, { value: result, expiresAt: now + ttl });
            return result;
        }
        catch {
            // Fallback to Coinbase Exchange public candles
        }
    }
    try {
        const dcRes = await fetchCoinDcxCandles(inst, timeframe, safeLimit);
        if (dcRes.status === 'LIVE')
            return dcRes;
    }
    catch {
        // Fallback to Coinbase
    }
    try {
        const granularity = mapCoinbaseGranularity(timeframe) ?? 3600;
        const product = `${inst.baseAsset}-USD`;
        const raw = await fetchJsonWithTimeout(`${COINBASE_BASE}/products/${product}/candles?granularity=${granularity}`, 'coinbase_public');
        const bars = raw
            .map((row) => ({
            time: row[0],
            low: row[1],
            high: row[2],
            open: row[3],
            close: row[4],
            volume: row[5],
        }))
            .sort((a, b) => a.time - b.time)
            .slice(-safeLimit);
        const result = {
            symbol: inst.symbol,
            timeframe: mapCoinbaseGranularity(timeframe) ? timeframe : '1h',
            currency: 'USD',
            status: 'LIVE',
            bars,
            source: 'Coinbase Exchange Public API',
            licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
            attribution: 'OHLCV candles via Coinbase Exchange Public API',
            supportedTimeframes: COINBASE_TIMEFRAMES,
            marketSession: getMarketSessionInfo(inst.market),
            lastUpdated: new Date().toISOString(),
        };
        candleCache.set(cacheKey, { value: result, expiresAt: now + 15000 });
        return result;
    }
    catch {
        return {
            symbol: inst.symbol,
            timeframe,
            currency: 'USD',
            status: 'UPSTREAM_UNAVAILABLE',
            bars: [],
            source: 'Binance / Coinbase Public API',
            licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
            attribution: 'Upstream candle feed unavailable',
            supportedTimeframes: BINANCE_TIMEFRAMES,
            marketSession: getMarketSessionInfo(inst.market),
            lastUpdated: new Date().toISOString(),
            message: 'Unable to retrieve real historical candles from Binance or Coinbase.',
        };
    }
}
export async function fetchCryptoOrderBook(inst) {
    if (inst.deltaSymbol) {
        return fetchDeltaOrderBook(inst);
    }
    if (!inst.binanceSymbol) {
        return {
            symbol: inst.symbol,
            status: 'UPSTREAM_UNAVAILABLE',
            bids: [],
            asks: [],
            source: 'Binance Public Data API',
            timestamp: new Date().toISOString(),
            message: 'Order book unavailable for this instrument.',
        };
    }
    try {
        const depth = await fetchJsonWithTimeout(`${BINANCE_BASE}/depth?symbol=${encodeURIComponent(inst.binanceSymbol)}&limit=12`);
        const mapLevels = (levels) => {
            let running = 0;
            return levels.map(([p, q]) => {
                const price = Number(p);
                const quantity = Number(q);
                running += quantity;
                return { price, quantity, total: Number(running.toFixed(6)) };
            });
        };
        return {
            symbol: inst.symbol,
            status: 'LIVE',
            bids: mapLevels(depth.bids),
            asks: mapLevels(depth.asks),
            source: 'Binance Public Data API',
            timestamp: new Date().toISOString(),
        };
    }
    catch {
        return {
            symbol: inst.symbol,
            status: 'UPSTREAM_UNAVAILABLE',
            bids: [],
            asks: [],
            source: 'Binance Public Data API',
            timestamp: new Date().toISOString(),
            message: 'Order book snapshot currently unavailable.',
        };
    }
}
