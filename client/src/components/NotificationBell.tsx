import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Mail,
  Send,
  Settings,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { NotificationPreferences, UserNotificationRecord } from '../types';
import { playAlertNotificationSound } from '../utils/notificationSound';

interface NotificationBellProps {
  isAuthenticated: boolean;
  notifications: UserNotificationRecord[];
  unreadCount: number;
  preferences: NotificationPreferences | null;
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onDeleteNotification: (id: string) => Promise<void>;
  onToggleSound: (next: boolean) => Promise<void>;
  onSendTest: () => Promise<void>;
  onOpenSettings: () => void;
  onSelectSymbol?: (symbol: string) => void;
  onRequireAuth: () => void;
}

export function NotificationBell({
  isAuthenticated,
  notifications,
  unreadCount,
  preferences,
  onMarkRead,
  onMarkAllRead,
  onDeleteNotification,
  onToggleSound,
  onSendTest,
  onOpenSettings,
  onSelectSymbol,
  onRequireAuth,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const soundOn = preferences?.soundEnabled ?? true;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!isAuthenticated) {
            onRequireAuth();
            return;
          }
          setOpen((v) => !v);
        }}
        title={
          isAuthenticated
            ? `Notifications (${unreadCount} unread)`
            : 'Sign in to view notifications & alerts'
        }
        aria-label={`Notifications (${unreadCount} unread)`}
        className="tp-press relative h-8 w-8 inline-flex items-center justify-center rounded-lg border tp-border tp-inset tp-muted hover:tp-text hover:border-sky-500/40 cursor-pointer"
      >
        {unreadCount > 0 ? (
          <BellRing className="w-4 h-4 text-amber-400" />
        ) : (
          <Bell className="w-4 h-4" />
        )}
        {isAuthenticated && unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-mono font-bold inline-flex items-center justify-center shadow"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && isAuthenticated && (
        <div
          data-testid="notification-bell-popover"
          className="fixed inset-x-3 top-14 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-xl border tp-border tp-surface shadow-2xl z-50 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b tp-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-sky-400" />
              <span className="text-xs font-semibold tp-text">Notifications</span>
              {unreadCount > 0 && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={async () => {
                  const next = !soundOn;
                  await onToggleSound(next);
                  if (next) {
                    void playAlertNotificationSound();
                  }
                }}
                title={soundOn ? 'Mute notification chime' : 'Enable notification chime'}
                className="p-1.5 rounded-md tp-muted hover:tp-text hover:bg-slate-500/10 cursor-pointer"
              >
                {soundOn ? (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void onMarkAllRead()}
                  title="Mark all as read"
                  className="p-1.5 rounded-md tp-muted hover:tp-text hover:bg-slate-500/10 cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                title="Alert Settings & Notification Channels"
                className="p-1.5 rounded-md tp-muted hover:tp-text hover:bg-slate-500/10 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/40">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-2">
                <Bell className="w-6 h-6 tp-dim mx-auto opacity-60" />
                <p className="text-xs tp-muted">No alert notifications yet.</p>
                <p className="text-[11px] tp-dim">
                  Triggered price alerts appear here in real time.
                </p>
              </div>
            ) : (
              notifications.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!item.isRead) void onMarkRead(item.id);
                    if (onSelectSymbol && item.symbol) {
                      onSelectSymbol(item.symbol);
                      setOpen(false);
                    }
                  }}
                  className={`px-3.5 py-2.5 flex items-start justify-between gap-2.5 cursor-pointer transition-colors ${
                    item.isRead
                      ? 'hover:bg-slate-500/5 opacity-80'
                      : 'bg-sky-500/8 hover:bg-sky-500/12'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {!item.isRead && (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                      )}
                      <span className="text-xs font-semibold tp-text truncate">
                        {item.title}
                      </span>
                    </div>
                    <p className="text-[11px] tp-muted mt-0.5 leading-snug">{item.message}</p>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-mono tp-dim">
                      <span>{new Date(item.createdAt).toLocaleString()}</span>
                      {item.channels?.email?.startsWith('sent_') && (
                        <span className="inline-flex items-center gap-0.5 text-emerald-400">
                          <Mail className="w-2.5 h-2.5" /> Email
                        </span>
                      )}
                      {item.channels?.push?.startsWith('sent_') && (
                        <span className="text-sky-400">Push</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDeleteNotification(item.id);
                    }}
                    title="Delete notification"
                    className="p-1 rounded tp-dim hover:text-rose-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="px-3.5 py-2 border-t tp-border flex items-center justify-between gap-2 bg-slate-950/20">
            <button
              type="button"
              disabled={testing}
              onClick={async () => {
                setTesting(true);
                try {
                  await onSendTest();
                } finally {
                  setTesting(false);
                }
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-400 hover:text-sky-300 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              {testing ? 'Sending test…' : 'Send Test Alert'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="text-[11px] font-medium text-sky-400 hover:underline cursor-pointer"
            >
              Alert Settings →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
