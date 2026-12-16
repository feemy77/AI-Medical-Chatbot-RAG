// Push payloads intentionally contain no patient or medicine details.
self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('Medicine reminder', {
    body: 'Open MedAssist to review your reminder.',
    tag: 'medassist-medicine-reminder',
    data: { url: '/dashboard' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL('/dashboard', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.navigate(url);
      return existing.focus();
    }
    return self.clients.openWindow(url);
  })());
});
