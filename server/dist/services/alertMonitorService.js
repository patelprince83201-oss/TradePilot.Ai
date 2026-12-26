import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { fetchCryptoQuotesBatch } from '../providers/cryptoProvider.js';
import { ensureDeltaCryptoCatalogLoaded } from '../providers/deltaProvider.js';
import { getQuoteForSymbol } from '../providers/marketService.js';
import { evaluateAlertsForQuotes } from './alertEngine.js';
import { logStructured } from './monitoring.js';
export async function runBackgroundAlertPollCycle(deps = {}) {
    const activeRows = db
        .prepare("SELECT DISTINCT symbol, market, user_id FROM alerts WHERE status = 'active'")
        .all();
    if (activeRows.length === 0)
        return [];
    const ensureCatalog = deps.ensureCatalog ?? (() => ensureDeltaCryptoCatalogLoaded().then(() => { }));
    const fetchCryptoBatch = deps.fetchCryptoBatch ?? fetchCryptoQuotesBatch;
    const fetchSingleQuote = deps.fetchSingleQuote ?? getQuoteForSymbol;
    if (activeRows.some((r) => r.market === 'CRYPTO')) {
        await ensureCatalog().catch(() => { });
    }
    const cryptoBySymbol = new Map();
    const nonCryptoTargets = [];
    for (const row of activeRows) {
        const inst = findInstrument(row.symbol);
        if (inst && inst.market === 'CRYPTO') {
            cryptoBySymbol.set(inst.symbol, inst);
        }
        else if (row.market !== 'CRYPTO') {
            nonCryptoTargets.push({ symbol: row.symbol, userId: row.user_id });
        }
        else {
            // Unlisted / custom symbol fallback via single quote lookup
            nonCryptoTargets.push({ symbol: row.symbol, userId: row.user_id });
        }
    }
    const collectedQuotes = [];
    if (cryptoBySymbol.size > 0) {
        try {
            const cryptoQuotes = await fetchCryptoBatch(Array.from(cryptoBySymbol.values()));
            for (const q of cryptoQuotes) {
                if (q.status === 'LIVE' && q.price !== null) {
                    collectedQuotes.push(q);
                }
            }
        }
        catch (err) {
            logStructured('warn', 'BACKGROUND_ALERT_CRYPTO_POLL_ERROR', {
                message: err instanceof Error ? err.message : 'Crypto batch fetch failed',
            });
        }
    }
    if (nonCryptoTargets.length > 0) {
        const seenNonCrypto = new Set();
        const stockResults = await Promise.all(nonCryptoTargets.map(async (target) => {
            const key = `${target.symbol}:${target.userId}`;
            if (seenNonCrypto.has(key))
                return null;
            seenNonCrypto.add(key);
            try {
                return await fetchSingleQuote(target.symbol, target.userId);
            }
            catch {
                return null;
            }
        }));
        for (const q of stockResults) {
            if (q && q.status === 'LIVE' && q.price !== null) {
                collectedQuotes.push(q);
            }
        }
    }
    if (collectedQuotes.length === 0)
        return [];
    return evaluateAlertsForQuotes(collectedQuotes);
}
export function startBackgroundAlertMonitor(pollIntervalMs = 5000) {
    let polling = false;
    let stopped = false;
    const timer = setInterval(async () => {
        if (stopped || polling)
            return;
        polling = true;
        try {
            await runBackgroundAlertPollCycle();
        }
        catch (err) {
            logStructured('warn', 'BACKGROUND_ALERT_MONITOR_ERROR', {
                message: err instanceof Error ? err.message : 'Monitor cycle failed',
            });
        }
        finally {
            polling = false;
        }
    }, pollIntervalMs);
    timer.unref();
    return () => {
        stopped = true;
        clearInterval(timer);
    };
}
