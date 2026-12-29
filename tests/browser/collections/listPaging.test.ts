import assert from 'node:assert/strict';
import { expect, test, type Locator, type Page, type Route } from '../../support/playwright';

test.use({ timezoneId: 'America/New_York' });

for (const [width, theme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`list paging @scale (${width} / ${theme})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/list-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/listPaging.tsx"></script></body></html>',
    );

    const item = (id: number) => ({
      id,
      listId: 1,
      title: id === 101 ? 'Needle beyond first page' : `Item ${id}`,
      notes: 'Complete editable item notes',
      sortOrder: id,
      isCompleted: false,
      recurrenceKind: 'None',
      recurrenceInterval: 1,
    });

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    const reads: string[] = [];
    const writes: unknown[] = [];
    const errors: string[] = [];
    let hiddenCompleted = false;
    let large = false;

    await context.route('**/*', (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (route.request().method() === 'POST') {
        if (url.pathname === '/api/v1/workspaces/6/lists') {
          const body = route.request().postDataJSON();

          assert.equal(body.appendToEnd, true);
          assert.equal(body.sortOrder, 0, 'Partial visible count is not a creation position');

          return route.fulfill({ json: { ...body, id: 10, sortOrder: 101 } });
        }

        assert.equal(url.pathname, '/api/v1/workspaces/6/lists/1/items/1/position');

        writes.push(route.request().postDataJSON());

        return route.fulfill({ json: item(1) });
      }

      assert.equal(route.request().method(), 'GET');

      reads.push(url.pathname + url.search);

      if (url.pathname === '/api/v1/paging/capabilities')
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'lists',
              'list-items',
              'list-append',
              'list-anchors',
              'list-before-anchors',
              'list-item-anchors',
              'list-item-before-anchors',
            ],
          },
        });

      if (url.pathname === '/api/v1/workspaces/6/lists') {
        assert.equal(url.searchParams.get('archive'), 'active');

        if (large)
          return route.fulfill({
            json: largePage(url, 'ListId', (id) => ({
              id,
              name: `Collection ${id}`,
              sortOrder: id,
              itemCount: 1000,
              completedItemCount: 0,
            })),
          });

        const more = url.searchParams.has('cursor');
        const search = url.searchParams.get('query');

        return route.fulfill({
          json: {
            items: (more || search ? [2] : [1]).map((id) => ({
              id,
              name: id === 1 ? 'Paged checklist' : 'Later checklist',
              notesPreview: 'Short notes preview',
              sortOrder: id,
              itemCount: hiddenCompleted ? 62 : 61,
              completedItemCount: hiddenCompleted ? 1 : 0,
            })),
            nextCursor: more || search ? null : 'next-lists',
            collectionVersion: 'lists-v1',
            totalCount: search ? 1 : 2,
            isAnchoredWindow:
              url.searchParams.has('anchorListId') || url.searchParams.has('beforeListId'),
          },
        });
      }

      if (/\/lists\/[12]\/metadata$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').at(-2));

        return route.fulfill({
          json: {
            id,
            name: id === 1 ? 'Paged checklist' : 'Later checklist',
            notes: 'Complete notes beyond the summary preview.',
            sortOrder: id,
          },
        });
      }

      if (url.pathname === '/api/v1/workspaces/6/lists/1/items') {
        assert.equal(url.searchParams.get('pageSize'), '50');

        const day =
          Date.parse(url.searchParams.get('dueTodayTo')!) -
          Date.parse(url.searchParams.get('dueTodayFrom')!);

        assert.ok(day >= 23 * 3600000 && day <= 25 * 3600000);

        if (large)
          return route.fulfill({
            json: {
              ...largePage(url, 'ItemId', item),
              itemCounts: { openCount: 1000, completedCount: 0, dueTodayCount: 7 },
            },
          });

        const search = url.searchParams.get('Query');
        const more = url.searchParams.has('cursor');
        const ids = search
          ? [101]
          : Array.from({ length: more ? 11 : 50 }, (_, i) => i + (more ? 51 : 1));

        return route.fulfill({
          json: {
            items: ids.map(item),
            nextCursor: search || more ? null : 'next',
            collectionVersion: 'v1',
            totalCount: search ? 1 : 61,
            isAnchoredWindow:
              url.searchParams.has('anchorItemId') || url.searchParams.has('beforeItemId'),
            itemCounts: more
              ? null
              : { openCount: search ? 1 : 61, completedCount: 0, dueTodayCount: search ? 0 : 7 },
          },
        });
      }

      throw new Error(`Unexpected route ${url.pathname}`);
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/list-fixture?theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await rowCount(page.locator('.list-item-row'), 50);
    await page.getByText('61 open', { exact: true }).waitFor();
    await page.getByText('7 due today', { exact: true }).waitFor();

    if (width === 390) {
      // A short collection should leave room for the selected list on a phone.
      const collection = page.locator('.lists-selector [data-list-window-id]');

      await expect(collection).toBeInViewport();
      await expect(page.getByLabel('New item', { exact: true })).toBeInViewport();
    }

    assert.equal(reads.filter((path) => path.includes('/items?')).length, 1);

    assert.equal(
      reads.filter((path) => new URL(path, origin).pathname === '/api/v1/workspaces/6/lists')
        .length,
      1,
    );

    await continueLoading(page, 'lists');
    await rowCount(page.locator('.lists-selector .MuiListItemButton-root'), 2);
    await page
      .locator('.lists-selector .MuiListItemButton-root')
      .filter({ hasText: 'Later checklist' })
      .getByTitle('Edit list')
      .click();
    await page.getByRole('dialog').getByLabel('Description').waitFor();

    assert.equal(
      await page.getByRole('dialog').getByLabel('Description').inputValue(),
      'Complete notes beyond the summary preview.',
    );

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByLabel('Search lists', { exact: true }).fill('Later');
    await rowCount(page.locator('.lists-selector .MuiListItemButton-root'), 1);

    assert.equal(await page.locator('.lists-selector .MuiListItemButton-root').count(), 1);

    await page.getByLabel('Search lists', { exact: true }).fill('');
    await rowCount(page.locator('.lists-selector .MuiListItemButton-root'), 1);
    await page
      .locator('.list-item-row')
      .filter({ hasText: /^Item 50/ })
      .getByTitle('Move down', { exact: true })
      .click();
    await page
      .getByText('Load more items before moving to this boundary.', { exact: true })
      .waitFor();

    assert.equal(writes.length, 0, 'partial page cannot be treated as actual list end');

    await continueLoading(page, 'items');
    await rowCount(page.locator('.list-item-row'), 61);
    await page
      .locator('.list-item-row')
      .filter({ has: page.getByText('Item 1', { exact: true }) })
      .getByTitle('Move down', { exact: true })
      .click();
    await rowCount(page.locator('.list-item-row'), 61);

    assert.deepEqual(writes, [{ afterItemId: 2, beforeItemId: 3, collectionVersion: 'v1' }]);

    await page.getByPlaceholder('Search list items').fill('Needle');
    await page.getByText('Needle beyond first page', { exact: true }).waitFor();
    await rowCount(page.locator('.list-item-row'), 1);

    assert.equal(await page.locator('.list-item-row').count(), 1);
    assert.equal(await page.getByTitle('Move down', { exact: true }).isDisabled(), true);

    assert.equal(
      await page.evaluate(async () => (await window.tryCreatePagedList()).sortOrder),
      101,
    );

    assert.equal(
      await page.evaluate(async () => {
        try {
          await window.trySaveListSummary();

          return false;
        } catch {
          return true;
        }
      }),
      true,
    );

    hiddenCompleted = true;
    await page.reload();
    await rowCount(page.locator('.list-item-row'), 50);

    assert.equal(
      await page
        .locator('.list-item-row')
        .first()
        .getByTitle('Move down', { exact: true })
        .isDisabled(),
      true,
      'Filtered item counts cannot prove hidden completed neighbors are absent',
    );

    large = true;
    await page.reload();
    await rowCount(page.locator('.list-item-row'), 50);
    await page.getByText('1000 open', { exact: true }).waitFor();
    await traverse(page, '.lists-selector', 'lists', 'Earlier lists');
    await traverse(page, '.list-group-stack', 'items', 'Earlier items');
    await page.getByText('1000 open', { exact: true }).waitFor();

    assert.ok(reads.some((path) => path.includes('beforeListId=')));
    assert.ok(reads.some((path) => path.includes('beforeItemId=')));
    assert.deepEqual(errors, []);

    async function continueLoading(page: Page, label: string) {
      const control = page.getByRole('button', { name: 'Continue loading ' + label, exact: true });

      await control.focus();
      await page.keyboard.press('Enter');
    }

    function largePage<T>(url: URL, suffix: string, row: (id: number) => T) {
      assert.equal(url.searchParams.get('pageSize'), '50');

      const before = Number(url.searchParams.get(`before${suffix}`));
      const anchor = Number(url.searchParams.get(`anchor${suffix}`));
      const start = before
        ? Math.max(1, before - 50)
        : Number(url.searchParams.get('cursor')) || anchor || 1;
      const end = before ? before - 1 : Math.min(1000, start + 49);

      return {
        items: Array.from({ length: end - start + 1 }, (_, index) => row(start + index)),
        nextCursor: before
          ? start > 1
            ? String(start)
            : null
          : end < 1000
            ? String(end + 1)
            : null,
        collectionVersion: 'large-v1',
        totalCount: 1000,
        isAnchoredWindow: Boolean(before || anchor),
      };
    }

    async function traverse(page: Page, selector: string, label: string, earlier: string) {
      const root = page.locator(selector);
      const rows = root.locator('[data-list-window-id]');

      for (
        let turn = 0;
        turn < 25 && (await rows.last().getAttribute('data-list-window-id')) !== '1000';
        turn++
      ) {
        const oldTail = await rows.last().getAttribute('data-list-window-id');

        await root.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        await continueLoading(page, label);

        try {
          await page.waitForFunction(
            ({ selector, oldTail }) =>
              document
                .querySelector<HTMLElement>(selector)
                ?.querySelectorAll<HTMLElement>('[data-list-window-id]')
                ?.item(
                  document
                    .querySelector<HTMLElement>(selector)!
                    .querySelectorAll<HTMLElement>('[data-list-window-id]').length - 1,
                )?.dataset.listWindowId !== oldTail,
            { selector, oldTail },
          );
        } catch (error) {
          console.error(
            'Lists traversal non-progress',
            await root.evaluate((element) => ({
              count: element.querySelectorAll<HTMLElement>('[data-list-window-id]').length,
              first:
                element.querySelector<HTMLElement>('[data-list-window-id]')?.dataset.listWindowId,
              top: element.scrollTop,
              height: element.scrollHeight,
              viewport: element.clientHeight,
              status: element.querySelector<HTMLElement>('[data-scroll-continuation]')?.textContent,
              focus: document.activeElement?.textContent,
            })),
            { selector, oldTail },
          );

          throw error;
        }

        assert.ok((await rows.count()) <= 300);
      }

      assert.equal(await rows.last().getAttribute('data-list-window-id'), '1000');

      for (
        let turn = 0;
        turn < 25 && (await rows.first().getAttribute('data-list-window-id')) !== '1';
        turn++
      ) {
        const oldHead = await rows.first().getAttribute('data-list-window-id');

        await root.evaluate((element: { scrollTop: number }) => {
          element.scrollTop = 0;
        });
        await root.getByRole('button', { name: earlier, exact: true }).click();
        await page.waitForFunction(
          ({ selector, oldHead }) =>
            document
              .querySelector<HTMLElement>(selector)
              ?.querySelector<HTMLElement>('[data-list-window-id]')?.dataset.listWindowId !==
            oldHead,
          { selector, oldHead },
        );

        assert.ok((await rows.count()) <= 300);
      }

      assert.equal(await rows.first().getAttribute('data-list-window-id'), '1');
    }

    async function rowCount(locator: Locator, count: number) {
      const deadline = Date.now() + 8000;

      while ((await locator.count()) !== count && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 25));

      assert.equal(await locator.count(), count);
    }
  });
}
