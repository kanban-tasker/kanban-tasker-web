import type { KanbanApi } from '../services/kanbanApi';
import type { NotificationPushConfigDto } from '../models/kanban';
import { createClientId } from './clientIds';

const browserDeviceIdKey = 'kanban.browserPush.deviceId';

export type BrowserPushState =
  | { supported: false; reason: string; permission: NotificationPermission | 'unsupported' }
  | { supported: true; permission: NotificationPermission };

export function getBrowserPushState(): BrowserPushState {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { supported: false, reason: 'This browser does not support push reminders.', permission: 'unsupported' };
  }

  return { supported: true, permission: Notification.permission };
}

export function getBrowserPushDeviceId(): string {
  const existing = window.localStorage.getItem(browserDeviceIdKey);
  if (existing) {
    return existing;
  }

  const created = createClientId('browser');
  window.localStorage.setItem(browserDeviceIdKey, created);
  return created;
}

export async function refreshBrowserPushServiceWorker(config: NotificationPushConfigDto) {
  const state = getBrowserPushState();
  if (!state.supported || !config.webPushEnabled || !config.webPushReady) {
    return;
  }

  const serviceWorkerPath = config.serviceWorkerPath || '/push-sw.js';
  const registration = await navigator.serviceWorker.register(serviceWorkerPath, { updateViaCache: 'none' });
  await registration.update();
  registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
}

export async function registerBrowserPush(api: KanbanApi, config: NotificationPushConfigDto) {
  const state = getBrowserPushState();
  if (!state.supported) {
    throw new Error(state.reason);
  }

  if (!config.webPushEnabled || !config.webPushReady || !config.webPushPublicKey) {
    throw new Error('Browser push reminders are not configured yet.');
  }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }

  const registration = await navigator.serviceWorker.register(config.serviceWorkerPath || '/push-sw.js', { updateViaCache: 'none' });
  await registration.update();
  registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
  const applicationServerKey = urlBase64ToUint8Array(config.webPushPublicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !subscriptionUsesApplicationServerKey(subscription, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }

  subscription ??= await registration.pushManager.subscribe({
    applicationServerKey,
    userVisibleOnly: true,
  });

  return api.registerNotificationPushEndpoint({
    deviceId: getBrowserPushDeviceId(),
    deviceType: 'browser',
    metadata: { endpoint: subscription.endpoint },
    provider: 'web_push',
    subscriptionJson: JSON.stringify(subscription.toJSON()),
    userAgent: navigator.userAgent,
  });
}

export async function unregisterBrowserPush(api: KanbanApi, config?: NotificationPushConfigDto | null) {
  const state = getBrowserPushState();
  if (state.supported) {
    const registration = await navigator.serviceWorker.getRegistration(config?.serviceWorkerPath || '/push-sw.js');
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  }

  await api.unregisterNotificationPushEndpoint('web_push', getBrowserPushDeviceId());
}

function urlBase64ToUint8Array(value: string) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) {
    output[index] = raw.charCodeAt(index);
  }

  return output;
}

function subscriptionUsesApplicationServerKey(subscription: PushSubscription, expected: Uint8Array) {
  const configured = subscription.options.applicationServerKey;
  if (!configured) {
    return false;
  }

  const actual = new Uint8Array(configured);
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}
