import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { analyzeMarketData } from '../analytics/aiAnalyzer.js';
import { computeIndicatorBundle } from '../analytics/indicators.js';
import { findInstrument, getFullCatalog } from '../providers/catalog.js';
import { ensureDeltaCryptoCatalogLoaded } from '../providers/deltaProvider.js';
import { DATA_LICENSING_REGISTRY } from '../providers/licensing.js';
import { getCandlesForSymbol, getOrderBookForSymbol, getProviderHealthSnapshot, getQuoteForSymbol, getQuotesForMarket, getUserProviderCredentials, searchCatalogInstruments, } from '../providers/marketService.js';
import { rangePresetToSeconds, timeframeToSeconds } from '../providers/types.js';
import { db } from '../db.js';
import { authenticateUser, checkAnalysisAccess } from '../middleware/rbac.js';
import { evaluateAlertsForQuotes } from '../services/alertEngine.js';
import { AnalysisQuotaError, finalizeAnalysisCredit, getSubscriptionSnapshot, releaseAnalysisCreditOnFailure, reserveAnalysisCredit, } from '../services/subscriptions.js';
export const marketsRouter = Router();
const timeframeSchema = z
    .enum(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'])
    .default('1h');
const marketFilterSchema = z
    .enum(['CRYPTO', 'NSE_STOCK', 'BSE_STOCK', 'INDIA_INDEX'])
    .optional();
marketsRouter.get('/catalog', async (_req, res) => {
    await ensureDeltaCryptoCatalogLoaded().catch(() => { });
    res.json({ instruments: getFullCatalog() });
});
marketsRouter.get('/search', async (req, res) => {
    await ensureDeltaCryptoCatalogLoaded().catch(() => { });
    const query = String(req.query.q || '');
    const marketParsed = marketFilterSchema.safeParse(req.query.market);
    const market = marketParsed.success ? marketParsed.data : undefined;
    const results = searchCatalogInstruments(query, market);
    res.json({ query, count: results.length, instruments: results });
});
marketsRouter.get('/health', (_req, res) => {
    res.json(getProviderHealthSnapshot());
});
marketsRouter.get('/licensing', (_req, res) => {
    res.json({
        policies: DATA_LICENSING_REGISTRY,
        platformRules: {
            scrapingDisabled: true,
            syntheticPricesDisabled: true,
            automaticLiveExecutionDisabled: true,
            mode: 'ANALYSIS_ALERTS_AND_PAPER_TRADING_ONLY',
        },
    });
});
marketsRouter.get('/quotes', async (req, res) => {
    const parsed = marketFilterSchema.safeParse(req.query.market);
    if (!parsed.success) {
        res.status(400).json({ error: 'Invalid market category filter.' });
        return;
    }
    const quotes = await getQuotesForMarket(parsed.data, req.user?.userId);
    evaluateAlertsForQuotes(quotes);
    res.json({ quotes });
});
marketsRouter.get('/quote/:symbol', async (req, res) => {
    const quote = await getQuoteForSymbol(String(req.params.symbol), req.user?.userId);
    if (!quote) {
        res.status(404).json({ error: 'Instrument not found in verified catalog.' });
        return;
    }
    evaluateAlertsForQuotes([quote]);
    res.json({ quote });
});
const rangePresetSchema = z
    .enum(['1D', '1W', '1M', '3M', '6M', '1Y', '2Y', '3Y', '5Y', 'ALL', 'MAX'])
    .optional();
marketsRouter.get('/candles/:symbol', async (req, res) => {
    const tfParsed = timeframeSchema.safeParse(req.query.timeframe || '1h');
    if (!tfParsed.success) {
        res.status(400).json({ error: 'Unsupported timeframe.' });
        return;
    }
    const rangeParsed = rangePresetSchema.safeParse(req.query.range);
    const normalizedRange = rangeParsed.success && rangeParsed.data
        ? rangeParsed.data === 'MAX'
            ? 'ALL'
            : rangeParsed.data
        : undefined;
    const beforeTimeRaw = Number(req.query.beforeTime);
    const beforeTimeSec = Number.isFinite(beforeTimeRaw) && beforeTimeRaw > 0 ? Math.floor(beforeTimeRaw) : undefined;
    const reqLimit = Number(req.query.limit || 0);
    let startTimeSec;
    let endTimeSec = beforeTimeSec;
    let computedLimit = Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(reqLimit, 50000) : 500;
    if (normalizedRange && !beforeTimeSec) {
        const spanSec = rangePresetToSeconds(normalizedRange);
        const nowSec = Math.floor(Date.now() / 1000);
        startTimeSec = nowSec - spanSec;
        const tfSec = timeframeToSeconds(tfParsed.data);
        computedLimit = Math.min(50000, Math.max(120, Math.ceil(spanSec / tfSec) + 20));
    }
    const data = await getCandlesForSymbol(String(req.params.symbol), tfParsed.data, computedLimit, req.user?.userId, startTimeSec || endTimeSec || normalizedRange
        ? { startTimeSec, endTimeSec, rangePreset: normalizedRange }
        : undefined);
    if (!data) {
        res.status(404).json({ error: 'Instrument not found in verified catalog.' });
        return;
    }
    res.json(data);
});
marketsRouter.get('/orderbook/:symbol', async (req, res) => {
    const book = await getOrderBookForSymbol(String(req.params.symbol));
    if (!book) {
        res.status(404).json({ error: 'Instrument not found.' });
        return;
    }
    res.json(book);
});
marketsRouter.get('/indicators/:symbol', async (req, res) => {
    const tfParsed = timeframeSchema.safeParse(req.query.timeframe || '1h');
    if (!tfParsed.success) {
        res.status(400).json({ error: 'Unsupported timeframe.' });
        return;
    }
    const candles = await getCandlesForSymbol(String(req.params.symbol), tfParsed.data, 250, req.user?.userId);
    if (!candles) {
        res.status(404).json({ error: 'Instrument not found.' });
        return;
    }
    if (candles.status !== 'LIVE' || candles.bars.length === 0) {
        res.status(200).json({
            symbol: candles.symbol,
            timeframe: candles.timeframe,
            status: candles.status,
            message: candles.message,
            bundle: null,
        });
        return;
    }
    const bundle = computeIndicatorBundle(candles.bars);
    res.json({
        symbol: candles.symbol,
        timeframe: candles.timeframe,
        status: 'LIVE',
        source: candles.source,
        bundle,
    });
});
function recordAiAnalysisEvent(params) {
    try {
        db.prepare(`INSERT INTO ai_analysis_events (id, user_id, symbol, timeframe, outcome, error_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(crypto.randomUUID(), params.userId, params.symbol, params.timeframe, params.outcome, params.errorCode ?? null, new Date().toISOString());
    }
    catch {
        // Non-fatal telemetry write
    }
}
const inFlightAnalyzeByKey = new Map();
marketsRouter.post('/analyze/:symbol', authenticateUser, checkAnalysisAccess, async (req, res) => {
    const userId = req.user.userId;
    await ensureDeltaCryptoCatalogLoaded().catch(() => { });
    const inst = findInstrument(String(req.params.symbol));
    if (!inst) {
        res.status(404).json({ error: 'Instrument not found.' });
        return;
    }
    const tfParsed = timeframeSchema.safeParse(req.body?.timeframe || req.query.timeframe || '1h');
    if (!tfParsed.success) {
        res.status(400).json({ error: 'Unsupported timeframe.' });
        return;
    }
    // Fetch maximum reliable historical OHLCV window covering the most recent 6-10 months (300 days)
    const nowSec = Math.floor(Date.now() / 1000);
    const tenMonthsStartSec = nowSec - 300 * 86400;
    const candles = await getCandlesForSymbol(inst.symbol, tfParsed.data, 50000, userId, {
        startTimeSec: tenMonthsStartSec,
        endTimeSec: nowSec,
        rangePreset: '1Y',
        forceFresh: true,
    });
    if (!candles || candles.status !== 'LIVE' || candles.bars.length < 30) {
        recordAiAnalysisEvent({
            userId,
            symbol: inst.symbol,
            timeframe: tfParsed.data,
            outcome: 'FAILED',
            errorCode: candles?.status || 'INSUFFICIENT_BARS',
        });
        res.status(422).json({
            error: candles?.message ||
                'Insufficient real historical OHLCV bars to perform quantitative analysis. Connect a licensed feed first. No analysis credit was deducted.',
            status: candles?.status || 'UNCONFIGURED_LICENSED_FEED',
            creditDeducted: false,
            subscription: getSubscriptionSnapshot(userId),
        });
        return;
    }
    const rawRequestId = (typeof req.body?.requestId === 'string' && req.body.requestId.trim()) ||
        req.header('x-idempotency-key')?.trim() ||
        crypto.randomUUID();
    const idempotencyKey = rawRequestId.slice(0, 128);
    let reservation;
    try {
        reservation = reserveAnalysisCredit({
            userId,
            symbol: inst.symbol,
            timeframe: tfParsed.data,
            idempotencyKey,
        });
    }
    catch (err) {
        if (err instanceof AnalysisQuotaError) {
            res.status(err.statusCode).json({
                error: err.message,
                code: err.code,
                creditDeducted: false,
                subscription: getSubscriptionSnapshot(userId),
            });
            return;
        }
        throw err;
    }
    try {
        // Explicitly fetch 1 lower timeframe + 1 higher timeframe supported by the provider
        const orderedTfs = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'];
        const curIdx = orderedTfs.indexOf(tfParsed.data);
        const lowerTf = [...orderedTfs.slice(0, Math.max(0, curIdx))]
            .reverse()
            .find((t) => candles.supportedTimeframes.includes(t));
        const higherTf = orderedTfs
            .slice(curIdx + 1)
            .find((t) => candles.supportedTimeframes.includes(t));
        const extraTfs = [lowerTf, higherTf].filter((t) => Boolean(t));
        const supportingCandlesList = await Promise.all(extraTfs.map((tf) => getCandlesForSymbol(inst.symbol, tf, 150, userId)));
        const userCreds = getUserProviderCredentials(userId);
        const lastBar = candles.bars[candles.bars.length - 1];
        const dedupeKey = `${inst.symbol}:${tfParsed.data}:${candles.bars.length}:${lastBar?.time ?? 0}:${lastBar?.close ?? 0}:${Boolean(userCreds.geminiApiKey)}`;
        let analysisPromise = inFlightAnalyzeByKey.get(dedupeKey);
        if (!analysisPromise) {
            analysisPromise = analyzeMarketData({
                instrument: inst,
                timeframe: tfParsed.data,
                primaryCandles: candles,
                supportingCandlesList: supportingCandlesList.filter((c) => c !== null),
                geminiApiKey: userCreds.geminiApiKey,
            });
            inFlightAnalyzeByKey.set(dedupeKey, analysisPromise);
            analysisPromise.finally(() => {
                if (inFlightAnalyzeByKey.get(dedupeKey) === analysisPromise) {
                    inFlightAnalyzeByKey.delete(dedupeKey);
                }
            });
        }
        const analysis = await analysisPromise;
        let creditDeducted = false;
        if (!reservation.alreadyCompleted) {
            if (!analysis.dataQuality.valid) {
                releaseAnalysisCreditOnFailure(userId, reservation.ledgerId);
                recordAiAnalysisEvent({
                    userId,
                    symbol: inst.symbol,
                    timeframe: tfParsed.data,
                    outcome: 'FAILED',
                    errorCode: 'STALE_OR_INVALID_DATA',
                });
                creditDeducted = false;
            }
            else {
                finalizeAnalysisCredit(userId, reservation.ledgerId);
                recordAiAnalysisEvent({
                    userId,
                    symbol: inst.symbol,
                    timeframe: tfParsed.data,
                    outcome: 'SUCCESS',
                });
                creditDeducted = reservation.chargeType !== 'ADMIN_UNLIMITED';
            }
        }
        res.json({
            analysis,
            dataSource: candles.source,
            attribution: candles.attribution,
            creditDeducted,
            unlimitedAdmin: reservation.chargeType === 'ADMIN_UNLIMITED',
            duplicatePrevented: reservation.alreadyCompleted,
            chargeType: reservation.chargeType,
            subscription: getSubscriptionSnapshot(userId),
        });
    }
    catch (err) {
        if (!reservation.alreadyCompleted) {
            releaseAnalysisCreditOnFailure(userId, reservation.ledgerId);
        }
        recordAiAnalysisEvent({
            userId,
            symbol: inst.symbol,
            timeframe: tfParsed.data,
            outcome: 'FAILED',
            errorCode: 'ANALYSIS_EXECUTION_ERROR',
        });
        res.status(500).json({
            error: err instanceof Error
                ? `${err.message} (No analysis credit was deducted.)`
                : 'AI analysis failed. No analysis credit was deducted.',
            creditDeducted: false,
            subscription: getSubscriptionSnapshot(userId),
        });
    }
});
marketsRouter.get('/scanner', async (req, res) => {
    const tfParsed = timeframeSchema.safeParse(req.query.timeframe || '1h');
    if (!tfParsed.success) {
        res.status(400).json({ error: 'Unsupported timeframe.' });
        return;
    }
    const tf = tfParsed.data;
    const quotes = await getQuotesForMarket(undefined, req.user?.userId);
    const liveQuotes = quotes.filter((q) => q.status === 'LIVE' && q.price !== null);
    const scanned = await Promise.all(liveQuotes.map(async (q) => {
        const candles = await getCandlesForSymbol(q.symbol, tf, 120, req.user?.userId);
        if (!candles || candles.status !== 'LIVE' || candles.bars.length < 30) {
            return {
                symbol: q.symbol,
                displayName: q.displayName,
                market: q.market,
                exchange: q.exchange,
                currency: q.currency,
                price: q.price,
                changePercent: q.changePercent,
                volume24h: q.volume24h,
                rsi14: null,
                ema9: null,
                ema21: null,
                trendBias: 'NEUTRAL',
                source: q.source,
            };
        }
        const bundle = computeIndicatorBundle(candles.bars);
        const { ema9, ema21, rsi14 } = bundle.summary;
        const trendBias = ema9 !== null && ema21 !== null
            ? ema9 > ema21
                ? 'BULLISH'
                : 'BEARISH'
            : 'NEUTRAL';
        return {
            symbol: q.symbol,
            displayName: q.displayName,
            market: q.market,
            exchange: q.exchange,
            currency: q.currency,
            price: q.price,
            changePercent: q.changePercent,
            volume24h: q.volume24h,
            rsi14,
            ema9,
            ema21,
            trendBias,
            source: q.source,
        };
    }));
    res.json({
        timeframe: tf,
        scannedCount: scanned.length,
        unconfiguredCount: quotes.length - liveQuotes.length,
        rows: scanned,
    });
});
