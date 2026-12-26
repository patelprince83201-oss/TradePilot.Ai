import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Info,
  Mail,
  MessageSquareOff,
  Send,
  Volume2,
} from 'lucide-react';
import { api } from '../api';
import type {
  NotificationChannelStatus,
  NotificationPreferences,
  UserNotificationRecord,
  UserProfile,
} from '../types';
import { playAlertNotificationSound } from '../utils/notificationSound';
import {
  getBrowserNotificationPermission,
  isWebPushSupported,
  subscribeBrowserToWebPush,
  unsubscribeBrowserFromWebPush,
} from '../utils/pushClient';

interface NotificationSettingsCardProps {
  user: UserProfile | null;
  symbol?: string;
  compact?: boolean;
  onRequireAuth: () => void;
  onNotificationReceived?: (
    notif: UserNotificationRecord,
    soundEnabled: boolean
  ) => void;
}

export function NotificationSettingsCard({
  user,
  symbol,
  compact = false,
  onRequireAuth,
  onNotificationReceived,
}: NotificationSettingsCardProps) {
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [status, setStatus] = useState<NotificationChannelStatus | null>(null);
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramChatIdInput, setTelegramChatIdInput] = useState('');
  const [telegramStatusMsg, setTelegramStatusMsg] = useState('');
  const [telegramErrorMsg, setTelegramErrorMsg] = useState('');
  const [telegramLastFailed, setTelegramLastFailed] = useState(false);

  async function refreshSettings() {
    if (!user) return;
    try {
      const res = await api.getNotificationPreferences();
      setPrefs(res.preferences);
      setStatus(res.channelStatus);
      setTelegramChatIdInput(res.preferences.telegramChatId || '');
      setBrowserPerm(getBrowserNotificationPermission());
    } catch {
      // Ignore transient error
    }
  }

  useEffect(() => {
    void refreshSettings();
  }, [user?.id]);

  async function updatePref(
    patch: Partial<
      Pick<
        NotificationPreferences,
        'emailEnabled' | 'pushEnabled' | 'inAppEnabled' | 'soundEnabled' | 'telegramEnabled' | 'telegramChatId'
      >
    >
  ) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const res = await api.updateNotificationPreferences(patch);
      setPrefs(res.preferences);
      setStatus(res.channelStatus);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save notification preference.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleEnablePush() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const res = await subscribeBrowserToWebPush();
      setBrowserPerm(res.permission);
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not enable Browser Push Notifications.');
        return;
      }
      await api.updateNotificationPreferences({ pushEnabled: true });
      await refreshSettings();
      setFeedback('Browser Push Notifications enabled for this device (free VAPID Web Push).');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisablePush() {
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await unsubscribeBrowserFromWebPush();
      await api.updateNotificationPreferences({ pushEnabled: false });
      await refreshSettings();
      setFeedback('Browser Push Notifications disabled.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAlert() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const res = await api.sendTestNotification(symbol);
      if (res.notification && onNotificationReceived) {
        onNotificationReceived(res.notification, prefs?.soundEnabled ?? true);
      } else if (prefs?.soundEnabled) {
        void playAlertNotificationSound();
      }
      await refreshSettings();
      setFeedback(
        `Test sent — In-App: ${res.channels.inApp}, Email: ${res.channels.email}, Push: ${res.channels.push}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send test alert.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestTelegram() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setTelegramBusy(true);
    setTelegramStatusMsg('');
    setTelegramErrorMsg('');
    setTelegramLastFailed(false);
    try {
      const res = await api.sendTelegramTest();
      await refreshSettings();
      setTelegramLastFailed(false);
      setTelegramStatusMsg(
        res.messageId
          ? `${res.message} (Message ID: ${res.messageId})`
          : res.message
      );
    } catch (err) {
      setTelegramLastFailed(true);
      setTelegramErrorMsg(
        err instanceof Error ? err.message : 'Failed to deliver Telegram test message.'
      );
    } finally {
      setTelegramBusy(false);
    }
  }

  async function handleSaveTelegramChatId(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setTelegramBusy(true);
    setTelegramStatusMsg('');
    setTelegramErrorMsg('');
    setTelegramLastFailed(false);
    try {
      const cleaned = telegramChatIdInput.trim();
      const res = await api.updateNotificationPreferences({
        telegramChatId: cleaned ? cleaned : null,
      });
      setPrefs(res.preferences);
      setStatus(res.channelStatus);
      setTelegramChatIdInput(res.preferences.telegramChatId || '');
      setTelegramStatusMsg(
        cleaned
          ? 'Your personal Telegram Chat ID has been saved.'
          : 'Telegram Chat ID unlinked from your account.'
      );
    } catch (err) {
      setTelegramLastFailed(true);
      setTelegramErrorMsg(
        err instanceof Error ? err.message : 'Unable to save Telegram Chat ID.'
      );
    } finally {
      setTelegramBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="rounded-xl border tp-border tp-surface p-5 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold tp-text flex items-center gap-2">
            <BellRing className="w-4 h-4 text-sky-400" />
            Free Notification Channels
          </h3>
          <p className="text-xs tp-muted mt-0.5">
            Sign in to configure Email, Browser Push, Telegram, Sound, and In-App price alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const pushSupported = isWebPushSupported();
  const canTestTelegram = user.role === 'admin' || Boolean(prefs?.telegramChatId);

  return (
    <div className="rounded-xl border tp-border tp-surface p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold tp-text">
              Free Notification System (Email, Browser Push, In-App &amp; Sound)
            </h3>
          </div>
          <p className="text-xs tp-muted mt-0.5">
            Identified recipient:{' '}
            <span className="font-mono tp-text">
              {status?.identifiedEmail
                ? `${status.identifiedEmail} ${status.emailVerified ? '✓ Verified' : '(Unverified)'}`
                : 'No email linked to this account yet'}
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleTestAlert}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          Send Test Notification
        </button>
      </div>

      <div className={`grid gap-3 ${compact ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2'}`}>
        {/* Email Alerts */}
        <div className="rounded-lg border tp-border tp-inset p-3.5 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <Mail className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-semibold tp-text">Free Email Alerts</div>
                <p className="text-[11px] tp-muted mt-0.5">
                  Sends target price, current price &amp; timestamp to your verified account email.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Enable Email Alerts"
              checked={prefs?.emailEnabled ?? true}
              disabled={busy}
              onChange={(e) => void updatePref({ emailEnabled: e.target.checked })}
              className="w-4 h-4 accent-emerald-500 cursor-pointer"
            />
          </div>
          <div className="text-[10px] font-mono tp-dim flex items-center justify-between pt-1 border-t tp-border">
            <span>
              Provider: {status?.emailProviderName === 'resend' ? 'Resend Free Tier' : 'SMTP'} (
              {status?.emailProviderConfigured ? 'Configured' : 'Awaiting server key'})
            </span>
            <span>
              {status?.freeEmailDailyUsed ?? 0}/{status?.freeEmailDailyLimit ?? 90} today
            </span>
          </div>
        </div>

        {/* Browser Push */}
        <div className="rounded-lg border tp-border tp-inset p-3.5 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-semibold tp-text">Browser Push Notifications</div>
                <p className="text-[11px] tp-muted mt-0.5">
                  Free VAPID Service Worker push alerts even when tab is minimized or closed.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Enable Browser Push Alerts"
              checked={prefs?.pushEnabled ?? true}
              disabled={busy}
              onChange={(e) => void updatePref({ pushEnabled: e.target.checked })}
              className="w-4 h-4 accent-sky-500 cursor-pointer"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t tp-border">
            <span className="text-[10px] font-mono tp-dim">
              Permission: {browserPerm} · Active devices: {status?.pushSubscriptionCount ?? 0}
            </span>
            {pushSupported && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleEnablePush}
                  className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 text-[10px] font-semibold cursor-pointer"
                >
                  Enable Push Here
                </button>
                {(status?.pushSubscriptionCount ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDisablePush}
                    className="px-2 py-0.5 rounded bg-slate-500/15 tp-muted hover:text-rose-400 text-[10px] cursor-pointer"
                  >
                    Unsubscribe
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* In-App Alerts */}
        <div className="rounded-lg border tp-border tp-inset p-3.5 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-semibold tp-text">In-App Real-Time Notifications</div>
              <p className="text-[11px] tp-muted mt-0.5">
                Instant WebSocket notifications, unread badge count, and header notification bell.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Enable In-App Notifications"
            checked={prefs?.inAppEnabled ?? true}
            disabled={busy}
            onChange={(e) => void updatePref({ inAppEnabled: e.target.checked })}
            className="w-4 h-4 accent-amber-500 cursor-pointer"
          />
        </div>

        {/* Notification Sound */}
        <div className="rounded-lg border tp-border tp-inset p-3.5 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Volume2 className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-semibold tp-text">Notification Sound Chime</div>
              <p className="text-[11px] tp-muted mt-0.5">
                Plays a soft chime inside TradePilot when a new alert triggers.
              </p>
              <button
                type="button"
                onClick={() => void playAlertNotificationSound()}
                className="mt-1.5 text-[10px] font-mono text-purple-400 hover:underline cursor-pointer"
              >
                Preview Sound →
              </button>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Enable Notification Sound"
            checked={prefs?.soundEnabled ?? true}
            disabled={busy}
            onChange={(e) => void updatePref({ soundEnabled: e.target.checked })}
            className="w-4 h-4 accent-purple-500 cursor-pointer"
          />
        </div>
      </div>

      {/* Telegram Notifications */}
      <div
        data-testid="telegram-notifications-section"
        className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <Send className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-semibold tp-text flex flex-wrap items-center gap-2">
                <span>Telegram Notifications</span>
                <span
                  data-testid="telegram-connection-status"
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                    telegramLastFailed
                      ? 'bg-rose-500/15 border-rose-500/35 text-rose-400'
                      : status?.telegramConfigured
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                        : 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                  }`}
                >
                  {telegramLastFailed
                    ? 'Connection Failed'
                    : status?.telegramConfigured
                      ? 'Connected'
                      : 'Not Connected'}
                </span>
              </div>
              <p className="text-[11px] tp-muted mt-0.5">
                Automatically sends chart price alert crossings strictly to your own Telegram Chat ID from the backend (even when the browser is closed).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[11px] tp-muted cursor-pointer">
              <input
                type="checkbox"
                aria-label="Enable Telegram Notifications"
                checked={prefs?.telegramEnabled ?? true}
                disabled={busy || telegramBusy}
                onChange={(e) => void updatePref({ telegramEnabled: e.target.checked })}
                className="w-4 h-4 accent-sky-500 cursor-pointer"
              />
              <span>Enabled</span>
            </label>
            <button
              type="button"
              data-testid="test-telegram-btn"
              disabled={telegramBusy || busy || !canTestTelegram}
              onClick={() => void handleTestTelegram()}
              title={
                canTestTelegram
                  ? 'Send a live verification message to your configured Telegram account'
                  : 'Save your Telegram Chat ID first to test delivery'
              }
              className="tp-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              {telegramBusy ? 'Testing Telegram...' : 'Test Telegram Connection'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveTelegramChatId} className="flex flex-wrap items-center gap-2 pt-1 border-t tp-border">
          <label className="text-[11px] tp-muted font-medium shrink-0" htmlFor="tp-telegram-chat-id">
            Your Telegram Chat ID:
          </label>
          <input
            id="tp-telegram-chat-id"
            data-testid="telegram-chat-id-input"
            type="text"
            inputMode="numeric"
            value={telegramChatIdInput}
            onChange={(e) => setTelegramChatIdInput(e.target.value)}
            placeholder="Numeric ID (e.g. 123456789)"
            className="flex-1 min-w-[180px] max-w-xs px-2.5 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-text font-mono focus:outline-none focus:border-sky-500/50"
          />
          <button
            type="submit"
            data-testid="save-telegram-chat-id-btn"
            disabled={telegramBusy || busy}
            className="tp-press px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Save Chat ID
          </button>
          <span className="text-[10px] tp-dim">
            {prefs?.telegramChatId
              ? 'Linked to your account'
              : user.role === 'admin'
                ? 'Optional override (uses server TELEGRAM_CHAT_ID if blank)'
                : 'Get your numeric ID from @userinfobot on Telegram'}
          </span>
        </form>

        {telegramStatusMsg && (
          <div
            data-testid="telegram-test-success"
            className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 flex items-center gap-2"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{telegramStatusMsg}</span>
          </div>
        )}

        {telegramErrorMsg && (
          <div
            data-testid="telegram-test-error"
            className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2"
          >
            {telegramErrorMsg}
          </div>
        )}
      </div>

      {/* Honest Optional SMS Notice */}
      <div className="rounded-lg border tp-border bg-slate-500/5 px-3.5 py-2.5 flex items-start gap-2 text-[11px] tp-muted">
        <MessageSquareOff className="w-4 h-4 tp-dim shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold tp-text">SMS Alerts (Optional · Disabled):</span>{' '}
          {status?.smsNotice ||
            'Actual SMS delivery requires connecting an external SMS provider (such as Twilio or MSG91). Email, Browser Push, Sound, and In-App alerts are active without an SMS provider.'}
        </div>
      </div>

      {feedback && (
        <div className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 flex items-center gap-2">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
