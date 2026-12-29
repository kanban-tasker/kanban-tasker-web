import type { BrowserAuthSession, KanbanApi } from '../../../src/services/kanbanApi';
import type { BrowserSessionController } from '../../../src/features/auth/browserSessionController';
import { deferred } from '../../support/transport';
import { test as base, expect, type Page } from '../../support/playwright';

function session(displayName = 'Session owner'): BrowserAuthSession {
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

  return {
    absoluteExpiresAt: expiresAt,
    csrfExpiresAt: expiresAt,
    csrfToken: 'synthetic-csrf',
    expiresAt,
    user: {
      id: 1,
      displayName,
      billingDisplayName: displayName,
      email: 'session@example.test',
      billingEmail: 'session@example.test',
      identities: [],
    },
  };
}

type Gate = ReturnType<typeof deferred<void>>;
type SessionServer = {
  status: number;
  logoutStatus: number;
  reads: number;
  pages: number;
  capabilities: number;
  migrations: number;
  logoutHeaders: Record<string, string> | undefined;
  nextRead: Gate | undefined;
  nextCapability: Gate | undefined;
  migration: Gate | undefined;
  hold: () => Gate;
};

const test = base.extend<{ sessions: SessionServer }>({
  sessions: async ({ context, origin }, use) => {
    const gates: Gate[] = [];
    const server: SessionServer = {
      status: 200,
      logoutStatus: 204,
      reads: 0,
      pages: 0,
      capabilities: 0,
      migrations: 0,
      logoutHeaders: undefined,
      nextRead: undefined,
      nextCapability: undefined,
      migration: undefined,
      hold() {
        const gate = deferred<void>();
        gates.push(gate);
        return gate;
      },
    };

    await context.addInitScript((origin) => {
      window._env_ = { VITE_AUTH_MODE: 'browser-session', VITE_API_BASE_URL: origin };
    }, origin);
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== origin) return route.abort();
      if (request.resourceType() === 'document') {
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><title>Session lifecycle fixture</title><body></body></html>',
        });
      }
      if (url.pathname === '/api/v1/auth/browser/session') {
        const reply = session(`Bootstrap ${++server.reads}`);
        const status = server.status;
        const gate = server.nextRead;
        server.nextRead = undefined;
        await gate?.promise;

        return route.fulfill({
          status,
          json:
            status === 200
              ? reply
              : {
                  code: status === 403 ? 'environment_access_denied' : 'session_unavailable',
                },
        });
      }
      if (url.pathname.endsWith('/session/logout')) {
        server.logoutHeaders = request.headers();
        return route.fulfill({ status: server.logoutStatus });
      }
      if (url.pathname.endsWith('/session/migrate')) {
        server.migrations++;
        await server.migration?.promise;
        server.status = 200;
        return route.fulfill({ json: session('Migrated') });
      }
      if (url.pathname.endsWith('/paging/capabilities')) {
        server.capabilities++;
        const gate = server.nextCapability;
        server.nextCapability = undefined;
        await gate?.promise;
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: ['workspaces'],
          },
        });
      }
      if (url.pathname === '/api/v1/workspaces') {
        server.pages++;
        return route.fulfill({
          json: {
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: 'one',
          },
        });
      }
      if (url.pathname.startsWith('/api/'))
        throw new Error(`Unexpected session request: ${url.pathname}`);
      return route.continue();
    });

    try {
      await use(server);
    } finally {
      gates.forEach((gate) => gate.resolve());
      await context.unrouteAll({ behavior: 'wait' });
    }
  },
});

async function openSession(page: Page, origin: string) {
  await page.goto(origin);
  await page.evaluate(async () => {
    const { browserSessionController } = await import(
      '/src/features/auth/browserSessionController.ts'
    );
    window.sessionLifecycle = { controller: browserSessionController };
  });
}

const bootstrap = (page: Page) =>
  page.evaluate(() => window.sessionLifecycle.controller.bootstrap(true));
const epoch = (page: Page) =>
  page.evaluate(() => window.sessionLifecycle.controller.getApiOwnerEpoch());
const status = (page: Page) =>
  page.evaluate(() => window.sessionLifecycle.controller.getSnapshot().status);

async function lifecycle(page: Page, type: string, id: string, changeKind?: unknown) {
  await page.evaluate(
    (event) => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'kanban-tasker:browser-session-event:v1',
          newValue: JSON.stringify(event),
        }),
      );
    },
    { id, type, occurredAt: Date.now(), ...(changeKind !== undefined ? { changeKind } : {}) },
  );
}

for (const statusCode of [307, 308]) {
  test(`session exchange rejects HTTP ${statusCode} without forwarding the request`, async ({
    page,
    origin,
    sessions,
  }) => {
    await openSession(page, origin);
    const exchange = `${origin}/api/v1/auth/browser/session/exchange-code`;
    const destination = new URL('/redirected', origin);
    if (statusCode === 308) destination.hostname = 'localhost';
    const requests: string[] = [];
    page.on('request', request => {
      if ([exchange, destination.href].includes(request.url())) requests.push(request.url());
    });
    await page.route(exchange, route =>
      route.fulfill({ status: statusCode, headers: { Location: destination.href } }),
    );

    const rejected = await page.evaluate(async () => {
      const { KanbanApi } = await import('/src/services/kanbanApi.ts');
      return KanbanApi.exchangeAppleCodeBrowser('synthetic-code').then(
        () => false,
        error => error instanceof TypeError,
      );
    });

    expect(rejected).toBe(true);
    expect(requests).toEqual([exchange]);
    expect(sessions.reads).toBe(0);
  });
}

test('ordinary CSRF refresh retains API ownership; replacement fences a held capability read', async ({
  page,
  origin,
  sessions,
}) => {
  await openSession(page, origin);
  await bootstrap(page);
  await page.evaluate(async () => {
    const { KanbanApi, BrowserSessionAuthProvider } = await import('/src/services/kanbanApi.ts');
    const controller = window.sessionLifecycle.controller;
    const owner = controller.getApiOwnerEpoch();
    window.sessionLifecycle.api = new KanbanApi(
      new BrowserSessionAuthProvider(
        controller.getRequestHeaders.bind(controller),
        controller.recover.bind(controller),
      ),
      'synthetic-owner',
      () => controller.getApiOwnerEpoch() === owner,
    );
  });

  const before = await epoch(page);
  await bootstrap(page);
  expect(await epoch(page)).toBe(before);
  await page.evaluate(async () => {
    for (let index = 0; index < 21; index++) {
      await window.sessionLifecycle.api!.getWorkspacesPage({ query: '', archive: 'active' }, null);
    }
  });
  expect(sessions.capabilities).toBe(1);
  expect(sessions.pages).toBe(21);
  expect(
    await page.evaluate(() => window.sessionLifecycle.controller.getRequestHeaders('POST')),
  ).toEqual({ 'X-Kanban-Csrf': 'synthetic-csrf' });
  expect(
    await page.evaluate(() => window.sessionLifecycle.controller.getRequestHeaders('GET')),
  ).toEqual({});

  // A fresh API instance must discover capabilities before dispatching data.
  sessions.nextCapability = sessions.hold();
  const gate = sessions.nextCapability;
  await page.evaluate(async () => {
    const { KanbanApi, BrowserSessionAuthProvider } = await import('/src/services/kanbanApi.ts');
    const controller = window.sessionLifecycle.controller;
    const owner = controller.getApiOwnerEpoch();
    const api = new KanbanApi(
      new BrowserSessionAuthProvider(
        controller.getRequestHeaders.bind(controller),
        controller.recover.bind(controller),
      ),
      'replacement-read',
      () => controller.getApiOwnerEpoch() === owner,
    );
    window.sessionLifecycle.read = api
      .getWorkspacesPage({ query: '', archive: 'active' }, null)
      .then(
        () => 'accepted',
        (error: Error) => error.name,
      );
  });
  await expect.poll(() => sessions.capabilities).toBe(2);
  await page.evaluate(() => {
    const controller = window.sessionLifecycle.controller;
    controller.replaceAfterIdentityChange(controller.getSnapshot().session!);
  });
  gate.resolve();
  expect(await page.evaluate(() => window.sessionLifecycle.read)).toBe('AbortError');
  expect(sessions.pages).toBe(21);
});

test('deduplicates replacement notifications from real storage and BroadcastChannel delivery', async ({
  page,
  context,
  origin,
  sessions,
}) => {
  const second = await context.newPage();
  await Promise.all([openSession(page, origin), openSession(second, origin)]);
  await Promise.all([bootstrap(page), bootstrap(second)]);
  const before = await epoch(second);

  await page.evaluate(() => {
    const event = {
      id: 'same-notification',
      occurredAt: Date.now(),
      type: 'changed',
      changeKind: 'api-owner-replaced',
    };
    const channel = new BroadcastChannel('kanban-tasker-browser-session');
    channel.postMessage(event);
    channel.close();
    localStorage.setItem('kanban-tasker:browser-session-event:v1', JSON.stringify(event));
    localStorage.removeItem('kanban-tasker:browser-session-event:v1');
  });
  await expect.poll(() => epoch(second)).toBe(before + 1);
  await bootstrap(second);
  expect(await epoch(second)).toBe(before + 1);

  const reads = sessions.reads;
  for (const changeKind of ['unknown', null, 7]) {
    await lifecycle(second, 'changed', `invalid-${changeKind}`, changeKind);
  }
  await lifecycle(second, 'signed-out', 'invalid-terminal-marker', 'api-owner-replaced');
  // An observation interval proves these events do not cause a delayed request.
  await second.waitForTimeout(100);
  expect(sessions.reads).toBe(reads);
  expect(await epoch(second)).toBe(before + 1);
});

test('accepts a pending owner replacement only after a successful bootstrap retry', async ({
  page,
  origin,
  sessions,
}) => {
  await openSession(page, origin);
  await bootstrap(page);
  const before = await epoch(page);
  sessions.status = 503;
  await lifecycle(page, 'changed', 'failed-replacement', 'api-owner-replaced');
  await expect.poll(() => status(page)).toBe('unavailable');
  expect(await epoch(page)).toBe(before);

  sessions.status = 200;
  await bootstrap(page);
  expect(await epoch(page)).toBe(before + 1);
  expect(await status(page)).toBe('authenticated');
});

test('failed logout still clears both tabs without silently bootstrapping the cookie', async ({
  page,
  context,
  origin,
  sessions,
}) => {
  const second = await context.newPage();
  await Promise.all([openSession(page, origin), openSession(second, origin)]);
  await Promise.all([bootstrap(page), bootstrap(second)]);
  const reads = sessions.reads;
  sessions.logoutStatus = 503;

  const result = await page.evaluate(() =>
    window.sessionLifecycle.controller.logout().then(
      () => 'accepted',
      (error: Error) => error.name,
    ),
  );
  expect(result).toBe('KanbanApiError');
  await expect.poll(() => status(second)).toBe('unauthenticated');
  expect(await status(page)).toBe('unauthenticated');
  expect(sessions.logoutHeaders?.['x-kanban-csrf']).toBe('synthetic-csrf');
  expect(sessions.reads).toBe(reads);

  sessions.status = 401;
  expect(
    await page.evaluate(() =>
      window.sessionLifecycle.controller.getRequestHeaders('POST').then(
        () => '',
        (error: { code: string }) => error.code,
      ),
    ),
  ).toBe('session_expired');
});

for (const type of ['signed-out', 'account-deleted', 'environment-access-denied']) {
  test(`${type} fences old bootstrap replies and preserves a later explicit recovery`, async ({
    page,
    origin,
    sessions,
  }) => {
    await openSession(page, origin);
    await bootstrap(page);
    const before = await epoch(page);
    const reads = sessions.reads;
    sessions.nextRead = sessions.hold();
    const oldGate = sessions.nextRead;
    const oldBootstrap = bootstrap(page);
    await expect.poll(() => sessions.reads).toBe(reads + 1);
    await lifecycle(page, 'changed', 'queued-replacement', 'api-owner-replaced');
    await lifecycle(page, type, 'terminal-event');
    await expect.poll(() => status(page)).toBe('unauthenticated');
    expect(await epoch(page)).toBe(before + 1);

    sessions.nextRead = sessions.hold();
    const newGate = sessions.nextRead;
    const newBootstrap = bootstrap(page);
    await expect.poll(() => sessions.reads).toBe(reads + 2);
    oldGate.resolve();
    await oldBootstrap;
    expect(await status(page)).toBe('loading');

    // A non-forced reader must join the current queue even after the old queue ends.
    const joined = page.evaluate(() => window.sessionLifecycle.controller.bootstrap());
    await page.waitForTimeout(100);
    expect(sessions.reads).toBe(reads + 2);
    newGate.resolve();
    await Promise.all([newBootstrap, joined]);
    expect(await status(page)).toBe('authenticated');
    expect(await epoch(page)).toBe(before + 1);
  });
}

test('a newer replacement during a held bootstrap requires the newer response', async ({
  page,
  origin,
  sessions,
}) => {
  await openSession(page, origin);
  await bootstrap(page);
  const before = await epoch(page);
  const reads = sessions.reads;
  sessions.nextRead = sessions.hold();
  const gate = sessions.nextRead;
  const pending = bootstrap(page);
  await expect.poll(() => sessions.reads).toBe(reads + 1);
  await lifecycle(page, 'changed', 'newer-replacement', 'api-owner-replaced');
  gate.resolve();
  await pending;
  await expect.poll(() => sessions.reads).toBe(reads + 2);
  await expect.poll(() => epoch(page)).toBe(before + 1);
  expect(
    await page.evaluate(
      () => window.sessionLifecycle.controller.getSnapshot().session?.user.displayName,
    ),
  ).toBe(`Bootstrap ${reads + 2}`);
});

test('environment denial removes the authenticated session from the other tab', async ({
  page,
  context,
  origin,
  sessions,
}) => {
  const second = await context.newPage();
  await Promise.all([openSession(page, origin), openSession(second, origin)]);
  await Promise.all([bootstrap(page), bootstrap(second)]);
  sessions.status = 403;
  expect(
    await page.evaluate(() =>
      window.sessionLifecycle.controller.bootstrap(true).then(
        () => '',
        (error: { code: string }) => error.code,
      ),
    ),
  ).toBe('environment_access_denied');
  await expect.poll(() => status(second)).toBe('unauthenticated');
  expect(
    await second.evaluate(() => window.sessionLifecycle.controller.getSnapshot().lifecycle?.type),
  ).toBe('environment-access-denied');
});

test('a slow legacy migration keeps one owner across tabs without Web Locks', async ({
  page,
  context,
  origin,
  sessions,
}) => {
  test.setTimeout(30_000);
  await context.addInitScript(() =>
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }),
  );
  await openSession(page, origin);
  await page.evaluate((user) => {
    localStorage.setItem(
      'kanban-tasker:auth-session:v1',
      JSON.stringify({
        accessToken: 'synthetic-legacy-access',
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        refreshToken: 'synthetic-legacy-refresh',
        refreshTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        user,
      }),
    );
  }, session().user);
  const second = await context.newPage();
  await openSession(second, origin);
  sessions.status = 401;
  sessions.migration = sessions.hold();

  const firstMigration = bootstrap(page);
  await expect.poll(() => sessions.migrations).toBe(1);
  const secondMigration = bootstrap(second);
  // Hold past the ten-second lease lifetime to exercise actual renewal in two tabs.
  await page.waitForTimeout(10_500);
  expect(sessions.migrations).toBe(1);
  sessions.migration.resolve();
  await Promise.all([firstMigration, secondMigration]);
  expect(sessions.migrations).toBe(1);
  expect(await status(page)).toBe('authenticated');
  expect(await status(second)).toBe('authenticated');
  expect(
    await page.evaluate(() => localStorage.getItem('kanban-tasker:auth-session:v1')),
  ).toBeNull();
});

declare global {
  interface Window {
    sessionLifecycle: {
      controller: BrowserSessionController;
      api?: KanbanApi;
      read?: Promise<string>;
    };
  }
}
