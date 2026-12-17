import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../security.js';

export const journalRouter = Router();
journalRouter.use(requireAuth);

const createJournalSchema = z.object({
  symbol: z.string().trim().min(1).max(30),
  direction: z.enum(['LONG', 'SHORT']),
  setupTag: z.string().trim().min(1).max(40),
  entryPrice: z.number().positive().optional(),
  exitPrice: z.number().positive().optional(),
  pnl: z.number().optional(),
  thesis: z.string().trim().min(3).max(1000),
  lessons: z.string().trim().max(600).optional(),
});

journalRouter.get('/', (req: AuthenticatedRequest, res) => {
  const entries = db
    .prepare(
      'SELECT id, symbol, direction, setup_tag, entry_price, exit_price, pnl, thesis, lessons, created_at FROM trade_journal_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
    )
    .all(req.user!.userId);
  res.json({ entries });
});

journalRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = createJournalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid journal entry.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO trade_journal_entries
     (id, user_id, symbol, direction, setup_tag, entry_price, exit_price, pnl, thesis, lessons, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.userId,
    parsed.data.symbol.toUpperCase(),
    parsed.data.direction,
    parsed.data.setupTag,
    parsed.data.entryPrice ?? null,
    parsed.data.exitPrice ?? null,
    parsed.data.pnl ?? null,
    parsed.data.thesis,
    parsed.data.lessons ?? null,
    now
  );

  res.status(201).json({
    entry: {
      id,
      symbol: parsed.data.symbol.toUpperCase(),
      direction: parsed.data.direction,
      setup_tag: parsed.data.setupTag,
      entry_price: parsed.data.entryPrice ?? null,
      exit_price: parsed.data.exitPrice ?? null,
      pnl: parsed.data.pnl ?? null,
      thesis: parsed.data.thesis,
      lessons: parsed.data.lessons ?? null,
      created_at: now,
    },
  });
});

journalRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM trade_journal_entries WHERE id = ? AND user_id = ?')
    .run(String(req.params.id), req.user!.userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Journal entry not found.' });
    return;
  }
  res.json({ ok: true });
});
