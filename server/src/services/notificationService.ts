import crypto from 'node:crypto';
import { config, getLiveTelegramConfig } from '../config.js';
import { db } from '../db.js';
import type { TriggeredAlertEvent } from './alertEngine.js';
import { getAuthCapabilities, sendTransactionalEmail } from './authService.js';
import { logStructured } from './monitoring.js';
import { getTelegramStatus, sendPriceAlertToTelegram } from './telegramService.js';
import { getOrCreateVapidKeys, sendWebPushNotification } from './webPushService.js';

export interface NotificationPreferences {
  emailEnabled: boolean;
  pushEnabled: boolean;
  inAppEnabled: boolean;
  soundEnabled: boolean;
  smsEnabled: boolean;
  telegramEnabled: boolean;
  telegramChatId: string | null;
  updatedAt: string;
}

export interface UserNotificationRecord {
  id: string;
  alertEventId: string | null;
  symbol: string;
  title: string;
  message: string;
  conditionLabel: string | null;
  targetPrice: number | null;
  triggeredPrice: number | null;
  currency: string | null;
  isRead: boolean;
  readAt: string | null;
  channels: {
    inApp?: string;
    email?: string;
    push?: string;
    telegram?: string;
  };
  createdAt: string;
}

export interface NotificationChannelStatus {
  identifiedEmail: string | null;
  emailVerified: boolean;
  emailProviderConfigured: boolean;
  emailProviderName: 'smtp' | 'resend';
  freeEmailDailyUsed: number;
  freeEmailDailyLimit: number;
  pushConfigured: boolean;
  pushSubscriptionCount: number;
  telegramBotConfigured: boolean;
  telegramUserLinked: boolean;
  telegramConfigured: boolean;
  smsAvailable: boolean;
  smsNotice: string;
}

type RealtimeNotificationDispatcher = (
  userId: string,
  payload: {
    type: 'NOTIFICATION';
    notification: UserNotificationRecord;
    soundEnabled: boolean;
  }
) => void;

let realtimeNotificationDispatcher: RealtimeNotificationDispatcher | null = null;

export function setRealtimeNotificationDispatcher(
  dispatcher: RealtimeNotificationDispatcher | null
): void {
  realtimeNotificationDispatcher = dispatcher;
}

export function emitRealtimeNotification(
  userId: string,
  payload: {
    type: 'NOTIFICATION';
    notification: UserNotificationRecord;
    soundEnabled: boolean;
  }
): void {
  if (realtimeNotificationDispatcher) {
    realtimeNotificationDispatcher(userId, payload);
  }
}

interface UserContactRow {
  id: string;
  name: string;
  role: string;
  email: string | null;
  email_verified: number;
  mobile: string | null;
  mobile_verified: number;
  recovery_email: string | null;
}

export function resolveAuthenticatedUserContact(userId: string): {
  userFound: boolean;
  name: string;
  role: string;
  targetEmail: string | null;
  emailVerified: boolean;
  mobile: string | null;
  mobileVerified: boolean;
} {
  const row = db
    .prepare(
      'SELECT id, name, role, email, email_verified, mobile, mobile_verified, recovery_email FROM users WHERE id = ?'
    )
    .get(userId) as UserContactRow | undefined;

  if (!row) {
    return {
      userFound: false,
      name: '',
      role: 'user',
      targetEmail: null,
      emailVerified: false,
      mobile: null,
      mobileVerified: false,
    };
  }

  // Prefer verified primary email; fallback only to verified/linked email stored directly on THIS user's account
  const primaryEmail = row.email?.trim() || null;
  const recoveryEmail = row.recovery_email?.trim() || null;
  const hasVerifiedPrimary = Boolean(primaryEmail && row.email_verified === 1);
  const targetEmail = hasVerifiedPrimary
    ? primaryEmail
    : recoveryEmail
      ? recoveryEmail
      : primaryEmail;

  const emailVerified = Boolean(hasVerifiedPrimary || (recoveryEmail && !primaryEmail));

  return {
    userFound: true,
    name: row.name,
    role: row.role || 'user',
    targetEmail,
    emailVerified,
    mobile: row.mobile?.trim() || null,
    mobileVerified: row.mobile_verified === 1,
  };
}

export function getOrCreateNotificationPreferences(userId: string): NotificationPreferences {
  const row = db
    .prepare(
      'SELECT email_enabled, push_enabled, in_app_enabled, sound_enabled, sms_enabled, telegram_enabled, telegram_chat_id, updated_at FROM notification_preferences WHERE user_id = ?'
    )
    .get(userId) as
    | {
        email_enabled: number;
        push_enabled: number;
        in_app_enabled: number;
        sound_enabled: number;
        sms_enabled: number;
        telegram_enabled: number | null;
        telegram_chat_id: string | null;
        updated_at: string;
      }
    | undefined;

  if (row) {
    return {
      emailEnabled: row.email_enabled === 1,
      pushEnabled: row.push_enabled === 1,
      inAppEnabled: row.in_app_enabled === 1,
      soundEnabled: row.sound_enabled === 1,
      smsEnabled: row.sms_enabled === 1,
      telegramEnabled: row.telegram_enabled !== 0,
      telegramChatId: row.telegram_chat_id?.trim() || null,
      updatedAt: row.updated_at,
    };
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO notification_preferences (
       user_id, email_enabled, push_enabled, in_app_enabled, sound_enabled, sms_enabled, telegram_enabled, telegram_chat_id, updated_at
     ) VALUES (?, 1, 1, 1, 1, 0, 1, NULL, ?)`
  ).run(userId, now);

  return {
    emailEnabled: true,
    pushEnabled: true,
    inAppEnabled: true,
    soundEnabled: true,
    smsEnabled: false,
    telegramEnabled: true,
    telegramChatId: null,
    updatedAt: now,
  };
}

export function updateNotificationPreferences(
  userId: string,
  patch: Partial<{
    emailEnabled: boolean;
    pushEnabled: boolean;
    inAppEnabled: boolean;
    soundEnabled: boolean;
    smsEnabled: boolean;
    telegramEnabled: boolean;
    telegramChatId: string | null;
  }>
): NotificationPreferences {
  const current = getOrCreateNotificationPreferences(userId);
  const nextChatId =
    patch.telegramChatId !== undefined
      ? patch.telegramChatId?.trim() || null
      : current.telegramChatId;

  const next: NotificationPreferences = {
    emailEnabled: patch.emailEnabled ?? current.emailEnabled,
    pushEnabled: patch.pushEnabled ?? current.pushEnabled,
    inAppEnabled: patch.inAppEnabled ?? current.inAppEnabled,
    soundEnabled: patch.soundEnabled ?? current.soundEnabled,
    // Keep SMS disabled unless an external SMS provider is configured
    smsEnabled: false,
    telegramEnabled: patch.telegramEnabled ?? current.telegramEnabled,
    telegramChatId: nextChatId,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO notification_preferences (
       user_id, email_enabled, push_enabled, in_app_enabled, sound_enabled, sms_enabled, telegram_enabled, telegram_chat_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       email_enabled = excluded.email_enabled,
       push_enabled = excluded.push_enabled,
       in_app_enabled = excluded.in_app_enabled,
       sound_enabled = excluded.sound_enabled,
       sms_enabled = excluded.sms_enabled,
       telegram_enabled = excluded.telegram_enabled,
       telegram_chat_id = excluded.telegram_chat_id,
       updated_at = excluded.updated_at`
  ).run(
    userId,
    next.emailEnabled ? 1 : 0,
    next.pushEnabled ? 1 : 0,
    next.inAppEnabled ? 1 : 0,
    next.soundEnabled ? 1 : 0,
    0,
    next.telegramEnabled ? 1 : 0,
    next.telegramChatId,
    next.updatedAt
  );

  return next;
}

export function savePushSubscription(params: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): { id: string; count: number } {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       last_used_at = excluded.last_used_at`
  ).run(
    id,
    params.userId,
    params.endpoint,
    params.p256dh,
    params.auth,
    params.userAgent ? params.userAgent.slice(0, 180) : null,
    now,
    now
  );

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(params.userId) as { cnt: number };

  return { id, count: countRow.cnt };
}

export function removePushSubscription(userId: string, endpoint?: string): number {
  if (endpoint) {
    const res = db
      .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .run(userId, endpoint);
    return Number(res.changes);
  }
  const res = db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
  return Number(res.changes);
}

export function listUserNotifications(
  userId: string,
  limit = 40
): { notifications: UserNotificationRecord[]; unreadCount: number } {
  const safeLimit = Math.max(1, Math.min(100, limit));
  const rows = db
    .prepare(
      `SELECT id, alert_event_id, symbol, title, message, condition_label,
              target_price, triggered_price, currency, is_read, read_at, channels_json, created_at
       FROM user_notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, safeLimit) as Array<{
    id: string;
    alert_event_id: string | null;
    symbol: string;
    title: string;
    message: string;
    condition_label: string | null;
    target_price: number | null;
    triggered_price: number | null;
    currency: string | null;
    is_read: number;
    read_at: string | null;
    channels_json: string;
    created_at: string;
  }>;

  const unreadRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM user_notifications WHERE user_id = ? AND is_read = 0')
    .get(userId) as { cnt: number };

  const notifications: UserNotificationRecord[] = rows.map((r) => {
    let channels: Record<string, string> = {};
    try {
      channels = JSON.parse(r.channels_json || '{}');
    } catch {
      channels = {};
    }
    return {
      id: r.id,
      alertEventId: r.alert_event_id,
      symbol: r.symbol,
      title: r.title,
      message: r.message,
      conditionLabel: r.condition_label,
      targetPrice: r.target_price,
      triggeredPrice: r.triggered_price,
      currency: r.currency,
      isRead: r.is_read === 1,
      readAt: r.read_at,
      channels,
      createdAt: r.created_at,
    };
  });

  return { notifications, unreadCount: unreadRow.cnt };
}

export function markNotificationRead(userId: string, notificationId: string): boolean {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      'UPDATE user_notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?'
    )
    .run(now, notificationId, userId);
  return Number(res.changes) > 0;
}

export function markAllNotificationsRead(userId: string): number {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      'UPDATE user_notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE user_id = ? AND is_read = 0'
    )
    .run(now, userId);
  return Number(res.changes);
}

export function deleteUserNotification(userId: string, notificationId: string): boolean {
  const res = db
    .prepare('DELETE FROM user_notifications WHERE id = ? AND user_id = ?')
    .run(notificationId, userId);
  return Number(res.changes) > 0;
}

export function getFreeEmailDailyUsage(): number {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const row = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM notification_delivery_log WHERE channel = 'email' AND status = 'sent' AND created_at >= ?"
    )
    .get(`${todayUtc}T00:00:00.000Z`) as { cnt: number };
  return row.cnt;
}

export function getNotificationChannelStatus(userId: string): NotificationChannelStatus {
  const contact = resolveAuthenticatedUserContact(userId);
  const authCaps = getAuthCapabilities();
  const subRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { cnt: number };
  const vapid = getOrCreateVapidKeys();

  const telegramStatus = getTelegramStatus();
  const prefs = getOrCreateNotificationPreferences(userId);
  const isAdmin = contact.role.toLowerCase() === 'admin';
  const hasUserChatId = Boolean(prefs.telegramChatId || (isAdmin && getLiveTelegramConfig().chatId));

  return {
    identifiedEmail: contact.targetEmail,
    emailVerified: contact.emailVerified,
    emailProviderConfigured: authCaps.emailConfigured,
    emailProviderName: authCaps.emailProvider,
    freeEmailDailyUsed: getFreeEmailDailyUsage(),
    freeEmailDailyLimit: config.notifications.freeEmailDailyLimit,
    pushConfigured: Boolean(vapid.publicKey),
    pushSubscriptionCount: subRow.cnt,
    telegramBotConfigured: telegramStatus.botConfigured,
    telegramUserLinked: hasUserChatId,
    telegramConfigured: telegramStatus.botConfigured && hasUserChatId,
    smsAvailable: false,
    smsNotice:
      'Optional SMS alerts require connecting an external SMS provider (such as Twilio or MSG91). Email, Browser Push, Sound, and In-App alerts work free out of the box.',
  };
}

function claimDeliveryChannel(
  userId: string,
  eventId: string,
  channel: 'in_app' | 'email' | 'push' | 'telegram'
): boolean {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO notification_delivery_log (
         id, user_id, alert_event_id, channel, status, detail, created_at
       ) VALUES (?, ?, ?, ?, 'skipped', 'processing', ?)`
    )
    .run(crypto.randomUUID(), userId, eventId, channel, now);
  return Number(res.changes) > 0;
}

function updateDeliveryStatus(
  eventId: string,
  channel: 'in_app' | 'email' | 'push' | 'telegram',
  status: 'sent' | 'skipped' | 'rate_limited' | 'failed',
  detail: string
): void {
  db.prepare(
    'UPDATE notification_delivery_log SET status = ?, detail = ? WHERE alert_event_id = ? AND channel = ?'
  ).run(status, detail.slice(0, 240), eventId, channel);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPriceAlertEmail(evt: TriggeredAlertEvent): {
  subject: string;
  text: string;
  html: string;
} {
  const assetLabel = evt.displayName ? `${evt.displayName} (${evt.symbol})` : evt.symbol;
  const conditionText =
    evt.conditionType === 'PRICE_ABOVE'
      ? 'Crossed Above Target'
      : evt.conditionType === 'PRICE_BELOW'
        ? 'Dropped Below Target'
        : evt.conditionType === 'PRICE_CROSS'
          ? evt.threshold !== undefined && evt.triggeredPrice >= evt.threshold
            ? 'Crossed Above Target'
            : 'Dropped Below Target'
          : 'Price Alert Triggered';
  const currency = evt.currency || 'USD';
  const targetStr = evt.threshold !== undefined ? `${evt.threshold} ${currency}` : 'Configured target';
  const currentStr = `${evt.triggeredPrice} ${currency}`;
  const triggerIso = evt.createdAt;
  const triggerReadable = new Date(triggerIso).toUTCString();

  const subject = `TradePilot Alert: ${assetLabel} hit ${currentStr}`;
  const text = [
    `TradePilot Price Alert Triggered`,
    `Asset: ${assetLabel}`,
    `Condition: ${conditionText}`,
    `Target Price: ${targetStr}`,
    `Current Price: ${currentStr}`,
    `Trigger Time: ${triggerReadable} (${triggerIso})`,
    evt.note ? `Note: ${evt.note}` : '',
    ``,
    evt.message,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `<div style="font-family:Inter,Arial,sans-serif;background:#0b111c;color:#e2e8f0;padding:24px;border-radius:12px;max-width:520px;border:1px solid #1e293b">
    <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#38bdf8;font-weight:700;margin-bottom:6px;">TradePilot Price Alert</div>
    <h2 style="margin:0 0 12px;color:#f8fafc;font-size:20px;">${escapeHtml(assetLabel)}</h2>
    <p style="margin:0 0 16px;font-size:13px;color:#cbd5e1;">${escapeHtml(evt.message)}</p>
    <table style="width:100%;border-collapse:collapse;background:#111a2b;border-radius:8px;overflow:hidden;font-size:13px;">
      <tr><td style="padding:10px 12px;color:#94a3b8;border-bottom:1px solid #1e293b;">Condition</td><td style="padding:10px 12px;color:#f8fafc;font-weight:600;text-align:right;border-bottom:1px solid #1e293b;">${escapeHtml(conditionText)}</td></tr>
      <tr><td style="padding:10px 12px;color:#94a3b8;border-bottom:1px solid #1e293b;">Target Price</td><td style="padding:10px 12px;color:#38bdf8;font-family:monospace;font-weight:600;text-align:right;border-bottom:1px solid #1e293b;">${escapeHtml(targetStr)}</td></tr>
      <tr><td style="padding:10px 12px;color:#94a3b8;border-bottom:1px solid #1e293b;">Current Price</td><td style="padding:10px 12px;color:#10b981;font-family:monospace;font-weight:700;text-align:right;border-bottom:1px solid #1e293b;">${escapeHtml(currentStr)}</td></tr>
      <tr><td style="padding:10px 12px;color:#94a3b8;">Triggered At</td><td style="padding:10px 12px;color:#cbd5e1;font-family:monospace;font-size:11px;text-align:right;">${escapeHtml(triggerReadable)}</td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:11px;color:#64748b;">Sent automatically to your verified TradePilot account email. Manage alert channels anytime in Profile &amp; Settings.</p>
  </div>`;

  return { subject, text, html };
}

export async function dispatchNotificationForEvent(
  evt: TriggeredAlertEvent,
  options?: { isTest?: boolean }
): Promise<{
  notification: UserNotificationRecord | null;
  channels: { inApp: string; email: string; push: string };
}> {
  const contact = resolveAuthenticatedUserContact(evt.userId);
  if (!contact.userFound) {
    return {
      notification: null,
      channels: { inApp: 'skipped_no_user', email: 'skipped_no_user', push: 'skipped_no_user' },
    };
  }

  const prefs = getOrCreateNotificationPreferences(evt.userId);
  const conditionLabel =
    evt.conditionType === 'PRICE_ABOVE'
      ? `Price Above ${evt.threshold ?? ''}`
      : evt.conditionType === 'PRICE_BELOW'
        ? `Price Below ${evt.threshold ?? ''}`
        : evt.conditionType === 'PRICE_CROSS'
          ? `Price Crossed ${evt.threshold ?? ''}`
          : options?.isTest
            ? 'Test Alert'
            : 'Price Alert';
  const title = `${evt.displayName ? `${evt.displayName} (${evt.symbol})` : evt.symbol} Alert`;
  const channelSummary: { inApp: string; email: string; push: string; telegram?: string } = {
    inApp: 'skipped',
    email: 'skipped',
    push: 'skipped',
  };

  let createdNotification: UserNotificationRecord | null = null;

  // 1. In-App Notification + WebSocket push
  if (prefs.inAppEnabled && claimDeliveryChannel(evt.userId, evt.id, 'in_app')) {
    const notifId = crypto.randomUUID();
    const initialChannels = { inApp: 'sent', email: 'pending', push: 'pending' };
    try {
      db.prepare(
        `INSERT INTO user_notifications (
           id, user_id, alert_event_id, symbol, title, message, condition_label,
           target_price, triggered_price, currency, is_read, read_at, channels_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
      ).run(
        notifId,
        evt.userId,
        options?.isTest ? null : evt.id,
        evt.symbol,
        title,
        evt.message,
        conditionLabel,
        evt.threshold ?? null,
        evt.triggeredPrice,
        evt.currency ?? null,
        JSON.stringify(initialChannels),
        evt.createdAt
      );

      channelSummary.inApp = 'sent';
      updateDeliveryStatus(evt.id, 'in_app', 'sent', 'Stored in-app notification');

      createdNotification = {
        id: notifId,
        alertEventId: options?.isTest ? null : evt.id,
        symbol: evt.symbol,
        title,
        message: evt.message,
        conditionLabel,
        targetPrice: evt.threshold ?? null,
        triggeredPrice: evt.triggeredPrice,
        currency: evt.currency ?? null,
        isRead: false,
        readAt: null,
        channels: initialChannels,
        createdAt: evt.createdAt,
      };
    } catch (err) {
      channelSummary.inApp = 'failed';
      updateDeliveryStatus(
        evt.id,
        'in_app',
        'failed',
        err instanceof Error ? err.message : 'Failed to store notification'
      );
    }
  } else if (!prefs.inAppEnabled) {
    channelSummary.inApp = 'disabled_by_user';
  } else {
    channelSummary.inApp = 'duplicate_prevented';
  }

  // 2. Free Email Notification (to THIS user's verified/registered email only)
  if (prefs.emailEnabled && claimDeliveryChannel(evt.userId, evt.id, 'email')) {
    if (!contact.targetEmail || !contact.emailVerified) {
      channelSummary.email = 'skipped_no_verified_email';
      updateDeliveryStatus(
        evt.id,
        'email',
        'skipped',
        'No verified account email found for authenticated user.'
      );
    } else {
      const dailyUsed = getFreeEmailDailyUsage();
      const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
      const userHourlyRow = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM notification_delivery_log WHERE user_id = ? AND channel = 'email' AND status = 'sent' AND created_at >= ?"
        )
        .get(evt.userId, oneHourAgo) as { cnt: number };

      if (dailyUsed >= config.notifications.freeEmailDailyLimit) {
        channelSummary.email = 'rate_limited_daily';
        updateDeliveryStatus(
          evt.id,
          'email',
          'rate_limited',
          `Free-tier daily email limit (${config.notifications.freeEmailDailyLimit}) reached.`
        );
      } else if (userHourlyRow.cnt >= config.notifications.userAlertEmailHourlyLimit) {
        channelSummary.email = 'rate_limited_user_hourly';
        updateDeliveryStatus(
          evt.id,
          'email',
          'rate_limited',
          `Hourly alert email limit (${config.notifications.userAlertEmailHourlyLimit}/hr) reached.`
        );
      } else {
        try {
          const emailPayload = formatPriceAlertEmail(evt);
          const sent = await sendTransactionalEmail({
            to: contact.targetEmail,
            subject: emailPayload.subject,
            text: emailPayload.text,
            html: emailPayload.html,
          });
          channelSummary.email = `sent_${sent.deliveryMode.toLowerCase()}`;
          updateDeliveryStatus(evt.id, 'email', 'sent', `Delivered via ${sent.deliveryMode}`);
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Email provider failed';
          channelSummary.email = 'failed';
          updateDeliveryStatus(evt.id, 'email', 'failed', reason);
          logStructured('warn', 'ALERT_EMAIL_FAILED', {
            userId: evt.userId,
            symbol: evt.symbol,
            reason,
          });
        }
      }
    }
  } else if (!prefs.emailEnabled) {
    channelSummary.email = 'disabled_by_user';
  }

  // 3. Free Browser Web Push Notifications
  if (prefs.pushEnabled && claimDeliveryChannel(evt.userId, evt.id, 'push')) {
    const subs = db
      .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
      .all(evt.userId) as Array<{
      id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }>;

    if (subs.length === 0) {
      channelSummary.push = 'skipped_no_subscriptions';
      updateDeliveryStatus(evt.id, 'push', 'skipped', 'No browser push subscriptions registered.');
    } else {
      let deliveredCount = 0;
      let lastErr = '';
      for (const sub of subs) {
        const res = await sendWebPushNotification(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          {
            title,
            body: evt.message,
            symbol: evt.symbol,
            triggeredPrice: evt.triggeredPrice,
            targetPrice: evt.threshold ?? null,
            tag: `tradepilot-alert-${evt.alertId}`,
            url: `/?symbol=${encodeURIComponent(evt.symbol)}&view=ALERTS`,
            timestamp: evt.createdAt,
          }
        );
        if (res.ok) {
          deliveredCount += 1;
          db.prepare('UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?').run(
            new Date().toISOString(),
            sub.id
          );
        } else {
          lastErr = res.error || `HTTP ${res.status}`;
          if (res.gone) {
            db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
          }
        }
      }
      if (deliveredCount > 0) {
        channelSummary.push = `sent_${deliveredCount}`;
        updateDeliveryStatus(evt.id, 'push', 'sent', `Delivered to ${deliveredCount} subscription(s)`);
      } else {
        channelSummary.push = 'failed';
        updateDeliveryStatus(evt.id, 'push', 'failed', lastErr || 'All push deliveries failed');
      }
    }
  } else if (!prefs.pushEnabled) {
    channelSummary.push = 'disabled_by_user';
  }

  // 4. Per-User Telegram Bot Notification (strictly to THIS user's configured Telegram Chat ID; admin fallback only for owner admin)
  const isAdminOwner = contact.role.toLowerCase() === 'admin';
  const resolvedChatId =
    prefs.telegramChatId || (isAdminOwner ? getLiveTelegramConfig().chatId : '');

  if (
    !options?.isTest &&
    prefs.telegramEnabled &&
    resolvedChatId &&
    getTelegramStatus().botConfigured &&
    claimDeliveryChannel(evt.userId, evt.id, 'telegram')
  ) {
    const tgRes = await sendPriceAlertToTelegram(evt, {
      chatId: resolvedChatId,
      allowGlobalAdminFallback: isAdminOwner,
    });
    if (tgRes.ok) {
      channelSummary.telegram = 'sent';
      updateDeliveryStatus(evt.id, 'telegram', 'sent', 'Delivered via Telegram Bot API');
    } else {
      channelSummary.telegram = 'failed';
      updateDeliveryStatus(
        evt.id,
        'telegram',
        'failed',
        tgRes.error || 'Telegram delivery failed'
      );
    }
  } else if (!options?.isTest && prefs.telegramEnabled && !resolvedChatId) {
    channelSummary.telegram = 'skipped_no_telegram_chat_id';
  } else if (!options?.isTest && !prefs.telegramEnabled) {
    channelSummary.telegram = 'disabled_by_user';
  }

  // Persist final channel summary on the in-app notification row & broadcast via WebSocket
  if (createdNotification) {
    createdNotification.channels = channelSummary;
    db.prepare('UPDATE user_notifications SET channels_json = ? WHERE id = ?').run(
      JSON.stringify(channelSummary),
      createdNotification.id
    );
    if (realtimeNotificationDispatcher) {
      realtimeNotificationDispatcher(evt.userId, {
        type: 'NOTIFICATION',
        notification: createdNotification,
        soundEnabled: prefs.soundEnabled,
      });
    }
  }

  return { notification: createdNotification, channels: channelSummary };
}

export async function dispatchNotificationsForTriggeredAlerts(
  events: TriggeredAlertEvent[]
): Promise<void> {
  for (const evt of events) {
    try {
      await dispatchNotificationForEvent(evt);
    } catch (err) {
      logStructured('warn', 'ALERT_NOTIFICATION_DISPATCH_ERROR', {
        userId: evt.userId,
        eventId: evt.id,
        message: err instanceof Error ? err.message : 'Unknown notification error',
      });
    }
  }
}
