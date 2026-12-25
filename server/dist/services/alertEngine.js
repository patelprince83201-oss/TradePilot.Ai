import crypto from 'node:crypto';
import { db } from '../db.js';
let onAlertsTriggeredHandler = null;
// Tracks the latest live price observed per symbol for bidirectional crossing detection
const lastObservedPriceBySymbol = new Map();
export function setOnAlertsTriggeredHandler(handler) {
    onAlertsTriggeredHandler = handler;
}
export function getLastObservedPrice(symbol) {
    const val = lastObservedPriceBySymbol.get(symbol);
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
}
export function clearObservedPricesForTests() {
    lastObservedPriceBySymbol.clear();
}
function checkAlertCrossing(params) {
    const { conditionType, threshold, currentPrice, baselinePrice } = params;
    if (conditionType === 'PRICE_ABOVE') {
        return {
            hit: currentPrice >= threshold,
            directionText: 'crossed above',
        };
    }
    if (conditionType === 'PRICE_BELOW') {
        return {
            hit: currentPrice <= threshold,
            directionText: 'dropped below',
        };
    }
    // PRICE_CROSS: trigger when live price crosses threshold from either direction
    if (baselinePrice === null || !Number.isFinite(baselinePrice)) {
        return { hit: false, directionText: 'crossed' };
    }
    if (baselinePrice < threshold && currentPrice >= threshold) {
        return { hit: true, directionText: 'crossed above' };
    }
    if (baselinePrice > threshold && currentPrice <= threshold) {
        return { hit: true, directionText: 'dropped below' };
    }
    return { hit: false, directionText: 'crossed' };
}
export function evaluateAlertsForQuotes(quotes) {
    const entries = [];
    for (const q of quotes) {
        if (q.status === 'LIVE' && q.price !== null && Number.isFinite(q.price)) {
            entries.push({
                symbol: q.symbol,
                price: q.price,
                displayName: q.displayName,
                currency: q.currency,
            });
        }
    }
    return evaluateAlertsForPriceEntries(entries);
}
function evaluateAlertsForPriceEntries(entries) {
    const liveMap = new Map();
    for (const e of entries) {
        if (Number.isFinite(e.price) && e.price > 0) {
            liveMap.set(e.symbol, e);
        }
    }
    if (liveMap.size === 0)
        return [];
    const activeAlerts = db
        .prepare("SELECT id, user_id, symbol, market, condition_type, threshold, reference_price, status, note FROM alerts WHERE status = 'active'")
        .all();
    const triggeredEvents = [];
    const now = new Date().toISOString();
    const markTriggeredStmt = db.prepare("UPDATE alerts SET status = 'triggered', last_triggered_at = ? WHERE id = ? AND status = 'active'");
    const seedRefStmt = db.prepare("UPDATE alerts SET reference_price = ? WHERE id = ? AND status = 'active' AND reference_price IS NULL");
    const insertEventStmt = db.prepare('INSERT INTO alert_events (id, alert_id, user_id, symbol, message, triggered_price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const alert of activeAlerts) {
        const q = liveMap.get(alert.symbol);
        if (!q)
            continue;
        // Prefer reference_price tracked on alert creation/previous tick, falling back to latest observed market tick
        const priorObserved = lastObservedPriceBySymbol.get(alert.symbol);
        const baselinePrice = alert.reference_price !== null && Number.isFinite(alert.reference_price)
            ? alert.reference_price
            : typeof priorObserved === 'number' && Number.isFinite(priorObserved)
                ? priorObserved
                : null;
        if (alert.condition_type === 'PRICE_CROSS' && baselinePrice === null) {
            seedRefStmt.run(q.price, alert.id);
            continue;
        }
        const { hit, directionText } = checkAlertCrossing({
            conditionType: alert.condition_type,
            threshold: alert.threshold,
            currentPrice: q.price,
            baselinePrice,
        });
        if (hit) {
            const upd = markTriggeredStmt.run(now, alert.id);
            if (Number(upd.changes) !== 1) {
                continue;
            }
            const eventId = crypto.randomUUID();
            const msg = `${alert.symbol} ${directionText} ${alert.threshold} (real price: ${q.price} ${q.currency})${alert.note ? ` — ${alert.note}` : ''}`;
            insertEventStmt.run(eventId, alert.id, alert.user_id, alert.symbol, msg, q.price, now);
            triggeredEvents.push({
                id: eventId,
                alertId: alert.id,
                userId: alert.user_id,
                symbol: alert.symbol,
                displayName: q.displayName,
                conditionType: alert.condition_type,
                threshold: alert.threshold,
                currency: q.currency,
                note: alert.note,
                message: msg,
                triggeredPrice: q.price,
                createdAt: now,
            });
        }
        else if (alert.condition_type === 'PRICE_CROSS' &&
            q.price !== alert.threshold &&
            alert.reference_price !== q.price) {
            // Advance stored baseline so even across restarts crossing detection tracks the latest side of threshold
            db.prepare("UPDATE alerts SET reference_price = ? WHERE id = ? AND status = 'active'").run(q.price, alert.id);
        }
    }
    for (const [symbol, q] of liveMap.entries()) {
        lastObservedPriceBySymbol.set(symbol, q.price);
    }
    if (triggeredEvents.length > 0 && onAlertsTriggeredHandler) {
        void Promise.resolve(onAlertsTriggeredHandler(triggeredEvents)).catch(() => {
            // Notification delivery failures must never interrupt market quote evaluation
        });
    }
    return triggeredEvents;
}
export function evaluateAlertsForLivePrice(input) {
    if (!Number.isFinite(input.price) || input.price <= 0)
        return [];
    return evaluateAlertsForPriceEntries([
        {
            symbol: input.symbol,
            displayName: input.displayName,
            currency: input.currency,
            price: input.price,
        },
    ]);
}
