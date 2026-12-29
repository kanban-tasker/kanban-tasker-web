import assert from 'node:assert/strict';
import { test, type Locator, type Page, type Route } from '../../support/playwright';
import { expect } from '@playwright/test';

for (const theme of ['light', 'dark']) for (const width of [1280, 390, 320]) {
  test(`workspace switcher presentation ${width}/${theme}`, async ({ page, context, vite, origin }) => {
    const html = await vite.transformIndexHtml('/presentation-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/workspacePaging.tsx"></script></body></html>');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      return route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: html }) : route.continue();
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${origin}/?presentation=1&theme=${theme}`);
    const panel = page.locator('.workspace-menu-panel');
    for (const scale of [1, 2]) {
      await page.evaluate(value => { document.documentElement.style.fontSize = `${value * 100}%`; }, scale);
      await page.getByRole('button', { name: 'Open workspace switcher' }).click();
      await expect(panel).toBeVisible();
      await expect(page.locator('.workspace-menu .MuiPaper-root')).toHaveCSS('transform', 'none');
      const bounds = await panel.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      for (const name of ['New workspace', 'Manage workspaces']) {
        expect((await panel.getByRole('button', { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.getByPlaceholder('Search workspaces').fill('Long workspace');
      const row = panel.locator('.workspace-menu-row');
      await expect(row).toHaveCount(1);
      await page.getByPlaceholder('Search workspaces').press('Tab');
      await expect(row).toBeFocused();
      expect(await row.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('solid');
      await row.press('Enter');
      await expect(panel).toBeHidden();
      await expect(page.getByLabel('Selected workspace')).toHaveText('2');
    }
    await page.getByRole('button', { name: 'Open workspace switcher' }).click();
    for (const [name, action] of [['New workspace', 'create'], ['Manage workspaces', 'manage']]) {
      await page.getByRole('button', { name, exact: true }).click();
      await expect(page.getByLabel('Workspace action')).toHaveText(action);
    }
    expect(errors).toEqual([]);
  });
}

for (const [width, theme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`workspace paging @scale (${width} / ${theme})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/paging-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/workspacePaging.tsx"></script></body></html>',
    );

    const workspace = (id: number) => ({
      id,
      name: id === 101 ? 'Needle outside first page' : `Workspace ${id}`,
      description: 'Synthetic complete workspace description',
      slug: `workspace-${id}`,
      role: 'Owner',
      createdAt: '2026-09-26T00:00:00Z',
      boardCount: 2,
      listCount: 1,
    });

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    const requests: string[] = [];
    const errors: string[] = [];
    let throttleFirstWorkspaceRead = true;

    await context.route('**/*', (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(route.request().method(), 'GET');

      requests.push(url.pathname + url.search);

      if (url.pathname === '/api/v1/paging/capabilities')
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: ['workspaces'],
          },
        });

      if (url.pathname === '/api/v1/workspaces') {
        assert.equal(url.searchParams.get('pageSize'), '50');

        if (throttleFirstWorkspaceRead) {
          throttleFirstWorkspaceRead = false;

          return route.fulfill({
            status: 429,
            headers: { 'Retry-After': '2' },
            json: { detail: 'Too many requests' },
          });
        }

        const archived = url.searchParams.get('archive') === 'archived';
        const search = url.searchParams.get('query');

        if (search === 'Denied')
          return route.fulfill({ status: 403, json: { detail: 'Workspace access removed' } });

        const next = url.searchParams.has('cursor');

        const ids =
          search === 'Empty'
            ? []
            : search
              ? [101]
              : archived
                ? [104, 105]
                : Array.from({ length: 50 }, (_, index) => index + (next ? 51 : 1));

        const items = ids.map((id) => ({
          ...workspace(id),
          archivedAt: archived ? '2026-09-25T00:00:00Z' : null,
        }));

        return route.fulfill({
          json: {
            items,
            nextCursor: search || archived || next ? null : 'next',
            collectionVersion: 'v1',
            totalCount: search ? ids.length : archived ? 2 : 103,
            counts: next ? null : { activeCount: 103, archivedCount: 2 },
          },
        });
      }

      throw new Error(`Unexpected route ${url.pathname}`);
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/paging-fixture?theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByRole('alert').filter({ hasText: 'Too many requests' }).waitFor();

    const retry = page.getByRole('button', { name: 'Retry', exact: true });

    assert.equal(await retry.isEnabled(), false, 'The sole recovery respects Retry-After');

    assert.equal(
      await page.getByRole('heading', { name: 'No active workspaces', exact: true }).count(),
      0,
      'An unavailable first read is not an empty collection',
    );

    assert.equal(
      await page.getByRole('button', { name: 'Waiting before retry', exact: true }).count(),
      0,
      'Do not duplicate recovery below the collection',
    );

    assert.equal(requests.filter((path) => path.startsWith('/api/v1/workspaces')).length, 1);

    await retry.evaluate((button) => (button as HTMLElement).click());

    assert.equal(
      requests.filter((path) => path.startsWith('/api/v1/workspaces')).length,
      1,
      'Disabled recovery cannot replace the controller and escape cooldown',
    );

    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].some(
        (button) => button.textContent === 'Retry' && !button.disabled,
      ),
    );

    assert.equal(
      requests.filter((path) => path.startsWith('/api/v1/workspaces')).length,
      1,
      'Cooldown expiry does not create automatic network retries',
    );

    await retry.click();
    await rowCount(page.locator('.workspace-management-card'), 50);

    assert.equal(requests.filter((path) => path.startsWith('/api/v1/workspaces')).length, 2);
    assert.equal(requests.filter((path) => path === '/api/v1/paging/capabilities').length, 1);

    await page.getByRole('tab', { name: 'Active (103)', exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Archived (2)', exact: true }).waitFor();
    await continueLoading(page, 'workspaces');
    await rowCount(page.locator('.workspace-management-card'), 100);
    const workspaceSearch = page.getByRole('textbox', { name: 'Search workspace names and descriptions' });
    await workspaceSearch.fill('Needle');
    await page.getByRole('heading', { name: 'Needle outside first page' }).waitFor();
    await rowCount(page.locator('.workspace-management-card'), 1);

    assert.equal(await page.locator('.workspace-management-card').count(), 1);
    assert.ok(requests.some((path) => path.includes('query=Needle')));

    await page.getByRole('tab', { name: 'Active (103)', exact: true }).waitFor();
    await page.getByRole('button', { name: 'More actions for Needle outside first page' }).click();

    assert.equal(
      await page.getByRole('menuitem', { name: 'Archive', exact: true }).isEnabled(),
      true,
      'Last-workspace guard uses whole authorized count',
    );

    await page.keyboard.press('Escape');

    const beforeSwitcher = requests.length;

    await page.getByRole('button', { name: 'Open workspace switcher', exact: true }).click();
    await rowCount(page.locator('.workspace-menu-row'), 50);

    assert.equal(requests.length, beforeSwitcher + 1, 'Switcher loads one page only when opened');

    await continueLoading(page, 'workspaces');
    await rowCount(page.locator('.workspace-menu-row'), 100);
    await page.getByPlaceholder('Search workspaces', { exact: true }).fill('Needle');
    await rowCount(page.locator('.workspace-menu-row'), 1);
    await page
      .locator('.workspace-menu-row')
      .filter({ hasText: 'Needle outside first page' })
      .click();

    assert.equal(await page.getByLabel('Selected workspace').textContent(), '101');

    await page.getByRole('button', { name: 'Open workspace switcher', exact: true }).click();
    await rowCount(page.locator('.workspace-menu-row'), 1);
    await page.getByPlaceholder('Search workspaces', { exact: true }).fill('Denied');
    await page.getByRole('alert').filter({ hasText: 'Workspace access removed' }).waitFor();

    assert.equal(await page.locator('.workspace-menu-row').count(), 0);

    await page.keyboard.press('Escape');
    await workspaceSearch.fill('Denied');
    await page.getByRole('alert').filter({ hasText: 'Workspace access removed' }).waitFor();

    assert.equal(
      await page.locator('.workspaces-empty').count(),
      0,
      'Denied discovery is not an empty collection',
    );

    await workspaceSearch.fill('Empty');
    await page.getByRole('heading', { name: 'No matching workspaces', exact: true }).waitFor();

    assert.equal(
      await page.locator('.workspace-management-card').count(),
      0,
      'Successful empty discovery retains its normal presentation',
    );

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    assert.deepEqual(errors, []);

    async function continueLoading(page: Page, label: string) {
      const control = page.getByRole('button', { name: 'Continue loading ' + label, exact: true });

      await control.focus();
      await page.keyboard.press('Enter');
    }

    async function rowCount(locator: Locator, count: number) {
      const deadline = Date.now() + 8000;

      while ((await locator.count()) !== count && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 25));

      assert.equal(await locator.count(), count);
    }
  });
}
