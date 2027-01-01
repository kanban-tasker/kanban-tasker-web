import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';

type WorkerEvent = {
  origin?: string;
  data?: { json: () => unknown } | { type: string };
  notification?: { close: () => void; data: { route: unknown } };
  waitUntil: (value: Promise<unknown>) => void;
};

function worker(existingClient?: { focus: () => Promise<void>; navigate: (route: string) => Promise<void> }) {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const showNotification = vi.fn(async (_title: string, _options: NotificationOptions) => {});
  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});
  const openWindow = vi.fn(async (_route: string) => {});

  vm.runInNewContext(readFileSync(new URL('../../public/push-sw.js', import.meta.url), 'utf8'), {
    self: {
      addEventListener: (name: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(name, handler),
      skipWaiting,
      clients: { claim },
      registration: { showNotification },
      location: { origin: 'https://qualification.example' },
    },
    clients: { matchAll: async () => existingClient ? [existingClient] : [], openWindow },
    URL,
    Promise,
    Date,
    Number,
    Object,
  });

  async function dispatch(name: string, values: Omit<WorkerEvent, 'waitUntil'> = {}) {
    const handler = handlers.get(name);

    if (!handler) throw new Error(`Missing worker handler: ${name}`);

    let pending: Promise<unknown> = Promise.resolve();

    handler({
      ...values,
      waitUntil: (value) => {
        pending = value;
      },
    });
    await pending;
  }

  return { dispatch, showNotification, skipWaiting, claim, openWindow };
}

it('activates updated worker behavior immediately', async () => {
  const w = worker();

  await w.dispatch('install');
  await w.dispatch('activate');

  expect(w.skipWaiting).toHaveBeenCalledOnce();
  expect(w.claim).toHaveBeenCalledOnce();
});

it('honors activation requests only from the worker origin', async () => {
  const w = worker();
  const data = { type: 'SKIP_WAITING' };

  await w.dispatch('message', { data });
  await w.dispatch('message', { origin: 'https://other.example', data });
  await w.dispatch('message', { origin: 'https://qualification.example', data: { type: 'OTHER' } });
  expect(w.skipWaiting).not.toHaveBeenCalled();

  await w.dispatch('message', { origin: 'https://qualification.example', data });
  expect(w.skipWaiting).toHaveBeenCalledOnce();
});

it('keeps fresh reminders distinct and drops expired or malformed reminder data', async () => {
  const w = worker();
  const now = Date.now();
  const push = (payload: unknown) => w.dispatch('push', { data: { json: () => payload } });

  await push({
    title: 'Fresh',
    data: {
      reminderJobId: 1,
      notifyAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 60_000).toISOString(),
    },
  });

  expect(w.showNotification.mock.calls[0][1].tag).toBe('kanban-reminder-1');
  expect(w.showNotification.mock.calls[0][1].icon).toBe('/favicon.png');

  for (const data of [
    { reminderJobId: 2, expiresAt: new Date(now).toISOString() },
    { reminderJobId: 3, notifyAt: new Date(now - 7_200_000).toISOString() },
    { reminderJobId: 4 },
  ])
    await push({ title: 'Discard', data });

  expect(w.showNotification).toHaveBeenCalledTimes(1);

  const notifyAt = new Date(now).toISOString();

  await push({ title: 'Legacy tag', data: { taskId: 9, notifyAt } });

  expect(w.showNotification.mock.calls[1][1].tag).toBe(`kanban-task-9-${notifyAt}`);

  await push({ title: 'Generic', data: { route: '/' } });

  expect(w.showNotification).toHaveBeenCalledTimes(3);
  expect(w.showNotification.mock.calls[2][0]).toBe('Generic');
});

const notificationRoutes: { route: unknown; expected: string }[] = [
  { route: '/', expected: '/' },
  { route: '/boards?taskId=1#card', expected: '/boards?taskId=1#card' },
  { route: '/.//untrusted.test', expected: '/.//untrusted.test' },
  { route: '//untrusted.test', expected: '/' },
  { route: 'https://untrusted.test', expected: '/' },
  { route: '/\\untrusted.test', expected: '/' },
  { route: '/\n/untrusted.test', expected: '/' },
  { route: '/\r/untrusted.test', expected: '/' },
  { route: '/\t/untrusted.test', expected: '/' },
  { route: '/\0/untrusted.test', expected: '/' },
  { route: '/\x7f/untrusted.test', expected: '/' },
  { route: undefined, expected: '/' },
  { route: 42, expected: '/' },
];

it.each(notificationRoutes.flatMap((value) => [
  { ...value, existing: false },
  { ...value, existing: true },
]))('keeps notification navigation same-origin ($route, existing=$existing)', async ({ route, expected, existing }) => {
  const focus = vi.fn(async () => {});
  const navigate = vi.fn(async (_route: string) => {});
  const w = worker(existing ? { focus, navigate } : undefined);
  const close = vi.fn();

  await w.dispatch('notificationclick', { notification: { close, data: { route } } });

  expect(close).toHaveBeenCalledOnce();
  if (existing) {
    expect(focus).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(expected);
    expect(w.openWindow).not.toHaveBeenCalled();
  } else {
    expect(w.openWindow).toHaveBeenCalledExactlyOnceWith(expected);
    expect(navigate).not.toHaveBeenCalled();
  }
  expect(new URL(expected, 'https://qualification.example').origin).toBe('https://qualification.example');
});
