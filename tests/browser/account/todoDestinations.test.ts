import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const [width, mode] of [
  [390, 'normal'],
  [1280, 'normal'],
  [390, 'missing-cap'],
  [390, 'unavailable'],
  [390, 'legacy'],
] as const) {
  test(`todo destinations (${width} / ${mode})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/todoDestinations.tsx"></script></body></html>',
    );

    const task = {
      externalListId: 'list',
      externalTaskId: 'task',
      title: 'Private account A task',
      status: 'notStarted',
      importance: 'normal',
    };

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const requests: string[] = [];
    const errors: string[] = [];
    let denySnapshot = false;
    let imported;
    let holdRefresh = false;
    let releaseRefresh!: (value?: void) => void;
    let observedRefresh!: (value?: void) => void;
    let refreshObserved!: Promise<unknown>;

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      requests.push(url.pathname + url.search);

      if (url.pathname.endsWith('/microsoft-todo/status'))
        return route.fulfill({
          json: { isConnected: true, isAvailable: true, accountName: 'synthetic' },
        });

      if (url.pathname.endsWith('/microsoft-todo/refresh')) {
        if (holdRefresh) {
          observedRefresh();
          await new Promise((resolve) => {
            releaseRefresh = resolve;
          });
        }

        return route.fulfill(
          denySnapshot
            ? { status: 503, json: { detail: 'Owner B provider unavailable' } }
            : {
                json: {
                  lists: [],
                  tasks: [task],
                  summary: { lastRefreshAt: '2026-09-27T00:00:00Z' },
                },
              },
        );
      }

      if (url.pathname.endsWith('/import')) {
        imported = route.request().postDataJSON();

        return route.fulfill({ json: { id: 1 } });
      }

      if (url.pathname.endsWith('/paging/capabilities')) {
        if (mode === 'legacy') return route.fulfill({ status: 404, body: '' });

        if (mode === 'unavailable')
          return route.fulfill({ status: 503, json: { detail: 'Paging temporarily unavailable' } });

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections:
              mode === 'missing-cap'
                ? ['workspaces', 'boards']
                : ['workspaces', 'boards', 'configured-columns'],
          },
        });
      }

      if (/\/workspaces\/\d+$/.test(url.pathname))
        return route.fulfill({
          json: { id: Number(url.pathname.split('/').at(-1)), name: 'Workspace current' },
        });

      const workspaceCatalog = url.pathname === '/api/v1/workspaces';
      const boardCatalog = /^\/api\/v1\/workspaces\/\d+\/boards$/.test(url.pathname);
      const columnCatalog = /^\/api\/v1\/workspaces\/\d+\/boards\/\d+\/configured-columns$/.test(
        url.pathname,
      );

      if (workspaceCatalog || boardCatalog || columnCatalog) {
        assert.equal(
          url.searchParams.get('pageSize'),
          '50',
          'Every canonical discovery read remains bounded',
        );

        const kind = columnCatalog ? 'Column' : boardCatalog ? 'Board' : 'Workspace';
        const query = url.searchParams.get('query');

        if (query === 'Denied')
          return route.fulfill({ status: 403, json: { detail: 'Destination access removed' } });

        const next = url.searchParams.has('cursor');
        const ids = query
          ? [101]
          : Array.from({ length: next ? 1 : 50 }, (_, i) => i + (next ? 51 : 1));

        return route.fulfill({
          json: {
            items: ids.map((id) => ({
              id,
              name: `${kind} ${id}`,
              boardId: 1,
              position: id,
              workspaceId: 1,
            })),
            collectionVersion: 'v1',
            totalCount: query ? 1 : 51,
            nextCursor: next || query ? null : 'next',
          },
        });
      }

      throw new Error(`Unexpected unbounded route ${url.pathname}`);
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/fixture`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.getByRole('button', { name: 'Import', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Import Microsoft To Do task', exact: true });

    if (mode === 'missing-cap' || mode === 'unavailable' || mode === 'legacy') {
      const expected =
        mode === 'missing-cap'
          ? 'Paged column destinations are not available'
          : mode === 'legacy'
            ? 'Paged boards are not available'
            : 'Paging temporarily unavailable';

      await dialog.getByRole('alert').filter({ hasText: expected }).waitFor();

      assert.equal(
        await dialog.getByRole('button', { name: 'Import', exact: true }).isEnabled(),
        false,
      );

      assert.equal(
        requests.some((value) => {
          const url = new URL(value, origin);
          const aggregate = /\/columns$/.test(url.pathname) || /\/boards$/.test(url.pathname);

          return aggregate && !url.searchParams.has('pageSize');
        }),
        false,
        'Capability/dependency failure must not fall back to complete catalogs',
      );

      return;
    }

    await dialog.getByRole('button', { name: 'Column: Column 1', exact: true }).waitFor();

    assert.equal(
      requests.filter((value) => new URL(value, origin).pathname === '/api/v1/workspaces').length,
      0,
      'Known workspace resolution does not enumerate the top-level workspace catalog',
    );

    for (const kind of ['Workspace', 'Board', 'Column']) {
      await dialog.getByRole('button', { name: new RegExp(`^${kind}:`) }).click();

      const picker = page.getByRole('dialog', {
        name: `Choose ${kind.toLowerCase()}`,
        exact: true,
      });

      await picker.getByText('50 of 51 matching destinations loaded', { exact: true }).waitFor();
      await picker.getByRole('button', { name: 'Load more destinations', exact: true }).click();
      await picker.getByText('51 of 51 matching destinations loaded', { exact: true }).waitFor();
      await picker
        .getByLabel(`Search ${kind.toLowerCase()} destinations`, { exact: true })
        .fill('Needle');
      await picker.getByText(`${kind} 101`, { exact: true }).click();

      if (kind !== 'Workspace')
        await dialog.getByRole('button', { name: `${kind}: ${kind} 101`, exact: true }).waitFor();

      if (kind !== 'Column')
        await dialog.getByRole('button', { name: 'Column: Column 1', exact: true }).waitFor();
    }

    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelectorAll<HTMLElement>('[role="dialog"]').length === 0,
    );

    assert.equal(imported!.workspaceId, 101);
    assert.equal(imported!.boardId, 101);
    assert.equal(imported!.columnName, 'Column 101');

    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.getByRole('button', { name: 'Column: Column 1', exact: true }).waitFor();
    await dialog.getByRole('button', { name: /^Column:/ }).click();

    const picker = page.getByRole('dialog', { name: 'Choose column', exact: true });

    await picker.getByLabel('Search column destinations').fill('Denied');
    await picker.getByRole('alert').filter({ hasText: 'Destination access removed' }).waitFor();

    assert.equal(
      await picker.getByRole('list', { name: 'Column destinations' }).getByRole('button').count(),
      0,
    );

    denySnapshot = true;
    await page.evaluate(() => window.changeTodoOwner());
    await page.getByRole('alert').filter({ hasText: 'Owner B provider unavailable' }).waitFor();

    assert.equal(
      await page.getByText('Private account A task', { exact: true }).count(),
      0,
      'Old provider cache is never shown for the next owner',
    );

    const beforeRace = requests.length;

    assert.equal(await page.evaluate(() => window.todoTransportRace('headers')), true);

    assert.equal(
      requests.length,
      beforeRace,
      'Account change while resolving auth headers must dispatch no old-owner request',
    );

    holdRefresh = true;
    refreshObserved = new Promise((resolve) => {
      observedRefresh = resolve;
    });

    const lateResponse = page.evaluate(() => window.todoTransportRace('response'));

    await refreshObserved;
    await page.evaluate(() => window.invalidateTodoRequestOwner());
    releaseRefresh();

    assert.equal(
      await lateResponse,
      true,
      'A response after account change cannot enter the previous account cache',
    );

    holdRefresh = false;

    const beforeRecovery = requests.length;
    const recovery = page.evaluate(() => window.todoTransportRace('recovery'));

    await page.waitForFunction(() => window.todoRecoveryStarted);
    await page.evaluate(() => window.finishTodoRecovery());

    assert.equal(await recovery, true);

    assert.equal(
      requests.length,
      beforeRecovery + 1,
      'Account change during auth recovery must not dispatch a replacement request',
    );

    const body = page.evaluate(() => window.todoTransportRace('body'));

    await page.waitForFunction(() => window.todoBodyStarted);
    await page.evaluate(() => window.finishTodoBody());

    assert.equal(
      await body,
      true,
      'Owner fence must remain in force while JSON response body is loading',
    );

    assert.deepEqual(errors, []);

    console.log(`To Do paged destinations and owner cache: ${width}px passed`);
  });
}
