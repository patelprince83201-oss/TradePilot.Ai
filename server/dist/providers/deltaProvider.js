import https from 'node:https';
import { config } from '../config.js';
import { db } from '../db.js';
import { upsertDynamicCryptoInstruments } from './catalog.js';
import { parseRetryAfterMs, providerHealth } from './adapters/baseAdapter.js';
import { getMarketSessionInfo, timeframeToSeconds, } from './types.js';
export const DELTA_REST_BASE = 'https://api.india.delta.exchange';
export const DELTA_WS_URL = 'wss://socket.india.delta.exchange';
export const DELTA_NATIVE_TIMEFRAMES = [
    '1m',
    '3m',
    '5m',
    '15m',
    '30m',
    '1h',
    '2h',
    '4h',
];
export const DELTA_SUPPORTED_TIMEFRAMES = [...DELTA_NATIVE_TIMEFRAMES];
const ULTRA_HIGH_FREQ_TIMEFRAMES = new Set(['1m', '3m', '5m']);
const DELTA_BATCH_BARS = 2000;
const MAX_FULL_RANGE_BARS = 50000;
const MAX_ULTRA_HIGHFREQ_INITIAL_BARS = 24000;
const MAX_PAGINATION_BATCH_BARS = 12000;
const MAX_BATCHES_PER_REQUEST = 24;
const BATCH_POOL_CONCURRENCY = 4;
const ONE_YEAR_SEC = 365 * 86400;
const TAIL_SYNC_STALE_SEC = 12;
const activeOneYearWarmers = new Set();
providerHealth.register({
    id: 'delta_exchange',
    name: 'Delta Exchange India Market Data API',
    markets: ['CRYPTO'],
    configured: true,
    commercialDisplayAllowed: config.licensing.commercialCryptoLicensed,
    licenseNotice: 'Authoritative Delta Exchange India REST v2 & WebSocket public market data (tickers, OHLCV candles, L2 order book). Commercial SaaS redistribution requires a formal Delta Exchange agreement.',
});
let deltaTickersCache = null;
let inFlightTickersFetch = null;
let lastCatalogSyncAt = 0;
const inFlightRequests = new Map();
const orderBookCache = new Map();
const inFlightOrderBookFetches = new Map();
function registerTickersIntoCatalog(bySymbol) {
    const discovered = [];
    for (const row of bySymbol.values()) {
        const rawSym = String(row.symbol || '').trim().toUpperCase();
        if (!rawSym.endsWith('USD') || rawSym.length <= 3)
            continue;
        if (row.contract_type && row.contract_type !== 'perpetual_futures')
            continue;
        const baseAsset = (row.underlying_asset_symbol || rawSym.slice(0, -3)).trim().toUpperCase();
        if (!baseAsset)
            continue;
        const appSymbol = `${baseAsset}USDT`;
        const cleanName = (row.description || baseAsset)
            .replace(/\s*Perpetual\s*/i, '')
            .replace(/\s*Futures\s*/i, '')
            .trim();
        const parsedTick = Number(row.tick_size);
        const tickSize = Number.isFinite(parsedTick) && parsedTick > 0 ? parsedTick : 0.0001;
        const turnover = Number(row.turnover_usd || 0);
        discovered.push({
            symbol: appSymbol,
            displayName: `${cleanName || baseAsset} / USD (Delta)`,
            market: 'CRYPTO',
            exchange: 'DELTA',
            baseAsset,
            quoteCurrency: 'USD',
            deltaSymbol: rawSym,
            deltaProductId: row.product_id,
            tickSize,
            sector: 'Delta Perpetual',
            _turnover: Number.isFinite(turnover) ? turnover : 0,
        });
    }
    discovered.sort((a, b) => (b._turnover || 0) - (a._turnover || 0));
    upsertDynamicCryptoInstruments(discovered.map(({ _turnover: _t, ...inst }) => inst));
    lastCatalogSyncAt = Date.now();
}
async function getDeltaTickersMap() {
    const nowMs = Date.now();
    if (deltaTickersCache && deltaTickersCache.expiresAt > nowMs) {
        providerHealth.recordCacheHit('delta_exchange');
        return deltaTickersCache.bySymbol;
    }
    if (inFlightTickersFetch) {
        return inFlightTickersFetch;
    }
    inFlightTickersFetch = (async () => {
        try {
            const resp = await deltaGetJson('/v2/tickers?contract_types=perpetual_futures&states=live', 8000);
            const bySymbol = new Map();
            for (const row of resp?.result || []) {
                if (row?.symbol)
                    bySymbol.set(row.symbol, row);
            }
            deltaTickersCache = { bySymbol, expiresAt: Date.now() + 3500 };
            registerTickersIntoCatalog(bySymbol);
            return bySymbol;
        }
        finally {
            inFlightTickersFetch = null;
        }
    })();
    return inFlightTickersFetch;
}
export async function ensureDeltaCryptoCatalogLoaded() {
    if (Date.now() - lastCatalogSyncAt < 300_000 && deltaTickersCache) {
        return;
    }
    await getDeltaTickersMap();
}
/**
 * IPv4-first HTTPS JSON helper with Delta-compatible User-Agent, timeout, and providerHealth metrics.
 */
async function deltaGetJson(pathAndQuery, timeoutMs = 10000) {
    if (providerHealth.isInBackoff('delta_exchange')) {
        throw new Error('Delta Exchange API is temporarily in rate-limit backoff cooldown.');
    }
    const startMs = performance.now();
    const url = `${DELTA_REST_BASE}${pathAndQuery}`;
    return new Promise((resolve, reject) => {
        const req = https.get(url, {
            agent: false,
            family: 4,
            timeout: timeoutMs,
            headers: {
                Accept: 'application/json',
                'User-Agent': 'Mozilla/5.0 (compatible; TradePilot/1.0)',
            },
        }, (res) => {
            let raw = '';
            res.on('data', (chunk) => {
                raw += chunk;
            });
            res.on('end', () => {
                const status = res.statusCode || 500;
                if (status < 200 || status >= 300) {
                    const msg = `HTTP ${status} from Delta Exchange (${pathAndQuery.split('?')[0]})`;
                    const retryAfterMs = status === 429 ? parseRetryAfterMs(res.headers['retry-after']) : undefined;
                    providerHealth.recordError('delta_exchange', msg, status, retryAfterMs);
                    reject(new Error(msg));
                    return;
                }
                try {
                    const parsed = JSON.parse(raw);
                    providerHealth.recordSuccess('delta_exchange', performance.now() - startMs);
                    resolve(parsed);
                }
                catch {
                    const msg = 'Invalid JSON payload from Delta Exchange API.';
                    providerHealth.recordError('delta_exchange', msg);
                    reject(new Error(msg));
                }
            });
        });
        req.on('timeout', () => {
            req.destroy(new Error(`Delta Exchange request timed out (${timeoutMs}ms)`));
        });
        req.on('error', (err) => {
            providerHealth.recordError('delta_exchange', err.message || 'Delta Exchange network error');
            reject(err);
        });
    });
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
/**
 * Strictly validates OHLCV bars, deduplicates timestamps, enforces ascending order,
 * and counts missing-interval gaps without ever fabricating missing bars.
 */
export function validateAndSanitizeBars(rawRows, timeframe) {
    const byTime = new Map();
    let rejectedCount = 0;
    let duplicateCount = 0;
    for (const row of rawRows) {
        const time = Math.floor(Number(row.time));
        const open = Number(row.open);
        const high = Number(row.high);
        const low = Number(row.low);
        const close = Number(row.close);
        const volume = row.volume === undefined ? 0 : Number(row.volume);
        const validNumbers = Number.isFinite(time) &&
            time > 0 &&
            Number.isFinite(open) &&
            open > 0 &&
            Number.isFinite(high) &&
            high > 0 &&
            Number.isFinite(low) &&
            low > 0 &&
            Number.isFinite(close) &&
            close > 0 &&
            Number.isFinite(volume) &&
            volume >= 0;
        if (!validNumbers || high < Math.max(open, close) || low > Math.min(open, close) || low > high) {
            rejectedCount += 1;
            continue;
        }
        if (byTime.has(time)) {
            duplicateCount += 1;
        }
        byTime.set(time, { time, open, high, low, close, volume });
    }
    const bars = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    let gapCount = 0;
    if (bars.length > 1) {
        const tfSec = timeframeToSeconds(timeframe);
        for (let i = 1; i < bars.length; i++) {
            if (bars[i].time - bars[i - 1].time > tfSec * 1.1) {
                gapCount += 1;
            }
        }
    }
    return { bars, rejectedCount, duplicateCount, gapCount };
}
/**
 * Accurately aggregates verified chronological 1d OHLCV bars into UTC calendar-month candles.
 * Excludes an incomplete leading partial listing month (earliest day > UTC day 3)
 * so every historical monthly candle represents genuine full-month price action.
 */
export function aggregateDailyToMonthly(dailyBars) {
    if (dailyBars.length === 0)
        return [];
    const sorted = [...dailyBars].sort((a, b) => a.time - b.time);
    const buckets = new Map();
    for (const bar of sorted) {
        const d = new Date(bar.time * 1000);
        const monthStartSec = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
        let list = buckets.get(monthStartSec);
        if (!list) {
            list = [];
            buckets.set(monthStartSec, list);
        }
        list.push(bar);
    }
    const sortedMonths = Array.from(buckets.entries()).sort((a, b) => a[0] - b[0]);
    const monthlyBars = [];
    for (let idx = 0; idx < sortedMonths.length; idx++) {
        const [monthStartSec, group] = sortedMonths[idx];
        // Skip leading listing stub if month starts late (e.g. Dec 29) and more than 1 month exists
        if (idx === 0 && sortedMonths.length > 1) {
            const firstDayOfMonth = new Date(group[0].time * 1000).getUTCDate();
            if (firstDayOfMonth > 3) {
                continue;
            }
        }
        let high = -Infinity;
        let low = Infinity;
        let volume = 0;
        for (const b of group) {
            if (b.high > high)
                high = b.high;
            if (b.low < low)
                low = b.low;
            volume += b.volume;
        }
        monthlyBars.push({
            time: monthStartSec,
            open: group[0].open,
            high,
            low,
            close: group[group.length - 1].close,
            volume,
        });
    }
    return monthlyBars;
}
// ============================================================
// SQLite Historical Candle Repository (symbol, timeframe, timestamp)
// ============================================================
function getCoverageRecord(symbol, timeframe) {
    const row = db
        .prepare(`SELECT symbol, timeframe, earliest_cached_ts, latest_cached_ts,
              exchange_earliest_reached, exchange_earliest_ts, last_synced_at
       FROM market_candle_coverage
       WHERE symbol = ? AND timeframe = ?`)
        .get(symbol, timeframe);
    return row || null;
}
function saveCoverageRecord(cov) {
    db.prepare(`INSERT INTO market_candle_coverage
       (symbol, timeframe, earliest_cached_ts, latest_cached_ts, exchange_earliest_reached, exchange_earliest_ts, last_synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(symbol, timeframe) DO UPDATE SET
       earliest_cached_ts = CASE
         WHEN excluded.earliest_cached_ts IS NULL THEN market_candle_coverage.earliest_cached_ts
         WHEN market_candle_coverage.earliest_cached_ts IS NULL THEN excluded.earliest_cached_ts
         ELSE MIN(market_candle_coverage.earliest_cached_ts, excluded.earliest_cached_ts)
       END,
       latest_cached_ts = CASE
         WHEN excluded.latest_cached_ts IS NULL THEN market_candle_coverage.latest_cached_ts
         WHEN market_candle_coverage.latest_cached_ts IS NULL THEN excluded.latest_cached_ts
         ELSE MAX(market_candle_coverage.latest_cached_ts, excluded.latest_cached_ts)
       END,
       exchange_earliest_reached = MAX(market_candle_coverage.exchange_earliest_reached, excluded.exchange_earliest_reached),
       exchange_earliest_ts = COALESCE(excluded.exchange_earliest_ts, market_candle_coverage.exchange_earliest_ts),
       last_synced_at = MAX(market_candle_coverage.last_synced_at, excluded.last_synced_at)`).run(cov.symbol, cov.timeframe, cov.earliest_cached_ts, cov.latest_cached_ts, cov.exchange_earliest_reached, cov.exchange_earliest_ts, cov.last_synced_at);
}
function upsertCachedBars(symbol, timeframe, bars) {
    if (bars.length === 0)
        return;
    const nowSec = Math.floor(Date.now() / 1000);
    const stmt = db.prepare(`INSERT INTO market_candles (symbol, timeframe, timestamp, open, high, low, close, volume, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'delta_exchange', ?)
     ON CONFLICT(symbol, timeframe, timestamp) DO UPDATE SET
       open = excluded.open,
       high = excluded.high,
       low = excluded.low,
       close = excluded.close,
       volume = excluded.volume,
       updated_at = excluded.updated_at`);
    db.exec('BEGIN IMMEDIATE;');
    try {
        for (const b of bars) {
            stmt.run(symbol, timeframe, b.time, b.open, b.high, b.low, b.close, b.volume, nowSec);
        }
        db.exec('COMMIT;');
    }
    catch (err) {
        db.exec('ROLLBACK;');
        throw err;
    }
}
export function upsertLiveDeltaCandle(symbol, timeframe, bar) {
    const checked = validateAndSanitizeBars([bar], timeframe);
    if (checked.bars.length === 0)
        return;
    const validBar = checked.bars[0];
    upsertCachedBars(symbol, timeframe, [validBar]);
    const existingCov = getCoverageRecord(symbol, timeframe);
    const tfSec = timeframeToSeconds(timeframe);
    const contiguousWithRest = existingCov?.latest_cached_ts !== null &&
        existingCov?.latest_cached_ts !== undefined &&
        validBar.time - existingCov.latest_cached_ts <= tfSec * 2;
    if (contiguousWithRest) {
        saveCoverageRecord({
            symbol,
            timeframe,
            earliest_cached_ts: existingCov?.earliest_cached_ts ?? validBar.time,
            latest_cached_ts: validBar.time,
            exchange_earliest_reached: existingCov?.exchange_earliest_reached ?? 0,
            exchange_earliest_ts: existingCov?.exchange_earliest_ts ?? null,
            last_synced_at: existingCov?.last_synced_at ?? 0,
        });
    }
}
function readCachedBarsRange(symbol, timeframe, startSec, endSec, limit = 1500) {
    let rows;
    if (startSec !== undefined && endSec !== undefined) {
        rows = db
            .prepare(`SELECT timestamp, open, high, low, close, volume
         FROM market_candles
         WHERE symbol = ? AND timeframe = ? AND timestamp >= ? AND timestamp <= ?
         ORDER BY timestamp DESC
         LIMIT ?`)
            .all(symbol, timeframe, startSec, endSec, limit);
    }
    else if (endSec !== undefined) {
        rows = db
            .prepare(`SELECT timestamp, open, high, low, close, volume
         FROM market_candles
         WHERE symbol = ? AND timeframe = ? AND timestamp <= ?
         ORDER BY timestamp DESC
         LIMIT ?`)
            .all(symbol, timeframe, endSec, limit);
    }
    else {
        rows = db
            .prepare(`SELECT timestamp, open, high, low, close, volume
         FROM market_candles
         WHERE symbol = ? AND timeframe = ?
         ORDER BY timestamp DESC
         LIMIT ?`)
            .all(symbol, timeframe, limit);
    }
    return rows
        .map((r) => ({
        time: r.timestamp,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
    }))
        .reverse();
}
// ============================================================
// Delta Exchange Batch REST Fetcher
// ============================================================
async function fetchDeltaCandlesBatch(deltaSymbol, resolution, startSec, endSec) {
    const safeStart = Math.max(1_000_000_000, Math.floor(startSec));
    const safeEnd = Math.max(safeStart + 60, Math.floor(endSec));
    const url = `/v2/history/candles?resolution=${encodeURIComponent(resolution)}` +
        `&symbol=${encodeURIComponent(deltaSymbol)}` +
        `&start=${safeStart}&end=${safeEnd}`;
    const resp = await deltaGetJson(url);
    const rows = Array.isArray(resp?.result) ? resp.result : [];
    return validateAndSanitizeBars(rows, resolution).bars;
}
/**
 * Ensures [targetStartSec, targetEndSec] (or up to maxBars backwards) is populated in SQLite
 * via parallel pooled Delta Exchange REST batches, avoiding duplicate requests and honoring rate limits.
 */
async function syncDeltaHistoryWindow(params) {
    const { inst, timeframe, targetStartSec, targetEndSec, maxBars, maxBatches, forceRecentTail } = params;
    const batchCap = maxBatches ?? MAX_BATCHES_PER_REQUEST;
    const deltaSymbol = inst.deltaSymbol;
    const tfSec = timeframeToSeconds(timeframe);
    const nowSec = Math.floor(Date.now() / 1000);
    let cov = getCoverageRecord(inst.symbol, timeframe);
    let batchesFetched = 0;
    // 1. Reconcile recent live tail when fetching latest data
    const wantsLatest = targetEndSec >= nowSec - tfSec * 2;
    const tailIsStale = forceRecentTail ||
        !cov?.latest_cached_ts ||
        nowSec - cov.last_synced_at >= TAIL_SYNC_STALE_SEC;
    if (wantsLatest && tailIsStale) {
        const tailAnchor = cov?.last_synced_at
            ? Math.min(cov.latest_cached_ts ?? cov.last_synced_at, cov.last_synced_at)
            : cov?.latest_cached_ts;
        const tailStart = tailAnchor
            ? Math.max(tailAnchor - tfSec * 6, targetStartSec ?? tailAnchor - tfSec * 6)
            : Math.max(targetStartSec ?? nowSec - tfSec * Math.min(maxBars, DELTA_BATCH_BARS), nowSec - DELTA_BATCH_BARS * tfSec);
        const tailBars = await fetchDeltaCandlesBatch(deltaSymbol, timeframe, tailStart, Math.max(targetEndSec, nowSec));
        batchesFetched += 1;
        if (tailBars.length > 0) {
            upsertCachedBars(inst.symbol, timeframe, tailBars);
            saveCoverageRecord({
                symbol: inst.symbol,
                timeframe,
                earliest_cached_ts: tailBars[0].time,
                latest_cached_ts: tailBars[tailBars.length - 1].time,
                exchange_earliest_reached: 0,
                exchange_earliest_ts: null,
                last_synced_at: nowSec,
            });
            cov = getCoverageRecord(inst.symbol, timeframe);
        }
    }
    // 2. Determine whether older backward pagination batches are still needed
    const desiredFloorSec = targetStartSec ??
        Math.max(1_400_000_000, targetEndSec - Math.min(maxBars, MAX_FULL_RANGE_BARS) * tfSec);
    let cursorEnd = cov?.earliest_cached_ts !== null && cov?.earliest_cached_ts !== undefined
        ? Math.min(targetEndSec, cov.earliest_cached_ts - 1)
        : targetEndSec;
    if (cov?.exchange_earliest_reached && cov.earliest_cached_ts !== null && desiredFloorSec <= cov.earliest_cached_ts) {
        providerHealth.recordCacheHit('delta_exchange');
        return { batchesFetched, fromCacheOnly: batchesFetched === 0 };
    }
    let existingCount = db
        .prepare(`SELECT COUNT(*) AS cnt FROM market_candles
           WHERE symbol = ? AND timeframe = ? AND timestamp >= ? AND timestamp <= ?`)
        .get(inst.symbol, timeframe, desiredFloorSec, targetEndSec)?.cnt ?? 0;
    while (cursorEnd > desiredFloorSec &&
        existingCount < maxBars &&
        batchesFetched < batchCap &&
        !cov?.exchange_earliest_reached) {
        const batchesBudget = batchCap - batchesFetched;
        const barsBudget = Math.max(1, maxBars - existingCount);
        const waveSize = Math.min(BATCH_POOL_CONCURRENCY, batchesBudget, Math.max(1, Math.ceil(barsBudget / DELTA_BATCH_BARS)));
        const chunks = [];
        let waveCursor = cursorEnd;
        const batchSpanSec = DELTA_BATCH_BARS * tfSec;
        for (let i = 0; i < waveSize && waveCursor > desiredFloorSec; i++) {
            const chunkStart = Math.max(desiredFloorSec - tfSec * 2, waveCursor - batchSpanSec + tfSec);
            chunks.push({ start: chunkStart, end: waveCursor });
            waveCursor = chunkStart - 1;
        }
        if (chunks.length === 0)
            break;
        if (batchesFetched >= BATCH_POOL_CONCURRENCY) {
            await sleep(40);
        }
        const waveResults = await Promise.all(chunks.map((c) => fetchDeltaCandlesBatch(deltaSymbol, timeframe, c.start, c.end)));
        batchesFetched += chunks.length;
        const mergedMap = new Map();
        for (const chunkBars of waveResults) {
            for (const b of chunkBars)
                mergedMap.set(b.time, b);
        }
        const waveBars = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);
        if (waveBars.length === 0) {
            const probeStart = Math.max(1_500_000_000, waveCursor - 180 * 86400);
            if (waveCursor > probeStart && !ULTRA_HIGH_FREQ_TIMEFRAMES.has(timeframe)) {
                const probeBars = await fetchDeltaCandlesBatch(deltaSymbol, timeframe, probeStart, waveCursor);
                batchesFetched += 1;
                if (probeBars.length > 0) {
                    upsertCachedBars(inst.symbol, timeframe, probeBars);
                    saveCoverageRecord({
                        symbol: inst.symbol,
                        timeframe,
                        earliest_cached_ts: probeBars[0].time,
                        latest_cached_ts: probeBars[probeBars.length - 1].time,
                        exchange_earliest_reached: 0,
                        exchange_earliest_ts: null,
                        last_synced_at: nowSec,
                    });
                    cov = getCoverageRecord(inst.symbol, timeframe);
                    cursorEnd = probeBars[0].time - 1;
                    existingCount += probeBars.length;
                    continue;
                }
            }
            saveCoverageRecord({
                symbol: inst.symbol,
                timeframe,
                earliest_cached_ts: cov?.earliest_cached_ts ?? null,
                latest_cached_ts: cov?.latest_cached_ts ?? null,
                exchange_earliest_reached: 1,
                exchange_earliest_ts: cov?.earliest_cached_ts ?? null,
                last_synced_at: nowSec,
            });
            cov = getCoverageRecord(inst.symbol, timeframe);
            break;
        }
        upsertCachedBars(inst.symbol, timeframe, waveBars);
        saveCoverageRecord({
            symbol: inst.symbol,
            timeframe,
            earliest_cached_ts: waveBars[0].time,
            latest_cached_ts: waveBars[waveBars.length - 1].time,
            exchange_earliest_reached: 0,
            exchange_earliest_ts: null,
            last_synced_at: nowSec,
        });
        cov = getCoverageRecord(inst.symbol, timeframe);
        // If an older chunk in the wave returned 0 bars, exchange inception was hit inside this wave
        const oldestWaveEmpty = waveResults[waveResults.length - 1].length === 0;
        const nextCursorEnd = Math.min(waveCursor, waveBars[0].time - 1);
        existingCount += waveBars.length;
        if (oldestWaveEmpty) {
            saveCoverageRecord({
                symbol: inst.symbol,
                timeframe,
                earliest_cached_ts: waveBars[0].time,
                latest_cached_ts: waveBars[waveBars.length - 1].time,
                exchange_earliest_reached: 1,
                exchange_earliest_ts: waveBars[0].time,
                last_synced_at: nowSec,
            });
            break;
        }
        if (nextCursorEnd >= cursorEnd || waveBars[0].time <= desiredFloorSec) {
            break;
        }
        cursorEnd = nextCursorEnd;
    }
    if (batchesFetched === 0) {
        providerHealth.recordCacheHit('delta_exchange');
    }
    return { batchesFetched, fromCacheOnly: batchesFetched === 0 };
}
function warmDeltaOneYearCacheInBackground(inst, timeframe, targetEndSec, targetStartSec) {
    const key = `${inst.symbol}:${timeframe}`;
    if (activeOneYearWarmers.has(key) || !inst.deltaSymbol)
        return;
    activeOneYearWarmers.add(key);
    void (async () => {
        try {
            const tfSec = timeframeToSeconds(timeframe);
            const maxSteps = 20;
            for (let step = 0; step < maxSteps; step++) {
                const cov = getCoverageRecord(inst.symbol, timeframe);
                if (cov?.exchange_earliest_reached)
                    break;
                if (cov?.earliest_cached_ts !== null && cov?.earliest_cached_ts !== undefined && cov.earliest_cached_ts <= targetStartSec + tfSec * 2) {
                    break;
                }
                const res = await syncDeltaHistoryWindow({
                    inst,
                    timeframe,
                    targetStartSec,
                    targetEndSec,
                    maxBars: 24000,
                    maxBatches: 12,
                });
                if (res.batchesFetched === 0)
                    break;
                await sleep(150);
            }
        }
        catch {
            // Non-fatal background cache warmer; interactive scroll-left pagination remains unaffected
        }
        finally {
            activeOneYearWarmers.delete(key);
        }
    })();
}
export async function fetchDeltaQuotes(instruments, fxRate) {
    const nowMs = Date.now();
    const mapped = instruments.filter((i) => Boolean(i.deltaSymbol));
    if (mapped.length === 0)
        return [];
    try {
        const bySymbol = await getDeltaTickersMap();
        return mapped.map((inst) => {
            const t = bySymbol.get(inst.deltaSymbol);
            const price = t ? Number(t.close ?? t.mark_price) : NaN;
            const open = t && t.open !== undefined ? Number(t.open) : NaN;
            const high24h = t && t.high !== undefined ? Number(t.high) : NaN;
            const low24h = t && t.low !== undefined ? Number(t.low) : NaN;
            const vol24h = t && t.volume !== undefined ? Number(t.volume) : NaN;
            const rawMarkPct = t && t.mark_change_24h !== undefined ? Number(t.mark_change_24h) : NaN;
            if (!t || !Number.isFinite(price) || price <= 0) {
                return {
                    symbol: inst.symbol,
                    displayName: inst.displayName,
                    market: inst.market,
                    exchange: 'DELTA',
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
                    source: 'Delta Exchange India',
                    licenseScope: config.licensing.commercialCryptoLicensed
                        ? 'COMMERCIAL_PAID_KEY'
                        : 'PUBLIC_DEV_NON_COMMERCIAL',
                    attribution: 'Market data powered by Delta Exchange',
                    supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
                    marketSession: getMarketSessionInfo('CRYPTO'),
                    timestamp: new Date(nowMs).toISOString(),
                    message: `Delta Exchange ticker unavailable for ${inst.deltaSymbol}.`,
                };
            }
            const validOpen = Number.isFinite(open) && open > 0 ? open : null;
            const change = validOpen !== null ? Number((price - validOpen).toFixed(6)) : null;
            const changePercent = Number.isFinite(rawMarkPct)
                ? Number(rawMarkPct.toFixed(2))
                : validOpen !== null && change !== null
                    ? Number(((change / validOpen) * 100).toFixed(2))
                    : null;
            return {
                symbol: inst.symbol,
                displayName: inst.displayName,
                market: inst.market,
                exchange: 'DELTA',
                currency: 'USD',
                status: 'LIVE',
                price,
                inrPrice: fxRate ? Number((price * fxRate).toFixed(2)) : null,
                open: validOpen,
                high24h: Number.isFinite(high24h) ? high24h : null,
                low24h: Number.isFinite(low24h) ? low24h : null,
                prevClose: validOpen,
                change,
                changePercent,
                volume24h: Number.isFinite(vol24h) ? vol24h : null,
                source: `Delta Exchange (${inst.deltaSymbol})`,
                licenseScope: config.licensing.commercialCryptoLicensed
                    ? 'COMMERCIAL_PAID_KEY'
                    : 'PUBLIC_DEV_NON_COMMERCIAL',
                attribution: 'Real-time perpetual prices powered by Delta Exchange',
                supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
                marketSession: getMarketSessionInfo('CRYPTO'),
                timestamp: new Date(nowMs).toISOString(),
            };
        });
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Delta Exchange ticker feed error';
        return mapped.map((inst) => ({
            symbol: inst.symbol,
            displayName: inst.displayName,
            market: inst.market,
            exchange: 'DELTA',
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
            source: 'Delta Exchange India',
            licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
            attribution: 'Market data powered by Delta Exchange',
            supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
            marketSession: getMarketSessionInfo('CRYPTO'),
            timestamp: new Date(nowMs).toISOString(),
            message: msg,
        }));
    }
}
export async function fetchDeltaOrderBook(inst) {
    const nowIso = new Date().toISOString();
    if (!inst.deltaSymbol) {
        return {
            symbol: inst.symbol,
            status: 'UPSTREAM_UNAVAILABLE',
            bids: [],
            asks: [],
            source: 'Delta Exchange India',
            timestamp: nowIso,
            message: 'No Delta Exchange symbol mapped.',
        };
    }
    const cached = orderBookCache.get(inst.symbol);
    if (cached && cached.expiresAt > Date.now()) {
        providerHealth.recordCacheHit('delta_exchange');
        return cached.value;
    }
    const existing = inFlightOrderBookFetches.get(inst.symbol);
    if (existing) {
        return existing;
    }
    const work = (async () => {
        try {
            const resp = await deltaGetJson(`/v2/l2orderbook/${encodeURIComponent(inst.deltaSymbol)}`, 7000);
            const rawBids = resp?.result?.buy || [];
            const rawAsks = resp?.result?.sell || [];
            const mapLevels = (levels) => {
                let running = 0;
                const out = [];
                for (const lv of levels.slice(0, 20)) {
                    const price = Number(lv.price);
                    const quantity = Number(lv.size ?? lv.depth ?? 0);
                    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
                        continue;
                    }
                    running += quantity;
                    out.push({ price, quantity, total: Number(running.toFixed(4)) });
                }
                return out;
            };
            const snapshot = {
                symbol: inst.symbol,
                status: 'LIVE',
                bids: mapLevels(rawBids),
                asks: mapLevels(rawAsks),
                source: `Delta Exchange L2 (${inst.deltaSymbol})`,
                timestamp: new Date().toISOString(),
            };
            orderBookCache.set(inst.symbol, { value: snapshot, expiresAt: Date.now() + 2500 });
            return snapshot;
        }
        catch (err) {
            return {
                symbol: inst.symbol,
                status: 'UPSTREAM_UNAVAILABLE',
                bids: [],
                asks: [],
                source: 'Delta Exchange India',
                timestamp: new Date().toISOString(),
                message: err instanceof Error ? err.message : 'Unable to fetch Delta Exchange order book.',
            };
        }
        finally {
            inFlightOrderBookFetches.delete(inst.symbol);
        }
    })();
    inFlightOrderBookFetches.set(inst.symbol, work);
    return work;
}
export async function fetchDeltaCandles(inst, timeframe, limit = 500, range) {
    const requestKey = [
        inst.symbol,
        timeframe,
        limit,
        range?.startTimeSec ?? '',
        range?.endTimeSec ?? '',
        range?.rangePreset ?? '',
        range?.forceFresh ? '1' : '0',
    ].join(':');
    const existingPromise = inFlightRequests.get(requestKey);
    if (existingPromise) {
        return existingPromise;
    }
    const work = (async () => {
        const nowSec = Math.floor(Date.now() / 1000);
        const licenseScope = config.licensing.commercialCryptoLicensed
            ? 'COMMERCIAL_PAID_KEY'
            : 'PUBLIC_DEV_NON_COMMERCIAL';
        if (!inst.deltaSymbol) {
            return {
                symbol: inst.symbol,
                timeframe,
                currency: 'USD',
                status: 'UPSTREAM_UNAVAILABLE',
                bars: [],
                tickSize: inst.tickSize,
                source: 'Delta Exchange India',
                licenseScope,
                attribution: 'Market data powered by Delta Exchange',
                supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
                marketSession: getMarketSessionInfo('CRYPTO'),
                lastUpdated: new Date().toISOString(),
                message: `Instrument ${inst.symbol} has no verified Delta Exchange symbol mapping.`,
            };
        }
        try {
            const targetEndSec = range?.endTimeSec ? Math.floor(range.endTimeSec) : nowSec;
            const isPaginationBefore = Boolean(range?.endTimeSec && !range?.rangePreset);
            const isUltraHighFreq = ULTRA_HIGH_FREQ_TIMEFRAMES.has(timeframe);
            const effectiveMaxBars = isPaginationBefore
                ? Math.min(Math.max(limit, 1000), MAX_PAGINATION_BATCH_BARS)
                : range?.rangePreset
                    ? isUltraHighFreq
                        ? MAX_ULTRA_HIGHFREQ_INITIAL_BARS
                        : MAX_FULL_RANGE_BARS
                    : Math.min(Math.max(limit, 120), MAX_FULL_RANGE_BARS);
            const tfSec = timeframeToSeconds(timeframe);
            const requestedStart = range?.startTimeSec;
            const syncStart = requestedStart ?? targetEndSec - effectiveMaxBars * tfSec;
            const { batchesFetched, fromCacheOnly } = await syncDeltaHistoryWindow({
                inst,
                timeframe,
                targetStartSec: syncStart,
                targetEndSec,
                maxBars: effectiveMaxBars,
                forceRecentTail: range?.forceFresh,
            });
            const cachedBars = readCachedBarsRange(inst.symbol, timeframe, isPaginationBefore ? undefined : syncStart, targetEndSec, effectiveMaxBars);
            const sanitized = validateAndSanitizeBars(cachedBars, timeframe);
            const bars = sanitized.bars;
            const cov = getCoverageRecord(inst.symbol, timeframe);
            const earliest = bars[0]?.time ?? null;
            const latest = bars[bars.length - 1]?.time ?? null;
            const hitHighFreqCap = Boolean(!isPaginationBefore &&
                isUltraHighFreq &&
                requestedStart !== undefined &&
                bars.length >= MAX_ULTRA_HIGHFREQ_INITIAL_BARS &&
                earliest !== null &&
                earliest > requestedStart + tfSec * 2);
            if (hitHighFreqCap) {
                const oneYearFloor = Math.min(requestedStart, targetEndSec - ONE_YEAR_SEC);
                warmDeltaOneYearCacheInBackground(inst, timeframe, targetEndSec, oneYearFloor);
            }
            const hitExchangeStart = Boolean(requestedStart !== undefined &&
                !hitHighFreqCap &&
                cov?.exchange_earliest_reached &&
                earliest !== null &&
                earliest > requestedStart + tfSec * 3);
            const partialCoverage = hitHighFreqCap || hitExchangeStart;
            const earliestStr = earliest ? new Date(earliest * 1000).toISOString().slice(0, 10) : 'n/a';
            const latestStr = latest ? new Date(latest * 1000).toISOString().slice(0, 10) : 'n/a';
            let advisory;
            if (hitHighFreqCap) {
                advisory = `Loaded newest ${bars.length.toLocaleString()} ${timeframe} candles (${earliestStr} → ${latestStr}); full 1Y history is caching in the background — scroll left to load older candles.`;
            }
            else if (hitExchangeStart) {
                advisory = `Delta Exchange India history for ${inst.deltaSymbol} starts at ${earliestStr}. Full available history shown.`;
            }
            else if (sanitized.gapCount > 0) {
                advisory = `Detected ${sanitized.gapCount} upstream interval gap(s) in exchange history; missing bars are never fabricated.`;
            }
            const hasMoreHistory = Boolean(!cov?.exchange_earliest_reached ||
                (cov.earliest_cached_ts !== null && earliest !== null && earliest > cov.earliest_cached_ts));
            return {
                symbol: inst.symbol,
                timeframe,
                currency: 'USD',
                status: 'LIVE',
                bars,
                tickSize: inst.tickSize,
                source: `Delta Exchange (${inst.deltaSymbol})`,
                licenseScope,
                attribution: 'Real-time & historical data powered by Delta Exchange',
                supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
                marketSession: getMarketSessionInfo('CRYPTO'),
                lastUpdated: new Date().toISOString(),
                historicalCoverage: {
                    requestedRange: range?.rangePreset,
                    requestedStartSec: requestedStart,
                    earliestTimestamp: earliest,
                    latestTimestamp: latest,
                    barsCount: bars.length,
                    hasMoreHistory,
                    partialCoverage,
                    batchesFetched,
                    fromCacheCount: fromCacheOnly ? bars.length : 0,
                    gapCount: sanitized.gapCount,
                    advisory,
                    coverageNote: bars.length > 0
                        ? `${bars.length.toLocaleString()} ${timeframe} candles (${earliestStr} → ${latestStr})${batchesFetched > 0 ? ` · ${batchesFetched} batch${batchesFetched > 1 ? 'es' : ''}` : ' · cached'}${partialCoverage ? ' · Scroll left for 1Y' : ''}`
                        : 'No historical candles returned by Delta Exchange for this range.',
                },
            };
        }
        catch (err) {
            return {
                symbol: inst.symbol,
                timeframe,
                currency: 'USD',
                status: 'UPSTREAM_UNAVAILABLE',
                bars: [],
                tickSize: inst.tickSize,
                source: 'Delta Exchange India',
                licenseScope,
                attribution: 'Market data powered by Delta Exchange',
                supportedTimeframes: DELTA_SUPPORTED_TIMEFRAMES,
                marketSession: getMarketSessionInfo('CRYPTO'),
                lastUpdated: new Date().toISOString(),
                message: err instanceof Error
                    ? `Delta Exchange market data temporarily unavailable (${err.message}).`
                    : 'Delta Exchange market data temporarily unavailable.',
            };
        }
    })();
    inFlightRequests.set(requestKey, work);
    try {
        return await work;
    }
    finally {
        inFlightRequests.delete(requestKey);
    }
}
export async function reconcileDeltaRecentTail(inst, timeframe) {
    if (!inst.deltaSymbol)
        return [];
    const targetTf = timeframe;
    const tfSec = timeframeToSeconds(targetTf);
    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = nowSec - tfSec * 25;
    const freshBars = await fetchDeltaCandlesBatch(inst.deltaSymbol, targetTf, startSec, nowSec);
    if (freshBars.length > 0) {
        upsertCachedBars(inst.symbol, targetTf, freshBars);
        saveCoverageRecord({
            symbol: inst.symbol,
            timeframe: targetTf,
            earliest_cached_ts: freshBars[0].time,
            latest_cached_ts: freshBars[freshBars.length - 1].time,
            exchange_earliest_reached: 0,
            exchange_earliest_ts: null,
            last_synced_at: nowSec,
        });
    }
    return freshBars;
}
