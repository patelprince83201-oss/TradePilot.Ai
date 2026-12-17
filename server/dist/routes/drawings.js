import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../security.js';
export const drawingsRouter = Router();
drawingsRouter.use(requireAuth);
const pointSchema = z.object({
    time: z.number(),
    price: z.number(),
});
const styleSchema = z.object({
    color: z.string().min(3).max(32),
    lineStyle: z.enum(['solid', 'dashed', 'dotted']),
    lineWidth: z.number().int().min(1).max(5),
    opacity: z.number().min(0.1).max(1).optional(),
});
const drawingSchema = z.object({
    id: z.string().min(1).max(80),
    symbol: z.string().trim().min(1).max(30),
    source: z.enum(['manual', 'ai']).optional(),
    toolType: z.enum([
        'horizontal_line',
        'vertical_line',
        'trend_line',
        'ray',
        'extended_line',
        'info_line',
        'parallel_channel',
        'regression_trend',
        'rectangle',
        'circle',
        'fib_retracement',
        'fib_extension',
        'fib_channel',
        'brush',
        'text',
        'arrow',
        'price_range',
        'date_range',
        'long_position',
        'short_position',
        'risk_reward',
        'price_alert_line',
        'sr_zone',
    ]),
    points: z.array(pointSchema).min(1).max(500),
    style: styleSchema,
    text: z.string().max(240).optional(),
    locked: z.boolean().default(false),
    hidden: z.boolean().default(false),
});
drawingsRouter.get('/', (req, res) => {
    const symbol = String(req.query.symbol || '').trim().toUpperCase();
    const rows = symbol
        ? db
            .prepare('SELECT id, symbol, tool_type, points_json, style_json, text, locked, hidden, created_at, updated_at FROM chart_drawings WHERE user_id = ? AND symbol = ? ORDER BY created_at ASC')
            .all(req.user.userId, symbol)
        : db
            .prepare('SELECT id, symbol, tool_type, points_json, style_json, text, locked, hidden, created_at, updated_at FROM chart_drawings WHERE user_id = ? ORDER BY created_at ASC')
            .all(req.user.userId);
    const userId = req.user.userId;
    res.json({
        drawings: rows.map((r) => {
            const sym = String(r.symbol);
            const rawId = String(r.id);
            const prefix = `${userId}:${sym}:`;
            const clientId = rawId.startsWith(prefix) ? rawId.slice(prefix.length) : rawId;
            return {
                id: clientId,
                symbol: sym,
                toolType: String(r.tool_type),
                points: JSON.parse(String(r.points_json)),
                style: JSON.parse(String(r.style_json)),
                text: r.text ? String(r.text) : undefined,
                locked: Boolean(r.locked),
                hidden: Boolean(r.hidden),
                createdAt: String(r.created_at),
                updatedAt: String(r.updated_at),
            };
        }),
    });
});
drawingsRouter.put('/:symbol', (req, res) => {
    const symbol = String(req.params.symbol).trim().toUpperCase();
    const parsed = z.object({ drawings: z.array(drawingSchema).max(200) }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid drawings payload.' });
        return;
    }
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare('DELETE FROM chart_drawings WHERE user_id = ? AND symbol = ?').run(req.user.userId, symbol);
        const insert = db.prepare(`INSERT OR REPLACE INTO chart_drawings
       (id, user_id, symbol, tool_type, points_json, style_json, text, locked, hidden, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const d of parsed.data.drawings) {
            const baseId = d.id || crypto.randomUUID();
            const scopedId = `${req.user.userId}:${symbol}:${baseId}`;
            insert.run(scopedId, req.user.userId, symbol, d.toolType, JSON.stringify(d.points), JSON.stringify(d.style), d.text ?? null, d.locked ? 1 : 0, d.hidden ? 1 : 0, now, now);
        }
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    res.json({ ok: true, count: parsed.data.drawings.length });
});
