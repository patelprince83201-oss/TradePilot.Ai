import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';
import { getSubscriptionSnapshot } from '../services/subscriptions.js';

export const watchlistRouter = Router();
watchlistRouter.use(requireAuth);

const addSchema = z.object({
  symbol: z.string().trim().min(1),
});

watchlistRouter.get('/', (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT id, symbol, market, added_at FROM watchlists WHERE user_id = ? ORDER BY added_at ASC')
    .all(req.user!.userId);
  res.json({ items: rows });
});

watchlistRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = addSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Symbol is required.' });
    return;
  }

  const inst = findInstrument(parsed.data.symbol);
  if (!inst) {
    res.status(404).json({ error: 'Instrument not found in catalog.' });
    return;
  }

  const plan = getSubscriptionSnapshot(req.user!.userId).plan;

  const count = db
    .prepare('SELECT COUNT(*) as cnt FROM watchlists WHERE user_id = ?')
    .get(req.user!.userId) as { cnt: number };

  if (req.user!.role !== 'admin' && count.cnt >= plan.maxWatchlistSymbols) {
    res.status(403).json({
      error: `Watchlist limit (${plan.maxWatchlistSymbols}) reached for your ${plan.name} plan.`,
    });
    return;
  }

  db.prepare(
    'INSERT OR IGNORE INTO watchlists (id, user_id, symbol, market, added_at) VALUES (?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), req.user!.userId, inst.symbol, inst.market, new Date().toISOString());

  res.status(201).json({ ok: true, symbol: inst.symbol });
});

watchlistRouter.delete('/:symbol', (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM watchlists WHERE user_id = ? AND symbol = ?').run(
    req.user!.userId,
    String(req.params.symbol).toUpperCase()
  );
  res.json({ ok: true });
});
