import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';

export const layoutsRouter = Router();
layoutsRouter.use(requireAuth);

const saveLayoutSchema = z.object({
  name: z.string().trim().min(1).max(60),
  symbol: z.string().trim().min(1).max(30),
  timeframe: z.enum(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h']),
  overlays: z.object({
    ema9: z.boolean(),
    ema21: z.boolean(),
    sma50: z.boolean(),
    bollinger: z.boolean(),
    vwap: z.boolean(),
  }),
  oscillator: z.enum(['RSI', 'MACD', 'NONE']),
  panels: z.object({
    showWatchlist: z.boolean(),
    showAiPanel: z.boolean(),
    showNewsPanel: z.boolean(),
  }),
  drawings: z.array(z.unknown()).max(200).optional(),
  indicators: z.array(z.unknown()).max(25).optional(),
});

layoutsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT id, name, symbol, timeframe, overlays_json, oscillator, panels_json, drawings_json, indicators_json, created_at, updated_at FROM chart_layouts WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(req.user!.userId) as Array<{
    id: string;
    name: string;
    symbol: string;
    timeframe: string;
    overlays_json: string;
    oscillator: string;
    panels_json: string;
    drawings_json: string;
    indicators_json: string;
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    layouts: rows.map((r) => ({
      id: r.id,
      name: r.name,
      symbol: r.symbol,
      timeframe: r.timeframe,
      overlays: JSON.parse(r.overlays_json),
      oscillator: r.oscillator,
      panels: JSON.parse(r.panels_json),
      drawings: JSON.parse(r.drawings_json || '[]'),
      indicators: JSON.parse(r.indicators_json || '[]'),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

layoutsRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = saveLayoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chart layout.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const drawings = parsed.data.drawings || [];
  const indicators = parsed.data.indicators || [];
  db.prepare(
    `INSERT INTO chart_layouts (id, user_id, name, symbol, timeframe, overlays_json, oscillator, panels_json, drawings_json, indicators_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.userId,
    parsed.data.name,
    parsed.data.symbol,
    parsed.data.timeframe,
    JSON.stringify(parsed.data.overlays),
    parsed.data.oscillator,
    JSON.stringify(parsed.data.panels),
    JSON.stringify(drawings),
    JSON.stringify(indicators),
    now,
    now
  );

  res.status(201).json({
    layout: {
      id,
      name: parsed.data.name,
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe,
      overlays: parsed.data.overlays,
      oscillator: parsed.data.oscillator,
      panels: parsed.data.panels,
      drawings,
      indicators,
      createdAt: now,
      updatedAt: now,
    },
  });
});

layoutsRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM chart_layouts WHERE id = ? AND user_id = ?')
    .run(String(req.params.id), req.user!.userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Layout not found.' });
    return;
  }
  res.json({ ok: true });
});
