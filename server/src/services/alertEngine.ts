import crypto from 'node:crypto';
import { db } from '../db.js';
import type { QuoteSnapshot } from '../providers/types.js';

export type AlertConditionType = 'PRICE_ABOVE' | 'PRICE_BELOW';

export interface ActiveAlertRow {
  id: string;
  user_id: string;
  symbol: string;
  market: string;
  condition_type: AlertConditionType;
  threshold: number;
  status: string;
  note: string | null;
}

export interface TriggeredAlertEvent {
  id: string;
  alertId: string;
  userId: string;
  symbol: string;
  message: string;
  triggeredPrice: number;
  createdAt: string;
}

export function evaluateAlertsForQuotes(quotes: QuoteSnapshot[]): TriggeredAlertEvent[] {
  const liveMap = new Map<string, QuoteSnapshot>();
  for (const q of quotes) {
    if (q.status === 'LIVE' && q.price !== null) {
      liveMap.set(q.symbol, q);
    }
  }
  if (liveMap.size === 0) return [];

  const activeAlerts = db
    .prepare("SELECT id, user_id, symbol, market, condition_type, threshold, status, note FROM alerts WHERE status = 'active'")
    .all() as unknown as ActiveAlertRow[];

  const triggeredEvents: TriggeredAlertEvent[] = [];
  const now = new Date().toISOString();

  for (const alert of activeAlerts) {
    const q = liveMap.get(alert.symbol);
    if (!q || q.price === null) continue;

    const hit =
      (alert.condition_type === 'PRICE_ABOVE' && q.price >= alert.threshold) ||
      (alert.condition_type === 'PRICE_BELOW' && q.price <= alert.threshold);

    if (hit) {
      const eventId = crypto.randomUUID();
      const directionText = alert.condition_type === 'PRICE_ABOVE' ? 'crossed above' : 'dropped below';
      const msg = `${alert.symbol} ${directionText} ${alert.threshold} (real price: ${q.price} ${q.currency})${
        alert.note ? ` — ${alert.note}` : ''
      }`;

      db.prepare("UPDATE alerts SET status = 'triggered', last_triggered_at = ? WHERE id = ?").run(
        now,
        alert.id
      );
      db.prepare(
        'INSERT INTO alert_events (id, alert_id, user_id, symbol, message, triggered_price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(eventId, alert.id, alert.user_id, alert.symbol, msg, q.price, now);

      triggeredEvents.push({
        id: eventId,
        alertId: alert.id,
        userId: alert.user_id,
        symbol: alert.symbol,
        message: msg,
        triggeredPrice: q.price,
        createdAt: now,
      });
    }
  }

  return triggeredEvents;
}
