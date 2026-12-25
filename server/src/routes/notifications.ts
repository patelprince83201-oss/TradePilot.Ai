import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { findInstrument } from '../providers/catalog.js';
import { requireAdmin, requireAuth, type AuthenticatedRequest } from '../security.js';
import {
  deleteUserNotification,
  dispatchNotificationForEvent,
  getNotificationChannelStatus,
  getOrCreateNotificationPreferences,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removePushSubscription,
  savePushSubscription,
  updateNotificationPreferences,
} from '../services/notificationService.js';
import { getTelegramStatus, sendTelegramConnectionTest } from '../services/telegramService.js';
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
});

const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine(
      (val) => {
        try {
          const parsed = new URL(val);
          return parsed.protocol === 'https:' || parsed.hostname === 'localhost';
        } catch {
          return false;
        }
      },
      { message: 'Push endpoint must use HTTPS (or localhost in development).' }
    ),
  keys: z.object({
    p256dh: z.string().min(20).max(256),
    auth: z.string().min(10).max(128),
  }),
});

notificationsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const limitParam = req.query.limit ? Number(req.query.limit) : 40;
  const { notifications, unreadCount } = listUserNotifications(
    userId,
    Number.isFinite(limitParam) ? limitParam : 40
  );
  const preferences = getOrCreateNotificationPreferences(userId);
  const channelStatus = getNotificationChannelStatus(userId);

  res.json({
    notifications,
    unreadCount,
    preferences,
    channelStatus,
  });
});

notificationsRouter.get('/preferences', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  res.json({
    preferences: getOrCreateNotificationPreferences(userId),
    channelStatus: getNotificationChannelStatus(userId),
  });
});

notificationsRouter.put('/preferences', (req: AuthenticatedRequest, res) => {
  const parsed = preferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification preference payload.' });
    return;
  }

  const preferences = updateNotificationPreferences(req.user!.userId, parsed.data);
  res.json({
    preferences,
    channelStatus: getNotificationChannelStatus(req.user!.userId),
  });
});

notificationsRouter.patch('/:id/read', (req: AuthenticatedRequest, res) => {
  const updated = markNotificationRead(req.user!.userId, String(req.params.id));
  if (!updated) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  const { unreadCount } = listUserNotifications(req.user!.userId, 1);
  res.json({ ok: true, unreadCount });
});

notificationsRouter.post('/read-all', (req: AuthenticatedRequest, res) => {
  const markedCount = markAllNotificationsRead(req.user!.userId);
  res.json({ ok: true, markedCount, unreadCount: 0 });
});

notificationsRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const deleted = deleteUserNotification(req.user!.userId, String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  const { unreadCount } = listUserNotifications(req.user!.userId, 1);
  res.json({ ok: true, unreadCount });
});

notificationsRouter.get('/push/vapid-public-key', (_req: AuthenticatedRequest, res) => {
  const vapid = getOrCreateVapidKeys();
  res.json({
    publicKey: vapid.publicKey,
    subject: vapid.subject,
  });
});

notificationsRouter.post('/push/subscribe', (req: AuthenticatedRequest, res) => {
  const parsed = pushSubscriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
    return;
  }

  const result = savePushSubscription({
    userId: req.user!.userId,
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

notificationsRouter.delete('/push/subscribe', (req: AuthenticatedRequest, res) => {
  const endpoint =
    typeof req.body?.endpoint === 'string' && req.body.endpoint.trim()
      ? req.body.endpoint.trim()
      : undefined;
  const removed = removePushSubscription(req.user!.userId, endpoint);
  res.json({ ok: true, removed });
});

notificationsRouter.post('/test', testNotificationLimiter, async (req: AuthenticatedRequest, res) => {
  const symbol =
    typeof req.body?.symbol === 'string' && req.body.symbol.trim()
      ? req.body.symbol.trim().toUpperCase()
      : 'BTCUSDT';
  const inst = findInstrument(symbol);
  const resolvedSymbol = inst?.symbol || symbol;
  const currency = inst?.quoteCurrency || 'USD';
  const now = new Date().toISOString();

  const outcome = await dispatchNotificationForEvent(
    {
      id: `test-${crypto.randomUUID()}`,
      alertId: 'test-alert',
      userId: req.user!.userId,
      symbol: resolvedSymbol,
      displayName: inst?.displayName || resolvedSymbol,
      conditionType: 'PRICE_ABOVE',
      threshold: 100,
      currency,
      note: 'User-initiated notification test',
      message: `${resolvedSymbol} test alert notification triggered from TradePilot settings.`,
      triggeredPrice: 100,
      createdAt: now,
    },
    { isTest: true }
  );

  res.json({
    ok: true,
    notification: outcome.notification,
    channels: outcome.channels,
  });
});

notificationsRouter.post(
  '/telegram/test',
  requireAdmin,
  testNotificationLimiter,
  async (_req: AuthenticatedRequest, res) => {
    const status = getTelegramStatus();
    if (!status.configured) {
      res.status(400).json({
        ok: false,
        telegramConfigured: false,
        error: `Telegram Bot is not configured on the server. Missing environment variable(s): ${status.missing.join(', ')}.`,
      });
      return;
    }

    const result = await sendTelegramConnectionTest();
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
  }
);
