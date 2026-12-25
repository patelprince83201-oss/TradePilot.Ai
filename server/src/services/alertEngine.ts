import crypto from 'node:crypto';
import { db } from '../db.js';
import type { MarketCategory } from '../providers/catalog.js';
import type { QuoteSnapshot } from '../providers/types.js';

export type AlertConditionType = 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PRICE_CROSS';

export interface ActiveAlertRow {
  id: string;
  user_id: string;
  symbol: string;
  market: string;
  condition_type: AlertConditionType;
  threshold: number;
  reference_price: number | null;
  status: string;
  note: string | null;
}

export interface TriggeredAlertEvent {
  id: string;
  alertId: string;
  userId: string;
  symbol: string;
  displayName?: string;
  conditionType?: AlertConditionType;
  threshold?: number;
  currency?: string;
  note?: string | null;
  message: string;
  triggeredPrice: number;
  createdAt: string;
}

type AlertsTriggeredHandler = (events: TriggeredAlertEvent[]) => void | Promise<void>;
let onAlertsTriggeredHandler: AlertsTriggeredHandler | null = null;

// Tracks the latest live price observed per symbol for bidirectional crossing detection
const lastObservedPriceBySymbol = new Map<string, number>();

export function setOnAlertsTriggeredHandler(handler: AlertsTriggeredHandler | null): void {
  onAlertsTriggeredHandler = handler;
}

export function getLastObservedPrice(symbol: string): number | null {
  const val = lastObservedPriceBySymbol.get(symbol);
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function clearObservedPricesForTests(): void {
  lastObservedPriceBySymbol.clear();
}

function checkAlertCrossing(params: {
  conditionType: AlertConditionType;
  threshold: number;
  currentPrice: number;
  baselinePrice: number | null;
}): { hit: boolean; directionText: string } {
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

export function evaluateAlertsForQuotes(quotes: QuoteSnapshot[]): TriggeredAlertEvent[] {
  const entries: Array<{
    symbol: string;
    price: number;
    displayName?: string;
    currency: string;
  }> = [];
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

function evaluateAlertsForPriceEntries(
  entries: Array<{
    symbol: string;
    price: number;
    displayName?: string;
    currency: string;
  }>
): TriggeredAlertEvent[] {
  const liveMap = new Map<
    string,
    { symbol: string; price: number; displayName?: string; currency: string }
  >();
  for (const e of entries) {
    if (Number.isFinite(e.price) && e.price > 0) {
      liveMap.set(e.symbol, e);
    }
  }
  if (liveMap.size === 0) return [];

  const activeAlerts = db
    .prepare(
      "SELECT id, user_id, symbol, market, condition_type, threshold, reference_price, status, note FROM alerts WHERE status = 'active'"
    )
    .all() as unknown as ActiveAlertRow[];

  const triggeredEvents: TriggeredAlertEvent[] = [];
  const now = new Date().toISOString();

  const markTriggeredStmt = db.prepare(
    "UPDATE alerts SET status = 'triggered', last_triggered_at = ? WHERE id = ? AND status = 'active'"
  );
  const seedRefStmt = db.prepare(
    "UPDATE alerts SET reference_price = ? WHERE id = ? AND status = 'active' AND reference_price IS NULL"
  );
  const insertEventStmt = db.prepare(
    'INSERT INTO alert_events (id, alert_id, user_id, symbol, message, triggered_price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  for (const alert of activeAlerts) {
    const q = liveMap.get(alert.symbol);
    if (!q) continue;

    // Prefer reference_price tracked on alert creation/previous tick, falling back to latest observed market tick
    const priorObserved = lastObservedPriceBySymbol.get(alert.symbol);
    const baselinePrice =
      alert.reference_price !== null && Number.isFinite(alert.reference_price)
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
      const msg = `${alert.symbol} ${directionText} ${alert.threshold} (real price: ${q.price} ${q.currency})${
        alert.note ? ` — ${alert.note}` : ''
      }`;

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
    } else if (
      alert.condition_type === 'PRICE_CROSS' &&
      q.price !== alert.threshold &&
      alert.reference_price !== q.price
    ) {
      // Advance stored baseline so even across restarts crossing detection tracks the latest side of threshold
      db.prepare("UPDATE alerts SET reference_price = ? WHERE id = ? AND status = 'active'").run(
        q.price,
        alert.id
      );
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

export function evaluateAlertsForLivePrice(input: {
  symbol: string;
  market: MarketCategory;
  displayName: string;
  currency: 'INR' | 'USD';
  price: number;
  timestamp?: string;
}): TriggeredAlertEvent[] {
  if (!Number.isFinite(input.price) || input.price <= 0) return [];
  return evaluateAlertsForPriceEntries([
    {
      symbol: input.symbol,
      displayName: input.displayName,
      currency: input.currency,
      price: input.price,
    },
  ]);
}
