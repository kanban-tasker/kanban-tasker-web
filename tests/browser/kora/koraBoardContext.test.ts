import assert from 'node:assert/strict';
import { expect, test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`kora board context (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/context-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/koraPaging.tsx"></script></body></html>',
    );

    const waitFor = async (predicate: () => unknown) => {
      await expect
        .poll(predicate, {
          timeout: 5000,
          intervals: [20],
          message: 'Expected isolated request did not start within five seconds',
        })
        .toBeTruthy();
    };

    await page.setViewportSize({ width, height: 950 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    let mode = 'modern';
    let metadataMode = 'ready';
    let boardReads = 0;
    let legacyReads = 0;
    let releaseMetadata: ((value?: void) => void) | undefined;
    let releaseSearch: ((value?: void) => void) | undefined;
    let wrongScope = false;
    let catalogMode = false;
    let expireCatalogCursor = false;
    let catalogVersion = 'catalog-v1';

    const catalogReads: {
      anchor: number | undefined;
      before: number | undefined;
      cursor: string | null;
    }[] = [];

    const metadataReads: { id: number; workspaceId: number }[] = [];
    const errors: string[] = [];

    const board = (id: number, workspaceId = 1) => ({
      id,
      workspaceId,
      name: `Board ${id}`,
      description: '',
      notes: '',
      archivedAt: null,
    });

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/ai/availability')
        return route.fulfill({ json: { available: true, reason: null, policyVersion: 'synthetic-test' } });

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(
        route.request().method(),
        'GET',
        'Context selection must not invoke AI or mutate',
      );

      if (url.pathname.endsWith('/paging/capabilities')) {
        if (mode !== 'modern')
          return route.fulfill({
            status: mode === 'legacy' ? 404 : 503,
            json: { detail: 'Paging is unavailable.' },
          });

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'boards',
              'board-anchors',
              'board-before-anchors',
              'ai-conversations',
              'ai-conversation-anchors',
              'ai-conversation-before-anchors',
            ],
          },
        });
      }

      if (url.pathname.endsWith('/conversations'))
        return route.fulfill({
          json: { items: [], nextCursor: null, collectionVersion: '1', totalCount: 0 },
        });

      const workspaceId = Number(url.pathname.match(/workspaces\/(\d+)/)?.[1]);

      if (url.pathname.endsWith('/boards')) {
        boardReads++;

        assert.equal(url.searchParams.get('archive'), 'active');
        assert.equal(url.searchParams.get('pageSize'), '50');

        if (catalogMode) {
          assert.equal(workspaceId, 1, 'The catalog must retain its exact workspace owner');

          const anchor = Number(url.searchParams.get('anchorBoardId')) || undefined;
          const before = Number(url.searchParams.get('beforeBoardId')) || undefined;
          const cursor = url.searchParams.get('cursor');

          catalogReads.push({ anchor, before, cursor });

          if (expireCatalogCursor && cursor) {
            expireCatalogCursor = false;
            catalogVersion = 'catalog-v2';

            return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
          }

          let offset = 0;

          if (cursor) offset = Number(cursor);
          else if (before) offset = Math.max(0, before - 51);
          else if (anchor) offset = anchor - 1;

          const items = Array.from({ length: Math.min(50, 400 - offset) }, (_, index) =>
            board(offset + index + 1, workspaceId),
          );
          let nextCursor: string | null = null;

          if (before && offset > 0) nextCursor = String(offset);
          else if (!before && offset + 50 < 400) nextCursor = String(offset + 50);

          return route.fulfill({
            json: {
              items,
              nextCursor,
              collectionVersion: catalogVersion,
              isAnchoredWindow: Boolean(anchor || before),
              totalCount: 400,
            },
          });
        }

        const query = url.searchParams.get('query');

        if (query === 'slow')
          await new Promise((resolve) => {
            releaseSearch = resolve;
          });

        const items = query
          ? [board(query === 'slow' ? 10 : 120, workspaceId)]
          : url.searchParams.has('cursor')
            ? [board(120, workspaceId)]
            : [board(1, workspaceId), board(2, workspaceId)];

        return route.fulfill({
          json: {
            items,
            nextCursor: query || url.searchParams.has('cursor') ? null : 'next',
            collectionVersion: '1',
            totalCount: query ? 1 : 3,
          },
        });
      }

      if (url.pathname.endsWith('/boards')) {
        legacyReads++;

        return route.fulfill({ json: [board(1), board(120)] });
      }

      const metadata = url.pathname.match(/\/boards\/(\d+)(?:\/metadata)?$/);

      if (metadata) {
        metadataReads.push({ id: Number(metadata[1]), workspaceId });

        if (metadataMode === 'delayed')
          await new Promise((resolve) => {
            releaseMetadata = resolve;
          });

        if (metadataMode === 'denied')
          return route.fulfill({ status: 403, json: { detail: 'Board access was removed.' } });

        return route.fulfill({
          json: {
            ...board(Number(metadata[1]), wrongScope ? 99 : workspaceId),
            name: `Exact board ${metadata[1]}`,
            archivedAt: metadataMode === 'archived' ? '2026-09-29T00:00:00Z' : null,
          },
        });
      }

      assert.fail(`Unexpected request ${url.pathname}`);
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/context-fixture`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const picker = page.getByRole('button', { name: /^Context:/ });
    const draft = page.getByRole('textbox', { name: 'Ask Kora' });

    await picker.waitFor();

    assert.equal(boardReads, 0, 'No eager board discovery before opening context');

    await draft.fill('Keep this draft');
    const allowComposition = await draft.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', isComposing: true, cancelable: true, bubbles: true,
    })));
    assert.ok(allowComposition, 'Let the input method finish its composition without submitting');
    const allowRepeat = await draft.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', repeat: true, cancelable: true, bubbles: true,
    })));
    assert.equal(allowRepeat, false, 'Held Enter must not insert blank lines or send a second message');
    assert.equal(await draft.inputValue(), 'Keep this draft');
    await picker.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Choose context' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Choose context' }).waitFor({ state: 'hidden' });
    await expect(picker).toBeFocused();
    await picker.click();
    await page.getByText('2 of 3 matching destinations loaded').waitFor();
    await page.getByRole('button', { name: 'Load more destinations' }).click();
    await page.getByRole('button', { name: 'Board 120', exact: true }).click();
    await page.getByRole('button', { name: 'Context: Exact board 120' }).waitFor();

    assert.equal(await draft.inputValue(), 'Keep this draft');
    assert.equal(legacyReads, 0);

    catalogMode = true;

    const selectedMetadataReads = metadataReads.length;

    await picker.click();

    const catalog = page.getByRole('list', { name: 'Context destinations' });

    await catalog.locator('[data-catalog-id="1"]').waitFor();

    for (let tail = 50; tail < 400; tail += 50) {
      await page.getByRole('button', { name: 'Load more destinations', exact: true }).click();
      await catalog.locator(`[data-catalog-id="${tail + 50}"]`).waitFor();

      assert.ok((await catalog.locator('[data-catalog-id]').count()) <= 300);
    }

    assert.equal(
      await catalog.locator('[data-catalog-id]').first().getAttribute('data-catalog-id'),
      '101',
    );

    for (const head of [101, 51]) {
      const priorReads = catalogReads.length;

      await page.getByRole('button', { name: 'Earlier context destinations', exact: true }).click();
      await waitFor(() => catalogReads.length > priorReads);

      assert.equal(
        catalogReads.at(-1)!.before,
        head,
        'Reverse reads must forward the real preceding board anchor',
      );

      await catalog.locator(`[data-catalog-id="${head - 50}"]`).waitFor();

      assert.ok((await catalog.locator('[data-catalog-id]').count()) <= 300);
    }

    await page.getByRole('button', { name: 'Load more destinations', exact: true }).click();
    await waitFor(() => catalogReads.some((read) => read.anchor === 300 && read.cursor === null));
    await catalog.locator('[data-catalog-id="349"]').waitFor();
    expireCatalogCursor = true;

    const refreshStart = catalogReads.length;

    await page.getByRole('button', { name: 'Load more destinations', exact: true }).click();
    await waitFor(() => catalogVersion === 'catalog-v2' && catalogReads.length >= refreshStart + 7);

    assert.equal(
      catalogReads[refreshStart + 1].anchor,
      50,
      'Refresh must re-seek the retained head, not restart discovery',
    );

    await page.getByText('300 of 400 matching destinations loaded').waitFor();

    assert.equal(
      await catalog.locator('[data-catalog-id]').first().getAttribute('data-catalog-id'),
      '50',
    );

    assert.equal(
      await catalog.locator('[data-catalog-id]').last().getAttribute('data-catalog-id'),
      '349',
    );

    const retainedIds = await catalog
      .locator('[data-catalog-id]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.catalogId));

    assert.equal(new Set(retainedIds).size, retainedIds.length);

    assert.equal(
      metadataReads.length,
      selectedMetadataReads,
      'Discovery does not replace independently authorized selected metadata',
    );

    assert.deepEqual(metadataReads.at(-1), { id: 120, workspaceId: 1 });
    // The open modal correctly hides the composer from accessibility navigation.
    await expect(page.getByLabel('Ask Kora', { exact: true })).toHaveValue('Keep this draft');

    await page.getByRole('button', { name: 'Close destination picker', exact: true }).click();

    assert.equal(await picker.innerText(), 'Context: Exact board 120');

    catalogMode = false;
    metadataMode = 'denied';
    await picker.click();
    await page.getByRole('button', { name: 'Board 1', exact: true }).click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Your context and draft are unchanged' })
      .waitFor();

    assert.equal(await picker.innerText(), 'Context: Exact board 120');

    for (const invalid of ['archived', 'wrong-scope']) {
      metadataMode = invalid === 'archived' ? invalid : 'ready';
      wrongScope = invalid === 'wrong-scope';
      await picker.click();
      await page.getByRole('button', { name: 'Board 1', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'no longer available' }).waitFor();

      assert.equal(await picker.innerText(), 'Context: Exact board 120');
    }

    wrongScope = false;
    metadataMode = 'ready';
    await picker.click();

    const search = page.getByLabel('Search context destinations');

    await search.fill('slow');
    await waitFor(() => releaseSearch);
    await search.fill('needle');
    await page.getByRole('button', { name: 'Board 120', exact: true }).waitFor();
    releaseSearch!();
    await page.getByRole('button', { name: 'Board 120', exact: true }).click();

    assert.equal(await page.getByRole('button', { name: 'Board 10', exact: true }).count(), 0);

    await page.getByRole('button', { name: 'Context: Exact board 120' }).waitFor();
    await picker.click();
    await page.getByRole('button', { name: 'All boards', exact: true }).click();
    await page.getByRole('button', { name: 'Context: All boards' }).waitFor();
    metadataMode = 'delayed';
    await picker.click();
    await page.getByRole('button', { name: 'Board 1', exact: true }).click();
    await page.getByText('Checking board context...').waitFor();

    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);

    await waitFor(() => releaseMetadata);
    await page.getByRole('button', { name: 'Switch fixture workspace' }).click();
    releaseMetadata!();
    await page.getByRole('button', { name: 'Context: All boards' }).waitFor();
    await page.getByRole('button', { name: 'Switch fixture workspace' }).click();

    assert.equal(
      await picker.innerText(),
      'Context: All boards',
      'Returning to old workspace must not resurrect its selection',
    );

    metadataMode = 'ready';
    await picker.click();
    await page.getByRole('button', { name: 'Board 1', exact: true }).click();
    await page.getByRole('button', { name: 'Context: Exact board 1' }).waitFor();
    metadataMode = 'delayed';
    releaseMetadata = undefined;
    await picker.click();
    await page.getByRole('button', { name: 'Board 2', exact: true }).click();
    await waitFor(() => releaseMetadata);
    await page.getByRole('button', { name: 'Replace fixture session' }).click();
    releaseMetadata!();
    await page.getByRole('button', { name: 'Context: All boards' }).waitFor();

    assert.equal(await draft.inputValue(), 'Keep this draft');

    metadataMode = 'ready';
    mode = 'legacy';
    await page.reload();
    await picker.click();
    await page.getByRole('alert').filter({ hasText: 'Paged boards are not available' }).waitFor();

    assert.equal(legacyReads, 0, 'Missing capability cannot enumerate a retired board array');

    mode = 'unavailable';
    await page.reload();
    await picker.click();
    await page.getByRole('alert').filter({ hasText: 'Paging is unavailable' }).waitFor();

    assert.equal(legacyReads, 0, 'Dependency failure cannot select legacy discovery');

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    assert.deepEqual(errors, []);
  });
}
