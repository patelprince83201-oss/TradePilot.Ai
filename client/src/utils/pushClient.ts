import { api } from '../api';

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getOrRegisterServiceWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/sw.js');
  if (existing) {
    await navigator.serviceWorker.ready;
    return existing;
  }
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function subscribeBrowserToWebPush(): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  subscriptionCount?: number;
  error?: string;
}> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      error: 'Browser Push Notifications require a browser supporting Service Workers & Push API.',
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      error:
        permission === 'denied'
          ? 'Browser notifications are blocked for this site. Allow notifications in browser site settings.'
          : 'Notification permission was dismissed.',
    };
  }

  try {
    const reg = await getOrRegisterServiceWorker();
    const { publicKey } = await api.getVapidPublicKey();

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }

    const json = sub.toJSON();
    const p256dh = json.keys?.p256dh || arrayBufferToBase64Url(sub.getKey('p256dh'));
    const auth = json.keys?.auth || arrayBufferToBase64Url(sub.getKey('auth'));

    if (!sub.endpoint || !p256dh || !auth) {
      return {
        ok: false,
        permission,
        error: 'Browser returned an incomplete Web Push subscription.',
      };
    }

    const saved = await api.subscribePush({
      endpoint: sub.endpoint,
      keys: { p256dh, auth },
    });

    return {
      ok: true,
      permission,
      subscriptionCount: saved.subscriptionCount,
    };
  } catch (err) {
    return {
      ok: false,
      permission,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to activate browser push notifications.',
    };
  }
}

export async function unsubscribeBrowserFromWebPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      await api.unsubscribePush(endpoint).catch(() => {});
    } else {
      await api.unsubscribePush().catch(() => {});
    }
  } catch {
    // Best-effort cleanup
  }
}
