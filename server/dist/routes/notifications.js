import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getLiveTelegramConfig } from '../config.js';
import { findInstrument } from '../providers/catalog.js';
import { requireAuth } from '../security.js';
import { deleteUserNotification, dispatchNotificationForEvent, getNotificationChannelStatus, getOrCreateNotificationPreferences, listUserNotifications, markAllNotificationsRead, markNotificationRead, removePushSubscription, savePushSubscription, updateNotificationPreferences, } from '../services/notificationService.js';
import { getTelegramStatus, isValidTelegramChatId, sendTelegramConnectionTest, } from '../services/telegramService.js';
import { getOrCreateVapidKeys } from '../services/webPushService.js';
export const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);
const testNotificationLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many test notifications sent. Please wait a few minutes.' },
});
const preferencesSchema = z.object({
    emailEnabled: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    inAppEnabled: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
    smsEnabled: z.boolean().optional(),
    telegramEnabled: z.boolean().optional(),
    telegramChatId: z
        .union([z.string().trim().max(32), z.null()])
        .optional()
        .refine((val) => val === undefined || val === null || val === '' || isValidTelegramChatId(val), { message: 'Telegram Chat ID must be a valid numeric ID (e.g. 123456789 or -100123456789).' }),
});
const pushSubscriptionSchema = z.object({
    endpoint: z
        .string()
        .url()
        .max(2048)
        .refine((val) => {
        try {
            const parsed = new URL(val);
            return parsed.protocol === 'https:' || parsed.hostname === 'localhost';
        }
        catch {
            return false;
        }
    }, { message: 'Push endpoint must use HTTPS (or localhost in development).' }),
    keys: z.object({
        p256dh: z.string().min(20).max(256),
        auth: z.string().min(10).max(128),
    }),
});
notificationsRouter.get('/', (req, res) => {
    const userId = req.user.userId;
    const limitParam = req.query.limit ? Number(req.query.limit) : 40;
    const { notifications, unreadCount } = listUserNotifications(userId, Number.isFinite(limitParam) ? limitParam : 40);
    const preferences = getOrCreateNotificationPreferences(userId);
    const channelStatus = getNotificationChannelStatus(userId);
    res.json({
        notifications,
        unreadCount,
        preferences,
        channelStatus,
    });
});
notificationsRouter.get('/preferences', (req, res) => {
    const userId = req.user.userId;
    res.json({
        preferences: getOrCreateNotificationPreferences(userId),
        channelStatus: getNotificationChannelStatus(userId),
    });
});
notificationsRouter.put('/preferences', (req, res) => {
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({
            error: parsed.error.issues[0]?.message || 'Invalid notification preference payload.',
        });
        return;
    }
    const preferences = updateNotificationPreferences(req.user.userId, parsed.data);
    res.json({
        preferences,
        channelStatus: getNotificationChannelStatus(req.user.userId),
    });
});
notificationsRouter.patch('/:id/read', (req, res) => {
    const updated = markNotificationRead(req.user.userId, String(req.params.id));
    if (!updated) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
    }
    const { unreadCount } = listUserNotifications(req.user.userId, 1);
    res.json({ ok: true, unreadCount });
});
notificationsRouter.post('/read-all', (req, res) => {
    const markedCount = markAllNotificationsRead(req.user.userId);
    res.json({ ok: true, markedCount, unreadCount: 0 });
});
notificationsRouter.delete('/:id', (req, res) => {
    const deleted = deleteUserNotification(req.user.userId, String(req.params.id));
    if (!deleted) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
    }
    const { unreadCount } = listUserNotifications(req.user.userId, 1);
    res.json({ ok: true, unreadCount });
});
notificationsRouter.get('/push/vapid-public-key', (_req, res) => {
    const vapid = getOrCreateVapidKeys();
    res.json({
        publicKey: vapid.publicKey,
        subject: vapid.subject,
    });
});
notificationsRouter.post('/push/subscribe', (req, res) => {
    const parsed = pushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
        return;
    }
    const result = savePushSubscription({
        userId: req.user.userId,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent: req.headers['user-agent'],
    });
    res.status(201).json({
        ok: true,
        subscriptionId: result.id,
        subscriptionCount: result.count,
    });
});
notificationsRouter.delete('/push/subscribe', (req, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' && req.body.endpoint.trim()
        ? req.body.endpoint.trim()
        : undefined;
    const removed = removePushSubscription(req.user.userId, endpoint);
    res.json({ ok: true, removed });
});
notificationsRouter.post('/test', testNotificationLimiter, async (req, res) => {
    const symbol = typeof req.body?.symbol === 'string' && req.body.symbol.trim()
        ? req.body.symbol.trim().toUpperCase()
        : 'BTCUSDT';
    const inst = findInstrument(symbol);
    const resolvedSymbol = inst?.symbol || symbol;
    const currency = inst?.quoteCurrency || 'USD';
    const now = new Date().toISOString();
    const outcome = await dispatchNotificationForEvent({
        id: `test-${crypto.randomUUID()}`,
        alertId: 'test-alert',
        userId: req.user.userId,
        symbol: resolvedSymbol,
        displayName: inst?.displayName || resolvedSymbol,
        conditionType: 'PRICE_ABOVE',
        threshold: 100,
        currency,
        note: 'User-initiated notification test',
        message: `${resolvedSymbol} test alert notification triggered from TradePilot settings.`,
        triggeredPrice: 100,
        createdAt: now,
    }, { isTest: true });
    res.json({
        ok: true,
        notification: outcome.notification,
        channels: outcome.channels,
    });
});
notificationsRouter.post('/telegram/test', testNotificationLimiter, async (req, res) => {
    const userId = req.user.userId;
    const isAdmin = req.user.role === 'admin';
    const prefs = getOrCreateNotificationPreferences(userId);
    const tgStatus = getTelegramStatus();
    const globalFallback = isAdmin ? getLiveTelegramConfig().chatId : '';
    const targetChatId = prefs.telegramChatId || globalFallback;
    // Non-admin users cannot probe or trigger tests against global server credentials without linking their own Chat ID
    if (!isAdmin && !prefs.telegramChatId) {
        res.status(403).json({
            ok: false,
            telegramConfigured: false,
            error: 'Save your personal Telegram Chat ID first, or sign in as admin.',
            code: 'FORBIDDEN_ROLE',
        });
        return;
    }
    if (!tgStatus.botConfigured || !targetChatId) {
        const missing = [];
        if (!tgStatus.botConfigured)
            missing.push('TELEGRAM_BOT_TOKEN');
        if (!targetChatId)
            missing.push('TELEGRAM_CHAT_ID');
        res.status(400).json({
            ok: false,
            telegramConfigured: false,
            error: `Telegram Bot is not configured. Missing: ${missing.join(', ')}.`,
        });
        return;
    }
    const result = await sendTelegramConnectionTest({
        chatId: targetChatId,
        allowGlobalAdminFallback: isAdmin,
    });
    if (!result.ok) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 502).json({
            ok: false,
            telegramConfigured: true,
            error: result.error || 'Unable to deliver Telegram test message.',
        });
        return;
    }
    res.json({
        ok: true,
        telegramConfigured: true,
        messageId: result.messageId ?? null,
        deliveredAt: new Date().toISOString(),
        message: 'Telegram test message delivered successfully.',
    });
});
