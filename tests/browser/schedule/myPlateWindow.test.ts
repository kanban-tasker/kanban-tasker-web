import assert from 'node:assert/strict';
import { expect, test, type Page, type Route } from '../../support/playwright';

async function next(page: Page, last: number) {
  await page.getByRole('button', { name: 'Next tasks', exact: true }).click();
  await page.getByText(`Plate ordinal ${last}`, { exact: true }).waitFor({ state: 'attached' });
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 8000;

  while (!(await check()) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 20));

  assert.ok(await check());
}

for (const width of [390, 1280]) {
  test(`My Plate distinguishes an empty workspace from filtered results (${width})`, async ({ page, origin, vite }) => {
    const html = await vite.transformIndexHtml(
      '/plate-fixture',
      '<!doctype html><html lang="en" data-theme="dark"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/myPlateWindow.tsx"></script></body></html>',
    );
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((base) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base };
    }, origin);
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();
      if (route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname.endsWith('/capabilities')) return route.fulfill({
        json: {
          version: 1, defaultPageSize: 50, maxPageSize: 100,
          collections: ['agenda-tasks', 'agenda-task-anchors', 'agenda-task-before-anchors', 'agenda-boards', 'agenda-standard-windows'],
        },
      });
      const items = url.pathname.endsWith('/boards')
        ? [{ id: 7, name: 'Project', workspaceId: 1, workspaceName: 'Workspace', notesPreview: '', taskCount: 0 }]
        : [];

      return route.fulfill({ json: { items, totalCount: items.length, nextCursor: null, collectionVersion: 'v1' } });
    });
    await page.goto(origin);

    const search = page.getByRole('textbox', { name: 'Search tasks' });
    const reset = page.getByRole('button', { name: 'Reset filters' });
    const priority = page.getByRole('combobox', { name: 'Priority' });
    const archive = page.getByRole('combobox', { name: 'Archive' });
    const allBoards = page.getByRole('button', { name: 'Board filter: All boards' });

    await expect(page.getByText('No active tasks.')).toBeVisible();
    await expect(reset).toHaveCount(0);
    await allBoards.click();
    await page.getByRole('button', { name: /Project Workspace/ }).click();
    await priority.click();
    await page.getByRole('option', { name: 'High' }).click();
    await archive.click();
    await page.getByRole('option', { name: 'Include archived' }).click();
    await search.fill('missing');
    await expect(page.getByText('No tasks match the current filters.')).toBeVisible();
    await expect(reset).toBeInViewport({ ratio: 1 });

    await reset.press('Enter');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');
    await expect(allBoards).toBeVisible();
    await expect(priority).toHaveText('All priorities');
    await expect(archive).toHaveText('Active only');
    await expect(page.getByText('No active tasks.')).toBeVisible();
    await expect(reset).toHaveCount(0);
  });

  test(`My Plate windows preserve drafts and fence refresh/owner continuations @scale (${width})`, async ({
    context,
    page,
    vite,
    origin,
  }) => {
    test.setTimeout(90_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/myPlateWindow.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const reads: Array<{ cursor: string | null; anchor: number; before: number }> = [];
    const errors: string[] = [];
    let mode = 'ready';
    let held = false;
    let deferRetryCursor = false;
    let release: () => void = () => {
      throw new Error('No fixture request is held.');
    };

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(route.request().method(), 'GET');

      if (url.pathname.endsWith('/paging/capabilities'))
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'agenda-tasks',
              'agenda-task-anchors',
              'agenda-task-before-anchors',
              'agenda-boards',
              'agenda-standard-windows',
            ],
          },
        });

      assert.equal(url.pathname, '/api/v1/agenda/my-plate/tasks');
      assert.equal(url.searchParams.get('pageSize'), '50');
      assert.equal(url.searchParams.get('scope'), 'current');
      assert.equal(url.searchParams.get('workspaceId'), '1');

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorTaskId'));
      const before = Number(url.searchParams.get('beforeTaskId'));

      if (cursor || anchor || before) assert.equal(url.searchParams.get('collectionVersion'), 'v1');

      reads.push({ cursor, anchor, before });

      // Cached rows are still visible while a multi-page retry is rebuilding.
      // Delay its next dispatch so a missing readiness barrier reproduces the CI race.
      if (deferRetryCursor && cursor) {
        deferRetryCursor = false;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }

      const captured = mode;

      if (captured === 'held') {
        mode = 'ready';
        held = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }

      if (captured === 'failed')
        return route.fulfill({ status: 503, json: { message: 'Disconnected temporarily' } });

      if (captured === 'denied')
        return route.fulfill({ status: 403, json: { message: 'Access removed' } });

      const start = cursor
        ? Number(cursor)
        : anchor
          ? anchor - 1
          : before
            ? Math.max(0, before - 51)
            : 0;

      const end = before ? before - 1 : Math.min(1000, start + 50);

      const items = Array.from({ length: end - start }, (_, at) => ({
        id: start + at + 1,
        workspaceId: captured === 'mismatched' ? 2 : 1,
        boardId: 7,
        title: `Plate ordinal ${start + at + 1}`,
        category: 'Open',
        priority: 'None',
        tags: '',
        description: '',
        workspaceName: 'Fixture',
        boardName: 'Fixture board',
        columnName: 'Open',
        colorKey: 'None',
      }));

      return route.fulfill({
        json: {
          items,
          nextCursor: before ? (start ? `before-${start}` : null) : end < 1000 ? String(end) : null,
          collectionVersion: 'v1',
          totalCount: cursor ? null : 1000,
          isAnchoredWindow: Boolean(anchor || before),
        },
      });
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    const rows = page.locator('.overview-results .task-row');
    const retained = () =>
      page.locator('.overview-results').getAttribute('data-retained-task-count');

    await page.getByText('Plate ordinal 50', { exact: true }).waitFor();

    assert.equal(reads.length, 1, 'idle content cannot drain the account');

    await page.getByText('Plate ordinal 1', { exact: true }).click();
    await page.getByLabel('Independent task draft').fill('Unsaved exact draft');

    for (let index = 0; index < 5; index++) await next(page, (index + 2) * 50);

    const pinnedReads = reads.length;

    await page.getByRole('button', { name: 'Next tasks', exact: true }).click();

    assert.equal(reads.length, pinnedReads, 'an open task cannot be silently evicted');

    assert.equal(
      await page.getByLabel('Independent task draft').inputValue(),
      'Unsaved exact draft',
    );

    await page.evaluate(() => window.plateFixture.closeEditor());

    for (let index = 6; index < 20; index++) {
      await next(page, (index + 1) * 50);

      assert.ok(Number(await retained()) <= 300);
      assert.ok((await rows.count()) <= 300);
    }

    assert.equal(await retained(), '300');

    await page.getByText('1000 tasks', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Previous tasks', exact: true }).click();
    await page.getByText('Plate ordinal 651', { exact: true }).waitFor();

    assert.ok(reads.some((read) => read.before === 701));

    for (let first = 601; first >= 1; first -= 50) {
      await page.getByRole('button', { name: 'Previous tasks', exact: true }).click();
      await page
        .getByText(`Plate ordinal ${first}`, { exact: true })
        .waitFor({ state: 'attached' });

      assert.ok(Number(await retained()) <= 300);
    }

    await page
      .getByRole('button', { name: 'Previous tasks', exact: true })
      .waitFor({ state: 'hidden' });

    // The reminted tail is inclusive: its first50-row read contributes49 new rows.
    for (let last = 349; last <= 649; last += 50) await next(page, last);

    await page.locator('.overview-results').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.getByRole('button', { name: 'Beginning of tasks', exact: true }).click();
    await page.getByText('Plate ordinal 1', { exact: true }).waitFor();

    assert.equal(await retained(), '50');

    assert.equal(
      await page.locator('.overview-results').evaluate((element) => element.scrollTop),
      0,
    );

    assert.ok(
      await page.locator('[data-task-id="1"]').evaluate((element) => {
        const row = element.getBoundingClientRect();
        const viewport = element.closest<HTMLElement>('.overview-results')!.getBoundingClientRect();

        return row.bottom > viewport.top && row.top < viewport.bottom;
      }),
      'Beginning exposes the actual first row, not only its retained identity',
    );

    await until(() => page.getByRole('button', { name: 'Next tasks', exact: true }).isEnabled());
    mode = 'held';
    held = false;
    await page.getByRole('button', { name: 'Next tasks', exact: true }).click();
    await until(() => held);

    const position = await page.locator('.overview-results').evaluate((element) => {
      element.scrollTop = 150;
      element.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true }));

      return element.scrollTop;
    });

    assert.ok(position > 0);

    release();
    await page.getByText('Plate ordinal 100', { exact: true }).waitFor({ state: 'attached' });

    assert.equal(
      await page.locator('.overview-results').evaluate((element) => element.scrollTop),
      position,
      'held result cannot reset newer input',
    );

    mode = 'failed';
    await page.evaluate(() => window.plateFixture.refresh());
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).waitFor();

    assert.equal(await rows.count(), 100, 'disconnect retains coherent summaries');

    mode = 'ready';
    deferRetryCursor = true;
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).click();
    await page.getByText('Plate ordinal 100', { exact: true }).waitFor({ state: 'attached' });
    await page
      .getByRole('button', { name: 'Retry tasks', exact: true })
      .waitFor({ state: 'hidden' });

    await until(() => page.getByRole('button', { name: 'Next tasks', exact: true }).isEnabled());
    mode = 'held';
    held = false;
    await page.getByRole('button', { name: 'Next tasks', exact: true }).click();
    await until(() => held);
    await page.evaluate(() => window.plateFixture.replaceOwner());
    await page.getByText('Plate ordinal 50', { exact: true }).waitFor({ state: 'attached' });
    await until(async () => (await retained()) === '50');
    release();
    await page.waitForTimeout(100);

    assert.equal(await retained(), '50', 'retired owner response cannot append old rows');

    mode = 'mismatched';
    await page.evaluate(() => window.plateFixture.refresh());
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).waitFor();

    assert.equal(
      await retained(),
      '50',
      'wrong-workspace wire rows cannot replace current authorized summaries',
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).click();
    await page
      .getByRole('button', { name: 'Retry tasks', exact: true })
      .waitFor({ state: 'hidden' });
    mode = 'denied';
    await page.evaluate(() => window.plateFixture.refresh());
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).waitFor();

    assert.equal(await rows.count(), 0);
    assert.equal(await retained(), '0');

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry tasks', exact: true }).click();
    await page.getByText('Plate ordinal 50', { exact: true }).waitFor({ state: 'attached' });
    await page
      .getByRole('button', { name: 'Retry tasks', exact: true })
      .waitFor({ state: 'hidden' });

    assert.equal(
      await retained(),
      '50',
      'same-owner reconnect restores an authorized bounded window',
    );

    assert.deepEqual(errors, []);

    console.log(
      `My Plate ${width}px: actual1000, <=300 summaries, reverse/beginning, editor pin/draft, held scroll, disconnect retry, owner and denial pass.`,
    );
  });
}
