import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';

export const indicatorConfigsRouter = Router();
indicatorConfigsRouter.use(requireAuth);

const indicatorConfigSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum([
    'EMA',
    'SMA',
    'WMA',
    'VWAP',
    'SUPERTREND',
    'ICHIMOKU',
    'PARABOLIC_SAR',
    'RSI',
    'MACD',
    'STOCHASTIC',
    'ADX',
    'CCI',
    'ROC',
    'BOLLINGER',
    'ATR',
    'KELTNER',
    'DONCHIAN',
    'VOLUME',
    'OBV',
    'VOLUME_PROFILE',
  ]),
  label: z.string().min(1).max(60),
  category: z.enum(['TREND', 'MOMENTUM', 'VOLATILITY', 'VOLUME']),
  placement: z.enum(['OVERLAY', 'PANE']),
  visible: z.boolean(),
  color: z.string().min(3).max(32),
  secondaryColor: z.string().min(3).max(32).optional(),
  tertiaryColor: z.string().min(3).max(32).optional(),
  lineWidth: z.number().int().min(1).max(5),
  lineStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
  opacity: z.number().min(0.1).max(1).optional(),
  source: z.enum(['close', 'open', 'high', 'low', 'hl2', 'hlc3']).optional(),
  precision: z.number().int().min(0).max(6).optional(),
  fillVisible: z.boolean().optional(),
  params: z.record(z.string(), z.number()),
});

indicatorConfigsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const activeRow = db
    .prepare('SELECT configs_json, updated_at FROM indicator_configs WHERE user_id = ?')
    .get(req.user!.userId) as { configs_json: string; updated_at: string } | undefined;

  const presetRows = db
    .prepare(
      'SELECT id, name, configs_json, created_at FROM indicator_presets WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(req.user!.userId) as Array<{
    id: string;
    name: string;
    configs_json: string;
    created_at: string;
  }>;

  res.json({
    active: activeRow ? JSON.parse(activeRow.configs_json) : null,
    presets: presetRows.map((p) => ({
      id: p.id,
      name: p.name,
      configs: JSON.parse(p.configs_json),
      createdAt: p.created_at,
    })),
  });
});

indicatorConfigsRouter.put('/active', (req: AuthenticatedRequest, res) => {
  const parsed = z
    .object({ configs: z.array(indicatorConfigSchema).max(20) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid indicator config.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO indicator_configs (user_id, configs_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET configs_json = excluded.configs_json, updated_at = excluded.updated_at`
  ).run(req.user!.userId, JSON.stringify(parsed.data.configs), now);

  res.json({ ok: true, count: parsed.data.configs.length });
});

indicatorConfigsRouter.post('/presets', (req: AuthenticatedRequest, res) => {
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(60),
      configs: z.array(indicatorConfigSchema).max(20),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preset payload.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO indicator_presets (id, user_id, name, configs_json, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, req.user!.userId, parsed.data.name, JSON.stringify(parsed.data.configs), now);

  res.status(201).json({
    preset: {
      id,
      name: parsed.data.name,
      configs: parsed.data.configs,
      createdAt: now,
    },
  });
});

indicatorConfigsRouter.delete('/presets/:id', (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM indicator_presets WHERE id = ? AND user_id = ?')
    .run(String(req.params.id), req.user!.userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Indicator preset not found.' });
    return;
  }
  res.json({ ok: true });
});
