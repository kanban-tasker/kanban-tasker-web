import type { BrowserContext, Route } from './playwright';
import { readFile } from 'node:fs/promises';

// Exercise the shipped document metadata while retaining isolated auth/API setup.
export const appSessionHtml = (await readFile(new URL('../../index.html', import.meta.url), 'utf8'))
  .replace('<script src="/env-config.js"></script>', '')
  .replace('/src/main.tsx', '/tests/fixtures/sessionStartup.tsx');

export const emptyCollection = { items: [], nextCursor: null, collectionVersion: 'v1', totalCount: 0 };
export const emptyAgendaSummary = {
  dueTodayCount: 0, overdueCount: 0, upcoming: [], highPriority: [],
  listItemsDueToday: [], collectionVersion: 'v1',
};

/** Full App with an isolated browser session and empty synthetic workspace. */
export async function installAppSession(context: BrowserContext, origin: string, html: string,
  overrides: Record<string, (route: Route) => Promise<void>> = {}, authMode: '' | 'oidc' | 'direct' | 'providers' = '') {
  const unexpected: string[] = [];
  await context.addInitScript(({ origin, authMode }) => {
    window._env_ = { VITE_AUTH_MODE: authMode, VITE_API_BASE_URL: origin, VITE_GOOGLE_SIGN_IN_ENABLED: 'false' };
  }, { origin, authMode });

  const responses: Record<string, unknown> = {
    '/api/v1/auth/browser/session': {
      csrfToken: 'fixture-csrf',
      csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
      user: { id: 1, email: 'fixture@example.test', displayName: 'Fixture', identities: [] },
    },
    '/api/v1/announcements/active': [],
    '/api/v1/ai/availability': { available: true, reason: null, policyVersion: 'synthetic-test' },
    '/api/v1/notifications/push/config': { webPushEnabled: false, webPushReady: false, webPushPublicKey: '', serviceWorkerPath: '/push-sw.js', apnsEnabled: false },
    '/api/v1/notifications/preferences': { dueRemindersPushEnabled: false },
    '/api/v1/notifications/push/endpoints': [],
    '/api/v1/billing/overview': {
      status: { subscriptionStatus: 'disabled' }, entitlements: { features: { workspace_access: true, ai_assistant: true } }, plans: [],
    },
    '/api/v1/workspaces': {
      ...emptyCollection, items: [{ id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false }], totalCount: 1,
    },
    '/api/v1/workspaces/6': { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false },
    '/api/v1/workspaces/6/boards': emptyCollection,
    '/api/v1/workspaces/6/lists': emptyCollection,
    '/api/v1/workspaces/6/tags': emptyCollection,
    '/api/v1/workspaces/6/tasks': emptyCollection,
    '/api/v1/agenda/today/summary': emptyAgendaSummary,
    '/api/v1/agenda/today-due/tasks': emptyCollection,
    '/api/v1/agenda/today-overdue/tasks': emptyCollection,
  };
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || (request.method() !== 'GET' && !overrides[url.pathname])) {
      unexpected.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (overrides[url.pathname]) return overrides[url.pathname](route);
    if (url.pathname === '/mcp/connections/availability') return route.fulfill({ json: { managementAvailable: false } });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    // Default to an older API without durable deletion unless the test provides that contract.
    if (url.pathname === '/api/v1/account/deletion/capabilities') return route.fulfill({ status: 404, json: {} });
    if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: {
      version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: ['workspaces', 'boards', 'tasks', 'tags', 'lists', 'configured-columns',
        'effective-board-columns', 'agenda-summary', 'agenda-tasks', 'agenda-task-anchors', 'agenda-task-before-anchors'],
    } });
    if (Object.hasOwn(responses, url.pathname)) return route.fulfill({ json: responses[url.pathname] });
    unexpected.push(url.pathname);
    return route.abort();
  });
  return unexpected;
}
