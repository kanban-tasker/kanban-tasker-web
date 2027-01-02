self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.origin === self.location.origin && event.data?.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const title = payload.title || 'Kanban Tasker';
  const data = payload.data || {};
  if (isExpiredReminder(data, Date.now())) {
    event.waitUntil(Promise.resolve());
    return;
  }

  const reminderTag = data.reminderJobId
    ? `kanban-reminder-${data.reminderJobId}`
    : data.taskId && data.notifyAt
      ? `kanban-task-${data.taskId}-${data.notifyAt}`
      : undefined;
  const options = {
    body: payload.body || 'You have a task reminder.',
    data,
    icon: '/favicon.png',
    tag: reminderTag,
    renotify: Boolean(reminderTag),
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

const LEGACY_REMINDER_FRESHNESS_MS = 2 * 60 * 60 * 1000;

function isExpiredReminder(data, now) {
  const isReminder = data && Object.prototype.hasOwnProperty.call(data, 'reminderJobId');
  if (!isReminder) {
    return false;
  }

  const explicitExpiry = parseTimestamp(data.expiresAt);
  if (explicitExpiry !== null) {
    return explicitExpiry <= now;
  }

  const notifyAt = parseTimestamp(data.notifyAt);
  return notifyAt === null || notifyAt + LEGACY_REMINDER_FRESHNESS_MS <= now;
}

function parseTimestamp(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = normalizeRoute(event.notification.data?.route);
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ includeUncontrolled: true, type: 'window' });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) {
          await client.navigate(route);
        }
        return;
      }
    }

    await clients.openWindow(route);
  })());
});

function normalizeRoute(route) {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//') ||
      /[\\\u0000-\u001f\u007f]/.test(route)) {
    return '/';
  }

  try {
    const target = new URL(route, self.location.origin);
    return target.origin === self.location.origin ? route : '/';
  } catch {
    return '/';
  }
}
