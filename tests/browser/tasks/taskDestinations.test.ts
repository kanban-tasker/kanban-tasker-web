import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const [width, mode] of [
  [390, 'modern'],
  [1280, 'modern'],
  [390, 'legacy'],
  [390, 'unavailable'],
  [390, 'missing-cap'],
] as const) {
  test(`task destinations (${width} / ${mode})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/taskDestinations.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const calls: string[] = [];
    let held!: (value?: void) => void;
    let release!: (value?: void) => void;
    let holdSelection = false;
    let deniedOwner = false;
    let changedRevision = false;
    let firstColumnMode = 'normal';

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      calls.push(url.pathname + url.search);

      if (url.pathname.endsWith('/capabilities')) {
        if (mode === 'unavailable')
          return route.fulfill({ status: 503, json: { detail: 'Capabilities unavailable' } });

        if (mode === 'legacy') return route.fulfill({ status: 404, json: {} });

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections:
              mode === 'missing-cap'
                ? ['boards', 'lists']
                : ['boards', 'lists', 'configured-columns', 'configured-column-details'],
          },
        });
      }

      if (deniedOwner)
        return route.fulfill({ status: 403, json: { detail: 'New owner is not authorized' } });

      if (
        /\/boards\/\d+\/(metadata|configured-columns\/selection)$/.test(url.pathname) ||
        (mode === 'legacy' && /\/boards\/\d+$/.test(url.pathname))
      ) {
        const boardId = Number(url.pathname.match(/boards\/(\d+)/)![1]);

        if (url.pathname.endsWith('/selection')) {
          if (holdSelection && !url.searchParams.has('name')) {
            held();
            await new Promise((resolve) => {
              release = resolve;
            });
          }

          const name = url.searchParams.get('name');

          return route.fulfill({
            json: {
              selected:
                name === 'Existing orphan'
                  ? null
                  : {
                      id: name === 'Deep column' ? 78 : 1,
                      boardId,
                      name: name ?? 'Server default',
                      position: 0,
                    },
              firstConfiguredColumn:
                firstColumnMode === 'none'
                  ? null
                  : {
                      id: 1,
                      boardId,
                      name: firstColumnMode === 'blank' ? '' : 'Server default',
                      position: 0,
                    },
              defaultCategory: 'Server default',
              collectionVersion: changedRevision ? 'v2' : 'v1',
            },
          });
        }

        return route.fulfill({
          json: {
            id: boardId,
            workspaceId: 1,
            name: boardId === 900 ? 'Off-page original board' : 'Beyond first page board',
            notes: '',
          },
        });
      }

      if (url.pathname.endsWith('/boards'))
        return route.fulfill({
          json: {
            items: [{ id: 77, workspaceId: 1, name: 'Beyond first page board', notesPreview: '' }],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
          },
        });

      if (mode === 'legacy' && url.pathname.endsWith('/configured-columns'))
        return route.fulfill({
          json: {
            items: [
              {
                id: 1,
                boardId: 900,
                name: 'Server default',
                position: 0,
                details: { id: 1, boardId: 900, columnName: 'Server default', position: 0 },
              },
            ],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
          },
        });

      if (url.pathname.endsWith('/configured-columns'))
        return route.fulfill({
          json: {
            items: [{ id: 78, boardId: 77, name: 'Deep column', position: 501 }],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
          },
        });

      if (url.pathname.endsWith('/lists')) {
        const ids = url.searchParams.get('query')
          ? [101]
          : Array.from({ length: 50 }, (_, index) => index + 1);

        return route.fulfill({
          json: {
            items: ids.map((id) => ({
              id,
              workspaceId: 1,
              name: `List ${id}`,
              notesPreview: '',
            })),
            nextCursor: url.searchParams.get('query') ? null : 'more',
            collectionVersion: 'v1',
            totalCount: url.searchParams.get('query') ? 1 : 101,
          },
        });
      }

      if (mode === 'legacy' && url.pathname.endsWith('/columns'))
        return route.fulfill({
          json: [{ id: 1, boardId: 900, columnName: 'Server default', position: 0 }],
        });

      if (mode === 'legacy' && url.pathname.endsWith('/lists'))
        return route.fulfill({ json: [{ id: 1, name: 'Legacy list' }] });

      throw new Error(`Unexpected destination request ${url.pathname}`);
    });

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    if (mode === 'unavailable' || mode === 'missing-cap' || mode === 'legacy') {
      await page
        .getByText(
          /Capabilities unavailable|Column selection is not available|Board metadata is not available/,
          { exact: false },
        )
        .first()
        .waitFor();

      assert.equal(
        calls.some((path) => /\/columns$|\/boards$|\/lists$/.test(path)),
        false,
        'Present failed capability never falls back to complete catalogs',
      );

      return;
    }

    await page
      .getByRole('button', { name: 'Board: Off-page original board', exact: true })
      .waitFor();
    await page.getByRole('button', { name: 'Column: Existing orphan', exact: true }).waitFor();

    assert.deepEqual(
      await page.evaluate(() => window.taskDestinations.changes),
      [],
      'Initial orphan category is never implicitly moved',
    );

    await page.getByRole('button', { name: 'Board: Off-page original board', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search board destinations' }).fill('beyond');
    await page.getByRole('button', { name: 'Beyond first page board', exact: true }).click();
    await page.getByRole('button', { name: 'Column: Server default', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Column: Server default', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search column destinations' }).fill('deep');
    await page.getByRole('button', { name: 'Deep column', exact: true }).click();
    await page.getByRole('button', { name: 'Column: Deep column', exact: true }).waitFor();

    const beforeConflict = await page.evaluate(() => window.taskDestinations.changes.length);

    changedRevision = true;
    await page.getByRole('button', { name: 'Column: Deep column', exact: true }).click();
    await page.getByRole('button', { name: 'Deep column', exact: true }).click();
    await page.getByText(/These destinations changed/).waitFor();

    assert.equal(
      await page.evaluate(() => window.taskDestinations.changes.length),
      beforeConflict,
      'A changed collection is not silently accepted',
    );

    changedRevision = false;
    await page.getByRole('button', { name: 'List: List 1', exact: true }).click();
    await page.getByText('50 of 101 matching destinations loaded').waitFor();
    await page.getByRole('textbox', { name: 'Search list destinations' }).fill('101');
    await page.getByRole('button', { name: 'List 101', exact: true }).click();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();

    assert.deepEqual(await page.evaluate(() => window.taskDestinations.copies), [101]);

    assert.equal(
      await page.getByRole('textbox', { name: 'Unsaved task draft' }).inputValue(),
      'Keep my task draft',
    );

    for (const [mode, expected] of [
      ['none', 'Deep column'],
      ['blank', ''],
    ] as const) {
      firstColumnMode = mode;

      const previousChanges = await page.evaluate(() => window.taskDestinations.changes.length);

      await page
        .getByRole('button', { name: 'Board: Beyond first page board', exact: true })
        .click();
      await page.getByRole('button', { name: 'Beyond first page board', exact: true }).click();
      await page.waitForFunction(
        (previous) => window.taskDestinations.changes.length > previous,
        previousChanges,
      );

      assert.equal(
        await page.evaluate(() => window.taskDestinations.changes.at(-1)!.category),
        expected,
        'Board changes preserve the literal first configured name or retain the draft when no columns exist',
      );
    }

    firstColumnMode = 'normal';

    const previous = await page.evaluate(() => window.taskDestinations.changes.length);

    holdSelection = true;

    const started = new Promise((resolve) => {
      held = resolve;
    });

    await page.getByRole('button', { name: 'Board: Beyond first page board', exact: true }).click();
    await page.getByRole('button', { name: 'Beyond first page board', exact: true }).click();
    await started;
    deniedOwner = true;
    await page.evaluate(() => window.taskDestinations.changeOwner!());
    release();
    await page
      .getByText(/New owner is not authorized/)
      .first()
      .waitFor();

    assert.equal(
      await page.evaluate(() => window.taskDestinations.changes.length),
      previous,
      'Old destination lookup cannot mutate a new owner draft',
    );

    assert.equal(
      await page.getByRole('button', { name: 'List: List 101', exact: true }).count(),
      0,
    );

    assert.deepEqual(errors, []);
  });
}
