import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { requireAuth } from '../security.js';
import { getLastObservedPrice } from '../services/alertEngine.js';
import { getSubscriptionSnapshot } from '../services/subscriptions.js';
export const alertsRouter = Router();
alertsRouter.use(requireAuth);
const createAlertSchema = z.object({
    symbol: z.string().trim().min(1),
    conditionType: z.enum(['PRICE_ABOVE', 'PRICE_BELOW', 'PRICE_CROSS']).default('PRICE_CROSS'),
    threshold: z.number().positive(),
    referencePrice: z.number().positive().optional(),
    note: z.string().trim().max(160).optional(),
});
alertsRouter.get('/', (req, res) => {
    const alerts = db
        .prepare('SELECT id, symbol, market, condition_type, threshold, reference_price, status, note, last_triggered_at, created_at FROM alerts WHERE user_id = ? ORDER BY created_at DESC')
        .all(req.user.userId);
    const events = db
        .prepare('SELECT id, alert_id, symbol, message, triggered_price, created_at FROM alert_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
        .all(req.user.userId);
    res.json({ alerts, events });
});
alertsRouter.post('/', (req, res) => {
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
    const userId = req.user.userId;
    const plan = getSubscriptionSnapshot(userId).plan;
    // Exclude active alerts for this symbol because creating an alert replaces any prior active alert for the same instrument
    const otherSymbolsCount = db
        .prepare("SELECT COUNT(*) as cnt FROM alerts WHERE user_id = ? AND status = 'active' AND symbol != ?")
        .get(userId, inst.symbol);
    if (req.user.role !== 'admin' && otherSymbolsCount.cnt >= plan.maxActiveAlerts) {
        res.status(403).json({
            error: `Active alert limit reached (${plan.maxActiveAlerts}) for your ${plan.name} plan.`,
        });
        return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const resolvedRefPrice = parsed.data.referencePrice !== undefined
        ? parsed.data.referencePrice
        : getLastObservedPrice(inst.symbol);
    let replaced = false;
    db.exec('BEGIN IMMEDIATE');
    try {
        const delRes = db
            .prepare("DELETE FROM alerts WHERE user_id = ? AND symbol = ? AND status = 'active'")
            .run(userId, inst.symbol);
        replaced = Number(delRes.changes) > 0;
        db.prepare('INSERT INTO alerts (id, user_id, symbol, market, condition_type, threshold, reference_price, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, userId, inst.symbol, inst.market, parsed.data.conditionType, parsed.data.threshold, resolvedRefPrice, 'active', parsed.data.note || null, now);
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    res.status(201).json({
        replaced,
        alert: {
            id,
            symbol: inst.symbol,
            market: inst.market,
            condition_type: parsed.data.conditionType,
            threshold: parsed.data.threshold,
            reference_price: resolvedRefPrice,
            status: 'active',
            note: parsed.data.note || null,
            created_at: now,
        },
    });
});
alertsRouter.delete('/symbol/:symbol', (req, res) => {
    const inst = findInstrument(String(req.params.symbol));
    const symbolKey = inst?.symbol || String(req.params.symbol).toUpperCase();
    const result = db
        .prepare("DELETE FROM alerts WHERE user_id = ? AND symbol = ? AND status = 'active'")
        .run(req.user.userId, symbolKey);
    res.json({ ok: true, deleted: Number(result.changes) });
});
alertsRouter.delete('/:id', (req, res) => {
    const result = db
        .prepare('DELETE FROM alerts WHERE id = ? AND user_id = ?')
        .run(String(req.params.id), req.user.userId);
    if (result.changes === 0) {
        res.status(404).json({ error: 'Alert not found.' });
        return;
    }
    res.json({ ok: true });
});
