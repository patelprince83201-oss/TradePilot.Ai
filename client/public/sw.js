/* TradePilot Service Worker for Free Web Push Price Alert Notifications */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'TradePilot Price Alert',
    body: 'One of your configured price alerts has triggered.',
    symbol: 'BTCUSDT',
    tag: 'tradepilot-alert',
    url: '/?view=ALERTS',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = {
        ...data,
        ...parsed,
      };
    } catch {
      try {
        data.body = event.data.text() || data.body;
      } catch {
        // Ignore unparseable payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'TradePilot Alert', {
      body: data.body,
      tag: data.tag || 'tradepilot-alert',
      renotify: true,
      requireInteraction: false,
      data: {
        url: data.url || '/?view=ALERTS',
        symbol: data.symbol,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || '/?view=ALERTS';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
