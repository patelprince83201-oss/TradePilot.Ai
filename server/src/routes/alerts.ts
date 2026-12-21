import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';
import { getSubscriptionSnapshot } from '../services/subscriptions.js';

export const alertsRouter = Router();
alertsRouter.use(requireAuth);

const createAlertSchema = z.object({
  symbol: z.string().trim().min(1),
  conditionType: z.enum(['PRICE_ABOVE', 'PRICE_BELOW']),
  threshold: z.number().positive(),
  note: z.string().trim().max(160).optional(),
});

alertsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const alerts = db
    .prepare(
      'SELECT id, symbol, market, condition_type, threshold, status, note, last_triggered_at, created_at FROM alerts WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(req.user!.userId);

  const events = db
    .prepare(
      'SELECT id, alert_id, symbol, message, triggered_price, created_at FROM alert_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
    )
    .all(req.user!.userId);

  res.json({ alerts, events });
});

alertsRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = createAlertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid alert parameters.' });
    return;
  }

  const inst = findInstrument(parsed.data.symbol);
  if (!inst) {
    res.status(404).json({ error: 'Unsupported symbol.' });
    return;
  }

  const plan = getSubscriptionSnapshot(req.user!.userId).plan;

  const activeCount = db
    .prepare("SELECT COUNT(*) as cnt FROM alerts WHERE user_id = ? AND status = 'active'")
    .get(req.user!.userId) as { cnt: number };

  if (req.user!.role !== 'admin' && activeCount.cnt >= plan.maxActiveAlerts) {
    res.status(403).json({
      error: `Active alert limit reached (${plan.maxActiveAlerts}) for your ${plan.name} plan.`,
    });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO alerts (id, user_id, symbol, market, condition_type, threshold, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    req.user!.userId,
    inst.symbol,
    inst.market,
    parsed.data.conditionType,
    parsed.data.threshold,
    'active',
    parsed.data.note || null,
    now
  );

  res.status(201).json({
    alert: {
      id,
      symbol: inst.symbol,
      market: inst.market,
      condition_type: parsed.data.conditionType,
      threshold: parsed.data.threshold,
      status: 'active',
      note: parsed.data.note || null,
      created_at: now,
    },
  });
});

alertsRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM alerts WHERE id = ? AND user_id = ?')
    .run(String(req.params.id), req.user!.userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Alert not found.' });
    return;
  }
  res.json({ ok: true });
});
