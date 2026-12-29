import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { installGoogleIdentityMock } from '../../support/googleIdentityMock';
import { test as base, type Route } from '../../support/playwright';

const test = base.extend<{ sessionHtml: string }>({
  sessionHtml: async ({ vite }, use) => {
    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/sessionStartup.tsx"></script></body></html>',
    );
    await use(html);
  },
});

const task = {
  id: 61,
  boardId: 22,
  title: 'Restored task',
  column: 'Backlog',
  priority: 'None',
  tags: '',
  steps: [],
};

const pageOf = <T>(items: T[]) => ({
  items,
  nextCursor: null,
  collectionVersion: 'v1',
  totalCount: items.length,
});

const capabilities = {
  version: 1,
  defaultPageSize: 50,
  maxPageSize: 100,
  collections: [
    'boards',
    'tasks',
    'task-effective-columns',
    'task-effective-column-move',
    'task-before-anchors',
    'configured-columns',
    'configured-column-details',
    'column-mutations',
    'effective-board-columns',
    'lists',
    'workspaces',
    'tags',
    'tag-catalog-anchors',
    'task-attachments',
    'task-steps',
    'task-step-counts',
    'task-activity',
  ],
};

const fixtures: Record<string, unknown> = {
  '/api/v1/announcements/active': [],
  '/api/v1/workspaces': pageOf([
    { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false },
  ]),
  '/api/v1/workspaces/6': { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false },
  '/api/v1/workspaces/6/boards': pageOf([{ id: 22, name: 'Fixture board', workspaceId: 6 }]),
  '/api/v1/workspaces/6/boards/22/metadata': { id: 22, name: 'Fixture board', workspaceId: 6 },
  '/api/v1/workspaces/6/boards/22/configured-columns': {
    items: [
      {
        id: 1,
        boardId: 22,
        name: 'Backlog',
        position: 0,
        details: { id: 1, boardId: 22, columnName: 'Backlog', position: 0 },
      },
    ],
    nextCursor: null,
    collectionVersion: 'v1',
  },
  '/api/v1/workspaces/6/boards/22/configured-columns/selection': {
    selected: {
      id: 1,
      boardId: 22,
      name: 'Backlog',
      position: 0,
      details: { id: 1, boardId: 22, columnName: 'Backlog', position: 0 },
    },
    collectionVersion: 'v1',
  },
  '/api/v1/workspaces/6/boards/22/effective-columns': {
    ...pageOf([
      {
        id: 1,
        boardId: 22,
        name: 'Backlog',
        groupKey: '',
        position: 0,
        maxTaskLimit: 0,
        width: 320,
        colorHex: '',
        isArchive: false,
        isCompleted: false,
        isFuture: false,
        taskCount: 1,
        defaultCategory: 'Backlog',
      },
    ]),
    boardColumnCounts: { matchedTaskCount: 1 },
  },
  '/api/v1/workspaces/6/tasks': pageOf([
    {
      ...task,
      category: 'Backlog',
      positionKey: 1,
      descriptionPreview: '',
      colorKey: 'None',
      isArchived: false,
      stepCount: 0,
      completedStepCount: 0,
    },
  ]),
  '/api/v1/workspaces/6/tasks/61/metadata': task,
  '/api/v1/workspaces/6/tags': { items: [], nextCursor: null, collectionVersion: 'v1' },
  '/api/v1/workspaces/6/lists': pageOf([]),
  '/api/v1/workspaces/6/tasks/61/steps': { items: [], nextCursor: null, collectionVersion: 'v1' },
  '/api/v1/workspaces/6/tasks/61/activity': {
    items: [],
    nextCursor: null,
    collectionVersion: 'v1',
  },
  '/api/v1/workspaces/6/tasks/61/attachments': {
    items: [],
    nextCursor: null,
    collectionVersion: 'v1',
  },
  '/api/v1/billing/overview': {
    status: { subscriptionStatus: 'disabled' },
    entitlements: { features: { workspace_access: true } },
    plans: [],
  },
};

const protectedReadsForLoader = (counts: ReadonlyMap<string, number>, loaderId: string) =>
  (counts.get(loaderId) ?? 0) + (counts.get('') ?? 0);

test('counts protected reads against the current document including unidentified traffic', () => {
  const loaderControl = new Map([['old-document', 15]]);

  assert.equal(
    protectedReadsForLoader(loaderControl, 'new-document'),
    0,
    'Old-document reads do not belong to the new session owner',
  );

  loaderControl.set('new-document', 1);

  assert.equal(
    protectedReadsForLoader(loaderControl, 'new-document'),
    1,
    'One new-document protected read is never excused by old-document traffic',
  );

  loaderControl.set('new-document', 0);
  loaderControl.set('', 1);

  assert.equal(
    protectedReadsForLoader(loaderControl, 'new-document'),
    1,
    'An unidentified protected request cannot bypass admission',
  );
});

for (const status of [200, 401, 503]) {
  for (const theme of ['light', 'dark']) {
    test(`session restoration HTTP ${status} / ${theme}`, async ({
      browser,
      origin,
      sessionHtml: html,
    }) => {
      test.setTimeout(900_000);

      const context = await browser.newContext({
        viewport: { width: theme === 'light' ? 1280 : 390, height: 900 },
      });
      let diagnosticSession!: import('playwright-core').CDPSession;
      const requestTimeline: (Record<string, unknown> & { observedAt: number })[] = [];
      const protectedReadsByLoader = new Map();
      let currentDocumentLoader!: string;

      const recordRequest = (event: Record<string, unknown>) => {
        requestTimeline.push({ observedAt: Date.now(), ...event });

        if (requestTimeline.length > 80) requestTimeline.shift();
      };

      try {
        await context.addInitScript(
          ({ origin, theme }) => {
            window._env_ = {
              VITE_AUTH_MODE: '',
              VITE_API_BASE_URL: origin,
              VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
            };
            localStorage.setItem('kanban-tasker:theme', theme);
            window.signInSeen = false;
            new MutationObserver(() => {
              if (document.querySelector<HTMLElement>('.signin-panel')) window.signInSeen = true;
            }).observe(document, { childList: true, subtree: true });
          },
          { origin, theme },
        );

        let release!: (value?: void) => void;
        let sessionReads = 0;
        let otherReads = 0;
        const unexpected: string[] = [];
        const errors: string[] = [];

        await context.route('**/*', async (route: Route) => {
          const request = route.request();
          const url = new URL(request.url());

          if (url.origin !== origin) {
            unexpected.push(url.origin);

            return route.abort();
          }

          if (request.resourceType() === 'document')
            return route.fulfill({ body: html, contentType: 'text/html' });

          if (!url.pathname.startsWith('/api/')) return route.continue();

          if (request.method() !== 'GET') {
            unexpected.push(`${request.method()} ${url.pathname}`);

            return route.abort();
          }

          if (url.pathname === '/api/v1/auth/browser/session') {
            sessionReads++;
            recordRequest({ event: 'session-held', sessionReads });
            await new Promise((resolve) => {
              release = resolve;
            });

            return route.fulfill({
              status,
              json:
                status === 200
                  ? {
                      csrfToken: 'fixture-csrf',
                      csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
                      expiresAt: new Date(Date.now() + 3600000).toISOString(),
                      absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
                      user: {
                        id: 1,
                        email: 'fixture@example.test',
                        displayName: 'Fixture',
                        identities: [],
                      },
                    }
                  : { title: 'Service unavailable' },
            });
          }

          otherReads++;

          if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: capabilities });

          if (!Object.hasOwn(fixtures, url.pathname)) {
            unexpected.push(url.pathname);

            return route.abort();
          }

          return route.fulfill({ json: fixtures[url.pathname] });
        });

        const page = await context.newPage();

        diagnosticSession = await context.newCDPSession(page);
        diagnosticSession.on('Network.requestWillBeSent', (event) => {
          const url = new URL(event.request.url);

          if (
            url.origin !== origin ||
            (event.type !== 'Document' && !url.pathname.startsWith('/api/'))
          )
            return;

          if (event.type === 'Document' && url.pathname === '/boards')
            currentDocumentLoader = event.loaderId;

          if (url.pathname.startsWith('/api/') && url.pathname !== '/api/v1/auth/browser/session')
            protectedReadsByLoader.set(
              event.loaderId,
              (protectedReadsByLoader.get(event.loaderId) ?? 0) + 1,
            );

          recordRequest({
            event: 'request-start',
            path: url.pathname,
            type: event.type,
            loaderId: event.loaderId,
            frameId: event.frameId,
            requestId: event.requestId,
            timestamp: event.timestamp,
            wallTime: event.wallTime,
          });
        });
        await diagnosticSession.send('Network.enable');
        page.on('pageerror', (error) => errors.push(error.message));

        const target = `${origin}/boards?workspaceId=6&taskId=61&boardId=22`;

        for (let pass = 0; pass < (status === 200 ? 2 : 1); pass++) {
          if (pass) await page.waitForLoadState('networkidle');

          const previousReads = otherReads;

          recordRequest({ event: 'navigation-baseline', pass, previousReads, sessionReads });

          if (pass) await page.reload();
          else await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });

          await page.waitForFunction(
            () =>
              document.querySelector<HTMLElement>('.signin-panel') ||
              document.querySelector<HTMLElement>('[aria-label="Loading Kanban Tasker"]'),
          );

          assert.equal(
            await page.evaluate(() => window.signInSeen),
            false,
            'Sign-in must never mount while the session is unresolved',
          );

          await page.getByRole('status', { name: 'Loading Kanban Tasker' }).waitFor();

          assert.ok(currentDocumentLoader, 'The current document has a verified request loader');

          const currentProtectedReads = protectedReadsForLoader(
            protectedReadsByLoader,
            currentDocumentLoader,
          );

          if (currentProtectedReads !== 0) {
            console.error(
              'session-startup protected-read failure',
              JSON.stringify({
                status,
                theme,
                pass,
                previousReads,
                otherReads,
                currentDocumentLoader,
                currentProtectedReads,
                sessionReads,
                requestTimeline,
                document: await page.evaluate(() => ({
                  url: location.href,
                  timeOrigin: performance.timeOrigin,
                  sessionStatus: window.sessionStartupController.getSnapshot().status,
                  hasSession: Boolean(window.sessionStartupController.getSnapshot().session),
                })),
              }),
            );
          }

          assert.equal(currentProtectedReads, 0, 'No protected reads before session validation');
          assert.equal(page.url(), target, 'Loading preserves the deep link');

          await page.waitForTimeout(250);

          assert.equal(
            protectedReadsForLoader(protectedReadsByLoader, currentDocumentLoader),
            0,
            'No current-document protected reads during the held session',
          );

          assert.equal(sessionReads, pass + 1, 'StrictMode startup makes one session request');

          recordRequest({ event: 'session-released', pass, sessionReads, otherReads });
          release();

          if (status === 200) {
            await page
              .getByRole('textbox', { name: 'Title', exact: true })
              .waitFor()
              .catch(async (error) => {
                console.error({
                  status,
                  theme,
                  unexpected,
                  errors,
                  fixturePage: await page.locator('body').innerText(),
                });

                throw error;
              });

            assert.equal(
              await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(),
              task.title,
            );

            assert.equal(
              await page.evaluate(() => window.signInSeen),
              false,
              'Valid session restores the deep link without sign-in flashing',
            );
          } else {
            await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();

            if (status === 503)
              await page
                .getByRole('alert')
                .filter({ hasText: 'could not reach the cloud service' })
                .waitFor();

            assert.equal(otherReads, 0, 'Failed/absent sessions do not fetch protected data');
          }

          assert.equal(page.url(), target);

          assert.equal(
            await page.getByRole('status', { name: 'Loading Kanban Tasker' }).count(),
            0,
          );
        }

        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);

        console.log(
          `${theme}/${status}: pending session, destination, refresh and failure presentation passed.`,
        );
      } finally {
        await diagnosticSession?.detach().catch(() => undefined);
        await context.close();
      }
    });
  }
}

for (const mode of [
  'success',
  'token-failure',
  'exchange-failure',
  'no-intent',
  'expired-intent',
  'apple-intent',
  'google-intent',
  'legacy-intent',
]) {
  test(`interactive Microsoft return / ${mode}`, async ({ browser, origin, sessionHtml: html }) => {
    test.setTimeout(900_000);

    const context = await browser.newContext();

    try {
      await context.addInitScript(
        ({ origin, mode }) => {
          window._env_ = {
            VITE_AUTH_MODE: '',
            VITE_API_BASE_URL: origin,
            VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
          };
          window.microsoftReturnFixture = { mode, tokenRequests: 0 };

          if (mode !== 'no-intent')
            sessionStorage.setItem(
              'kanban-tasker:interactive-sign-in-pending:v1',
              JSON.stringify({
                provider:
                  mode === 'legacy-intent'
                    ? undefined
                    : mode === 'apple-intent'
                      ? 'apple'
                      : mode === 'google-intent'
                        ? 'google'
                        : 'microsoft',
                startedAt: Date.now() - (mode === 'expired-intent' ? 16 * 60000 : 0),
              }),
            );

          window.signInSeen = false;
          new MutationObserver(() => {
            if (document.querySelector<HTMLElement>('.signin-panel')) window.signInSeen = true;
          }).observe(document, { childList: true, subtree: true });
        },
        { origin, mode },
      );

      let releaseExchange!: (value?: void) => void;
      let markExchangeStarted!: (value?: void) => void;
      const exchangeStarted = new Promise((resolve) => {
        markExchangeStarted = resolve;
      });
      let exchangeRequests = 0;
      let protectedReads = 0;
      const unexpected: string[] = [];
      const errors: string[] = [];

      await context.route('**/*', async (route: Route) => {
        const request = route.request();
        const url = new URL(request.url());

        if (url.origin !== origin) {
          unexpected.push(url.origin);

          return route.abort();
        }

        if (request.resourceType() === 'document')
          return route.fulfill({ body: html, contentType: 'text/html' });

        if (!url.pathname.startsWith('/api/')) return route.continue();

        if (url.pathname === '/api/v1/auth/browser/session')
          return route.fulfill({ status: 401, json: {} });

        if (url.pathname === '/api/v1/auth/browser/microsoft/exchange') {
          assert.equal(request.method(), 'POST');

          exchangeRequests++;
          await new Promise((resolve) => {
            releaseExchange = resolve;
            markExchangeStarted();
          });

          return route.fulfill({
            status: mode === 'exchange-failure' ? 503 : 200,
            json:
              mode === 'exchange-failure'
                ? { detail: 'Fixture Microsoft exchange failure' }
                : {
                    csrfToken: 'fixture-csrf',
                    csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
                    expiresAt: new Date(Date.now() + 3600000).toISOString(),
                    absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
                    user: {
                      id: 1,
                      email: 'fixture@example.test',
                      displayName: 'Fixture',
                      identities: [],
                    },
                  },
          });
        }

        protectedReads++;

        if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: capabilities });

        if (request.method() !== 'GET' || !Object.hasOwn(fixtures, url.pathname)) {
          unexpected.push(`${request.method()} ${url.pathname}`);

          return route.abort();
        }

        return route.fulfill({ json: fixtures[url.pathname] });
      });

      const page = await context.newPage();

      page.on('pageerror', (error) => errors.push(error.message));

      const target = `${origin}/boards?workspaceId=6&taskId=61&boardId=22`;

      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });

      if (mode.endsWith('intent')) {
        await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();

        assert.equal(
          await page.evaluate(() => window.microsoftReturnFixture.tokenRequests),
          0,
          'Cached accounts alone cannot start sign-in',
        );
      } else {
        await page.waitForFunction(() => window.microsoftReturnFixture.tokenRequests === 1);

        assert.equal(
          await page.evaluate(() => window.signInSeen),
          false,
          'Returning from Microsoft must not briefly mount sign-in',
        );

        await page.getByRole('status', { name: 'Loading Kanban Tasker' }).waitFor();

        assert.equal(protectedReads, 0);

        await page.evaluate(() => window.microsoftReturnFixture.finishToken!());

        if (mode !== 'token-failure') {
          await exchangeStarted;

          assert.equal(exchangeRequests, 1);

          assert.equal(
            await page.evaluate(() => window.signInSeen),
            false,
            'The provider exchange also stays on loading',
          );

          assert.equal(protectedReads, 0);

          releaseExchange();
        }

        if (mode === 'success') {
          await page.getByRole('textbox', { name: 'Title', exact: true }).waitFor();

          assert.equal(await page.evaluate(() => window.signInSeen), false);
        } else {
          await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
          await page.getByRole('alert').filter({ hasText: 'Fixture Microsoft' }).waitFor();

          assert.equal(protectedReads, 0);
        }

        assert.equal(await page.evaluate(() => window.microsoftReturnFixture.tokenRequests), 1);
      }

      assert.equal(page.url(), target);

      const marker = await page.evaluate(() =>
        sessionStorage.getItem('kanban-tasker:interactive-sign-in-pending:v1'),
      );

      if (['apple-intent', 'google-intent', 'legacy-intent'].includes(mode))
        assert.ok(marker, 'Checking Microsoft intent must not clear another pending provider');
      else assert.equal(marker, null);

      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);

      console.log(
        `Microsoft return/${mode}: pending token/exchange presentation, failure recovery and intent boundaries passed.`,
      );
    } finally {
      await context.close();
    }
  });
}

for (const provider of ['apple', 'google']) {
  test(`delayed ${provider} exchange retains its provider and pending intent`, async ({
    browser,
    origin,
    sessionHtml: html,
  }) => {
    test.setTimeout(900_000);

    const context = await browser.newContext();

    try {
      await context.addInitScript(
        ({ origin, provider }) => {
          window._env_ = {
            VITE_AUTH_MODE: '',
            VITE_API_BASE_URL: origin,
            VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
          };
          window.microsoftReturnFixture = { mode: 'success', tokenRequests: 0 };
          sessionStorage.setItem(
            'kanban-tasker:interactive-sign-in-pending:v1',
            JSON.stringify({ provider, startedAt: Date.now() }),
          );
        },
        { origin, provider },
      );

      let finish!: (value?: void) => void;
      let exchangeRequests = 0;
      let microsoftRequests = 0;

      await context.route('**/*', async (route: Route) => {
        const request = route.request();
        const url = new URL(request.url());

        if (url.origin !== origin) return route.abort();

        if (request.resourceType() === 'document')
          return route.fulfill({ body: html, contentType: 'text/html' });

        if (!url.pathname.startsWith('/api/')) return route.continue();

        if (url.pathname === '/api/v1/auth/browser/session')
          return route.fulfill({ status: 401, json: {} });

        if (url.pathname === '/api/v1/auth/browser/microsoft/exchange') {
          microsoftRequests++;

          return route.abort();
        }

        if (url.pathname.includes('/exchange')) {
          exchangeRequests++;
          await new Promise((resolve) => {
            finish = resolve;
          });

          return route.fulfill({
            json: {
              csrfToken: 'fixture-csrf',
              csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
              expiresAt: new Date(Date.now() + 3600000).toISOString(),
              absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
              user: { id: 1, email: 'fixture@example.test', identities: [] },
            },
          });
        }

        if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: capabilities });

        return route.fulfill({ json: fixtures[url.pathname] ?? [] });
      });

      const page = await context.newPage();

      await page.goto(
        provider === 'apple' ? origin + '/auth/callback?code=fixture-apple-code' : origin,
        { waitUntil: 'domcontentloaded', timeout: 30_000 },
      );

      if (provider === 'google') {
        await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
        await page.evaluate(() => {
          window.googleFixtureExchange = window.sessionStartupController.exchangeGoogle(
            'fixture-challenge',
            'fixture-token',
          );
        });
      }

      await page.waitForFunction(
        () => window.sessionStartupController.getSnapshot().status !== 'loading',
      );
      await page.getByRole('button', { name: /Light|Dark/, exact: true }).click();
      await page.waitForTimeout(200);

      assert.equal(exchangeRequests, 1, provider + ': exactly one intended exchange');

      assert.equal(
        await page.evaluate(() => window.microsoftReturnFixture.tokenRequests),
        0,
        'Cached Microsoft account must not interrupt another provider',
      );

      assert.equal(microsoftRequests, 0);

      finish();
      await page.waitForFunction(
        () => window.sessionStartupController.getSnapshot().status === 'authenticated',
      );

      assert.equal(
        await page.evaluate(() =>
          sessionStorage.getItem('kanban-tasker:interactive-sign-in-pending:v1'),
        ),
        null,
      );

      console.log(
        provider + ': delayed exchange with cached Microsoft account and theme change passed.',
      );
    } finally {
      await context.close();
    }
  });
}

declare global {
  interface Window {
    signInSeen: boolean;
    microsoftReturnFixture: { mode: string; tokenRequests: number; finishToken?: () => void };
  }
}

declare global {
  interface Window {
    googleFixtureExchange: Promise<import('../../../src/services/kanbanApi').BrowserAuthSession>;
  }
}

// Exercise the real shell, cookie-session controller and access decisions with
// synthetic provider responses. Reject all external requests before navigation.
for (const method of ['microsoft', 'google', 'apple', 'none', 'oidc', 'direct-outage', 'disabled-denial', 'connected-denial', 'connected-active-denial', 'connected-choice-denial'] as const) {
  test('independent browser sign-in and access via ' + method, async ({ page, context, origin, sessionHtml }) => {
    const outage = method === 'oidc' || method === 'direct-outage';
    const connectedDenial = method.startsWith('connected-');
    const denied = method === 'disabled-denial' || connectedDenial;
    let signedIn = outage || denied;
    const unexpected: string[] = [];
    const exchanges: string[] = [];
    const expiration = new Date(Date.now() + 3_600_000).toISOString();
    const session = {
      csrfToken: 'fixture-csrf', csrfExpiresAt: expiration, expiresAt: expiration, absoluteExpiresAt: expiration,
      user: { id: 1, displayName: 'Fixture', email: 'fixture@example.test', identities: [] },
    };
    const target = origin + '/boards?workspaceId=6&taskId=61&boardId=22';
    await context.addInitScript(({ origin, method }) => {
      if (window.location.origin !== origin) return;
      window._env_ = {
        VITE_API_BASE_URL: origin, VITE_AUTH_MODE: method === 'oidc' ? 'oidc' : 'direct',
        VITE_ENTRA_CLIENT_ID: '00000000-0000-0000-0000-000000000002',
        VITE_API_SCOPE: 'api://00000000-0000-0000-0000-000000000001/access_as_user',
        VITE_MICROSOFT_SIGN_IN_ENABLED: String(method === 'microsoft'),
        VITE_GOOGLE_SIGN_IN_ENABLED: String(method === 'google'),
        VITE_GOOGLE_CLIENT_ID: '000000000000-synthetic-client.apps.googleusercontent.com',
        VITE_APPLE_SIGN_IN_ENABLED: String(method === 'apple' || method === 'direct-outage'),
      };
      if (method === 'microsoft') {
        window.microsoftReturnFixture = { mode: 'success', tokenRequests: 0 };
        sessionStorage.setItem('kanban-tasker:interactive-sign-in-pending:v1:direct:' + origin,
          JSON.stringify({ provider: method, startedAt: Date.now() }));
      }
      // An unrelated API's local migration state must never be submitted.
      localStorage.setItem('kanban-tasker:auth-session:v1', JSON.stringify({
        refreshToken: 'unrelated-fixture', refreshTokenExpiresAt: new Date(Date.now() + 60000).toISOString(),
      }));
    }, { origin, method });
    page.on('pageerror', error => unexpected.push(error.message));
    await context.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (method === 'google' && req.url() === 'https://accounts.google.com/gsi/client')
        return route.fulfill({ body: '(' + installGoogleIdentityMock.toString() + ')()', contentType: 'text/javascript' });
      if (method === 'google' && req.url() === 'https://accounts.google.com/mock-button-frame')
        return route.fulfill({ body: '<title>Fixture</title>', contentType: 'text/html' });
      if (url.origin !== origin) {
        unexpected.push(url.origin);
        return route.abort();
      }
      if (path === '/api/v1/auth/apple/authorize' && method === 'apple') {
        assert.equal(url.searchParams.get('returnUrl'), origin + '/auth/callback');
        assert.equal(url.searchParams.get('clientKind'), 'web');
        return route.fulfill({ status: 302, headers: { location: origin + '/auth/callback#code=apple-test' } });
      }
      if (req.resourceType() === 'document' && path !== '/google-button.html')
        return route.fulfill({ contentType: 'text/html', body: sessionHtml });
      if (!path.startsWith('/api/')) return route.continue();
      if (path === '/api/v1/auth/browser/session')
        return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? session : {} });
      if (path === '/api/v1/auth/browser/google/challenge' && method === 'google')
        return route.fulfill({ json: { handle: 'example-handle', nonce: 'unique-nonce', expiresAt: expiration } });
      if (path === '/api/v1/auth/browser/google/exchange' && method === 'google') {
        assert.equal(req.postDataJSON().challengeHandle, 'example-handle');
        assert.equal(req.postDataJSON().idToken, 'mock-google-jwt');
      } else if (path === '/api/v1/auth/browser/microsoft/exchange' && method === 'microsoft') {
        assert.equal(req.headers().authorization, 'Bearer fixture-access-token');
      } else if (path === '/api/v1/auth/browser/session/exchange-code' && method === 'apple') {
        assert.equal(req.postDataJSON().code, 'apple-test');
      } else {
        if (req.method() !== 'GET' || !signedIn || ((outage || denied) && path.startsWith('/api/v1/workspaces'))) {
          unexpected.push(req.method() + ' ' + path);
          return route.abort();
        }
        if (path.endsWith('/capabilities')) return route.fulfill({ json: capabilities });
        if (path === '/api/v1/billing/overview') {
          if (outage) return route.fulfill({ status: 503, json: { detail: 'Fixture outage' } });
          const metered = method === 'microsoft' || connectedDenial;
          const free = method === 'connected-denial' || method === 'connected-choice-denial';
          const account = { productCode: 'boards', accountId: 'demo' };
          const tier = {
            planCode: 'team', displayName: 'Local team', billingInterval: 'month',
            checkoutAvailable: true, features: { workspace_access: true },
          };
          const plans = metered ? [tier] : [];
          if (method === 'connected-choice-denial') plans.push({ ...tier, planCode: 'studio', displayName: 'Studio' });
          return route.fulfill({ json: {
            billingEnabled: metered,
            status: free
              ? { ...account, subscriptionStatus: 'none', planCode: null, accessSource: 'free', managementMode: 'checkout' }
              : { ...account, subscriptionStatus: metered ? 'active' : 'disabled', planCode: 'team' },
            entitlements: { ...account, planCode: free ? 'free' : 'team', features: { workspace_access: !denied, max_workspaces: 1 } },
            plans,
          } });
        }
        if (Object.hasOwn(fixtures, path)) return route.fulfill({ json: fixtures[path] });
        return route.fulfill({ status: 404, json: {} });
      }
      exchanges.push(path);
      signedIn = true;
      return route.fulfill({ json: session });
    });
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    if (connectedDenial) {
      await expect(page.getByRole('heading', { name: 'Your current plan does not include workspace access.' })).toBeVisible();
      if (method === 'connected-denial') {
        await expect(page.getByRole('button', { name: 'Subscribe to Local team' })).toBeVisible();
      } else {
        await expect(page.getByRole('button', { name: /Subscribe/ })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Account and billing', exact: true })).toBeVisible();
      }
      await expect(page.getByRole('button', { name: 'Download my workspaces' })).toBeVisible();
    } else if (outage || denied) {
      await expect(page.getByRole('heading', { name: 'Workspace access is temporarily unavailable.' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Refresh access' })).toBeEnabled();
      await expect(page.locator('.subscription-gate-card')).not.toContainText(/subscribe|hosted cloud|billing|Microsoft/i);
    } else if (method === 'none') {
      await expect(page.getByRole('alert')).toContainText('No sign-in method is configured');
      await expect(page.getByRole('button', { name: /Continue with/ })).toHaveCount(0);
    } else {
      if (method === 'microsoft') {
        await page.waitForFunction(() => window.microsoftReturnFixture.tokenRequests === 1);
        await page.evaluate(() => window.microsoftReturnFixture.finishToken!());
      } else {
        await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Continue with Microsoft' })).toHaveCount(0);
        if (method === 'google') {
          await expect(page.getByRole('button', { name: 'Continue with Apple' })).toHaveCount(0);
          await expect(page.locator('[aria-label="Continue with Google"] iframe')).toBeVisible();
          await expect(page.locator('[aria-label="Loading Google sign-in"]')).toHaveCount(0);
          await page.frameLocator('iframe[title="Google sign-in"]').getByRole('button', { name: 'Continue with Google' }).click();
          assert.equal(await page.evaluate(() => window.__googleNonce), 'unique-nonce');
        } else {
          await page.getByRole('button', { name: 'Continue with Apple' }).click();
        }
      }
      await expect.poll(() => exchanges.length).toBe(1);
      await page.goto(target, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Restored task');
      await page.goto(origin + '/account');
      await expect(page.locator('#account-profile')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Link (Microsoft|Google|Apple)$/ })).toHaveCount(1);
      if (method === 'microsoft') {
        await expect(page.locator('#account-billing')).toBeVisible();
      } else {
        await expect(page.locator('#account-billing')).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText(/subscribe|upgrade|purchase credits|Free Cloud/i);
      }
      assert.equal(exchanges.length, 1);
    }
    assert.deepEqual(unexpected, []);
  });
}
