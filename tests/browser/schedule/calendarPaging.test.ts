import assert from 'node:assert/strict';
import type { ViteDevServer } from 'vite';
import { expect, test, type Locator, type Page, type Route } from '../../support/playwright';

test.use({ timezoneId: 'America/New_York' });

async function openCalendar(page: Page, vite: ViteDevServer, origin: string, width: number, now: string) {
  const html = await vite.transformIndexHtml(
    '/calendar-fixture',
    '<!doctype html><html lang="en" data-theme="dark"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/calendarPaging.tsx"></script></body></html>',
  );
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date(now));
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
        collections: ['calendar-days', 'calendar-day-effective-due', 'calendar-day-anchors', 'calendar-day-before-anchors'],
      },
    });
    if (url.pathname.endsWith('/days')) return route.fulfill({ json: { days: [], collectionVersion: 'v1' } });
    return route.fulfill({ json: { items: [], totalCount: 0, nextCursor: null, collectionVersion: 'v1' } });
  });
  await page.goto(origin);
}

test.describe('Calendar in Pacific/Apia', () => {
  test.use({ timezoneId: 'Pacific/Apia' });
  test('Calendar keyboard navigation skips the missing date without duplicating the next day', async ({ page, origin, vite }) => {
    await openCalendar(page, vite, origin, 390, '2011-12-30T20:00:00Z');
    const grid = page.getByRole('group', { name: 'Calendar dates' });
    const before = grid.getByRole('button', { name: /Thursday, December 29, 2011/ });
    const skipped = grid.getByRole('button', { name: /Friday, December 30, 2011/ });
    const today = grid.getByRole('button', { name: /Saturday, December 31, 2011/ });

    await expect(page.getByText('No tasks due today.')).toBeVisible();
    await expect(grid.getByRole('button')).toHaveCount(42);
    await expect(skipped).toBeDisabled();
    await expect(skipped.locator('span')).toHaveCSS('text-decoration-line', 'line-through');
    await expect(today).toHaveCount(1);
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
    await today.press('ArrowLeft');
    await expect(before).toBeFocused();
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Add task on Dec 29' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(today).toBeFocused();
    await expect(before).toHaveAttribute('aria-pressed', 'true');
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
  });
});

for (const width of [320, 390, 1280]) {
  test(`Calendar keyboard browsing keeps selection until activation (${width})`, async ({ page, origin, vite }) => {
    await openCalendar(page, vite, origin, width, '2026-03-08T16:00:00Z');

    const grid = page.getByRole('group', { name: 'Calendar dates' });
    const today = grid.getByRole('button', { name: /Sunday, March 8, 2026/ });
    const tomorrow = grid.getByRole('button', { name: /Monday, March 9, 2026/ });
    const next = page.getByRole('button', { name: 'Next month' });

    await expect(page.getByText('No tasks due today.')).toBeVisible();
    const heading = page.locator('.calendar-month-toolbar h2');
    await expect(heading).toHaveText('March 2026');
    expect(await heading.evaluate(node => node.clientHeight <= parseFloat(getComputedStyle(node).lineHeight) + 1)).toBe(true);
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
    await next.focus();
    await page.keyboard.press('Tab');
    await expect(today).toBeFocused();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(today).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(tomorrow).toBeFocused();
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Add task for today' })).toBeVisible();

    await page.keyboard.press('Enter');
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Add task on Mar 9' })).toBeVisible();
    await page.keyboard.press('Home');
    await expect(today).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('heading', { name: 'February 2026' })).toBeVisible();
    await expect(grid.getByRole('button', { name: /Saturday, February 28, 2026/ })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Add task on Mar 9' })).toBeVisible();

    await next.click();
    await expect(next).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(tomorrow).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    await expect(grid.getByRole('button', { name: /Saturday, March 21, 2026/ })).toHaveAttribute('aria-pressed', 'true');

    await next.click();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(today).toBeFocused();
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Unsaved task draft')).toHaveValue('Keep this draft');
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
    await expect(page.locator('.calendar-month-toolbar')).toBeInViewport({ ratio: 1 });

    await tomorrow.click();
    await expect(tomorrow).toHaveAttribute('tabindex', '0');
    await page.getByLabel('Unsaved task draft').press('ArrowLeft');
    await expect(page.getByLabel('Unsaved task draft')).toBeFocused();
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
  });

  test(`calendar paging @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/calendar-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/calendarPaging.tsx"></script></body></html>',
    );

    const task = (id: number, owner = 1) => ({
      id,
      boardId: 22,
      workspaceId: owner,
      workspaceName: `Workspace ${owner}`,
      boardName: 'Board',
      title: `Calendar task ${id}`,
      description: '',
      category: 'Open',
      colorKey: 'None',
      tags: '',
      dueAt: '2026-09-27T17:00:00-04:00',
    });

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    let mode = 'ready';
    let conflicts = 0;
    let held!: (value?: void) => void;
    let release!: (value?: void) => void;
    let anchorEnabled = false;
    let recoveryGate: { arrived: () => void; released: Promise<unknown> } | undefined;
    let refreshSummaryGate: { arrived: () => void; released: Promise<unknown> } | undefined;
    let allAnchored = false;
    const anchorReads: { anchor: number; cursor: string | null }[] = [];
    const reads: string[] = [];
    const errors: string[] = [];

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      reads.push(url.pathname + url.search);

      if (url.pathname.endsWith('/capabilities')) {
        if (mode === 'legacy') return route.fulfill({ status: 404, json: {} });

        if (mode === 'unavailable')
          return route.fulfill({ status: 503, json: { detail: 'Dependency unavailable' } });

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections:
              mode === 'unsupported'
                ? ['calendar-days']
                : [
                    'calendar-days',
                    'calendar-day-effective-due',
                    'calendar-day-anchors',
                    'calendar-day-before-anchors',
                  ],
          },
        });
      }

      if (url.pathname === '/api/v1/agenda/calendar') {
        assert.fail('Retired aggregate calendar must never be requested');
      }

      assert.equal(url.searchParams.get('timeZoneId'), 'America/New_York');
      assert.equal(url.searchParams.get('sort'), 'effective-due');
      assert.match(url.searchParams.get('fromDate')!, /^\d{4}-\d\d-\d\d$/);

      const owner = Number(url.searchParams.get('workspaceId'));

      if (mode === 'deny-continuation' && url.searchParams.has('cursor'))
        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });

      if (mode === 'held' && owner === 1) {
        held?.();
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (mode === 'stale') {
        conflicts++;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (url.pathname.endsWith('/days') && refreshSummaryGate) {
        const gate = refreshSummaryGate;

        refreshSummaryGate = undefined;
        gate.arrived!();
        await boundedWait(gate.released, 'held calendar summary refresh');
      }

      if (url.pathname.endsWith('/days'))
        return route.fulfill({
          json: {
            days:
              '2026-09-27' >= url.searchParams.get('fromDate')! &&
              '2026-09-27' < url.searchParams.get('toDate')!
                ? [
                    {
                      date: '2026-09-27',
                      totalCount: owner === 2 ? 1 : allAnchored ? 49 : anchorEnabled ? 1000 : 52,
                    },
                  ]
                : [],
            collectionVersion: 'v1',
          },
        });

      assert.equal(url.searchParams.get('pageSize'), '50');
      assert.equal(url.searchParams.get('collectionVersion'), 'v1');

      const date = url.pathname.split('/days/')[1].split('/')[0];
      const more = url.searchParams.has('cursor');

      if (allAnchored)
        return route.fulfill({
          json: {
            items: Array.from({ length: 49 }, (_, index) => task(index + 1, owner)),
            collectionVersion: 'v1',
            totalCount: 49,
            nextCursor: null,
            isAnchoredWindow: true,
          },
        });

      if (anchorEnabled) {
        if (mode === 'anchor-stale') {
          mode = 'ready';

          return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
        }

        const anchor = Number(url.searchParams.get('anchorTaskId')) || null;
        const before = Number(url.searchParams.get('beforeTaskId')) || null;

        if (before) {
          assert.equal(anchor, null);

          const start = Math.max(1, before - 50);

          return route.fulfill({
            json: {
              items: Array.from({ length: before - start }, (_, index) =>
                task(start + index, owner),
              ),
              collectionVersion: 'v1',
              totalCount: 1000,
              nextCursor: start > 1 ? `older-${start}` : null,
              isAnchoredWindow: true,
            },
          });
        }

        if (anchor) anchorReads.push({ anchor, cursor: url.searchParams.get('cursor') });

        const start = more
          ? Number(url.searchParams.get('cursor')!.replace('after-', '')) + 1
          : (anchor ?? 1);
        const end = Math.min(start + 49, 1000);

        const ids = Array.from(
          { length: Math.max(0, end - start + 1) },
          (_, index) => start + index,
        );

        return route.fulfill({
          json: {
            items: ids.map((id) => task(id, owner)),
            collectionVersion: 'v1',
            totalCount: 1000,
            nextCursor: end < 1000 ? `after-${end}` : null,
            isAnchoredWindow: anchor !== null,
          },
        });
      }

      if (mode === 'expired' && more)
        return route.fulfill({ status: 400, json: { code: 'paging_cursor_invalid' } });

      if (mode === 'stale-more' && more) {
        conflicts++;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (mode === 'stale-more' && !more && recoveryGate) {
        const gate = recoveryGate;

        recoveryGate = undefined;
        gate.arrived!();
        await boundedWait(gate.released, 'held stale-more recovery response');
      }

      const ids =
        date !== '2026-09-27'
          ? []
          : owner === 2
            ? [200]
            : more
              ? [51, 52]
              : Array.from({ length: 50 }, (_, i) => i + 1);

      return route.fulfill({
        json: {
          items: ids.map((id) => task(id, owner)),
          collectionVersion: 'v1',
          nextCursor: ids.length === 50 ? 'more' : null,
          totalCount: date !== '2026-09-27' ? 0 : owner === 2 ? 1 : 52,
        },
      });
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: new Date('2026-09-27T16:00:00Z') });
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);

    assert.equal(reads.filter((value) => value.includes('/tasks?')).length, 1);

    const today = page.getByRole('button', { name: 'Sunday, September 27, 2026: 52 tasks', exact: true });
    const tomorrow = page.getByRole('button', { name: 'Monday, September 28, 2026: 0 tasks', exact: true });

    await expect(today).toContainText('52');
    await expect(today).toHaveAttribute('aria-current', 'date');
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'false');

    if (width === 390) {
      const day = await today.boundingBox();
      const count = await today.locator('.MuiChip-label').boundingBox();
      expect(day!.height).toBeGreaterThanOrEqual(44);
      expect(count!.x).toBeGreaterThanOrEqual(day!.x);
      expect(count!.x + count!.width).toBeLessThanOrEqual(day!.x + day!.width);
      await expect(page.locator('.calendar-selected-heading')).toBeInViewport();
    }

    await page
      .getByRole('button', { name: /Calendar task 1\b/ })
      .first()
      .click();
    await continueLoading(page, 'selected-day tasks');
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 52);

    assert.equal(await page.locator('.calendar-selected-panel .task-row').count(), 52);

    await tomorrow.click();
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 0);
    await rowCount(page.locator('.calendar-today-panel .task-row'), 50);

    await expect(today).toHaveAttribute('aria-current', 'date');
    await expect(today).toHaveAttribute('aria-pressed', 'false');
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
    await expect(tomorrow).not.toHaveAttribute('aria-current', 'date');

    assert.equal(await page.getByLabel('Unsaved task draft').inputValue(), 'Keep this draft');
    assert.equal(await page.getByLabel('Selected task').textContent(), '1');

    await continueLoading(page, 'today tasks');
    await rowCount(page.locator('.calendar-today-panel .task-row'), 52);
    mode = 'stale';
    await page.reload();
    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).waitFor();

    assert.equal(conflicts, 2, 'Only one automatic stale restart');

    mode = 'ready';
    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).click();
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);
    mode = 'stale-more';

    let releaseRecovery!: (value?: void) => void;
    let recoveryArrived!: (value?: void) => void;
    const recoveryStarted = new Promise((resolve) => {
      recoveryArrived = resolve;
    });
    const recoveryReleased = new Promise((resolve) => {
      releaseRecovery = resolve;
    });

    recoveryGate = { arrived: recoveryArrived, released: recoveryReleased };

    const beforeStaleRefresh = reads.filter((value) => value.includes('/days?')).length;

    await continueLoading(page, 'selected-day tasks');
    await boundedWait(recoveryStarted, 'stale-more recovery dispatch');

    try {
      // Retained rows/global loading are not completion barriers for a silent rebase.
      await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);

      assert.equal(await page.getByText('Loading calendar...', { exact: true }).count(), 0);

      assert.equal(
        reads.filter((value) => value.includes('/days?')).length,
        beforeStaleRefresh + 1,
      );

      assert.equal(
        await page
          .locator('[data-scroll-continuation="selected-day tasks"]')
          .getAttribute('aria-busy'),
        'true',
      );
    } finally {
      releaseRecovery();
    }

    await waitIdle(page);

    assert.deepEqual(
      await page
        .locator('.calendar-selected-panel .task-row')
        .evaluateAll((rows) => rows.map((row) => Number(row.dataset.taskId))),
      Array.from({ length: 50 }, (_, index) => index + 1),
    );

    await continuationFrame(page, 'selected-day tasks');
    mode = 'stale';
    await continueLoading(page, 'selected-day tasks');
    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).waitFor();

    assert.equal(reads.filter((value) => value.includes('/days?')).length, beforeStaleRefresh + 2);
    assert.deepEqual(errors, []);

    let releaseExpiredRefresh!: (value?: void) => void;
    let expiredRefreshArrived!: (value?: void) => void;
    const expiredRefreshStarted = new Promise((resolve) => {
      expiredRefreshArrived = resolve;
    });
    const expiredRefreshReleased = new Promise((resolve) => {
      releaseExpiredRefresh = resolve;
    });

    refreshSummaryGate = { arrived: expiredRefreshArrived, released: expiredRefreshReleased };
    mode = 'expired';
    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).click();
    await boundedWait(expiredRefreshStarted, 'refresh before expired cursor dispatch');

    try {
      // A refresh retains the previous 50 rows while its revision/day reads run.
      await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);

      assert.equal(
        await page
          .locator('[data-scroll-continuation="selected-day tasks"]')
          .getAttribute('aria-busy'),
        'true',
      );
    } finally {
      releaseExpiredRefresh();
    }

    await waitIdle(page);
    await continuationFrame(page, 'selected-day tasks');

    // Count only the next gesture's reads, after the preceding refresh completes.
    const beforeExpired = reads.length;

    await continueLoading(page, 'selected-day tasks');
    await waitIdle(page);

    assert.equal(
      reads.length,
      beforeExpired + 3,
      'Expired cursor gets one bounded revision+day recovery, not a forced reset',
    );

    mode = 'ready';
    let releaseBeforeDenied!: () => void;
    let beforeDeniedArrived!: () => void;
    const beforeDeniedStarted = new Promise<void>((resolve) => {
      beforeDeniedArrived = resolve;
    });
    const beforeDeniedReleased = new Promise<void>((resolve) => {
      releaseBeforeDenied = resolve;
    });
    refreshSummaryGate = { arrived: beforeDeniedArrived, released: beforeDeniedReleased };
    const refreshedDay = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.includes('/days/') && url.pathname.endsWith('/tasks') &&
        !url.searchParams.has('cursor') && response.status() === 200;
    });
    await page.getByRole('button', { name: 'Refresh calendar data', exact: true }).click();
    await boundedWait(beforeDeniedStarted, 'refresh before access denial');
    try {
      // Existing rows remain visible during refresh; their count is not completion.
      await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);
      assert.equal(
        await page.locator('[data-scroll-continuation="selected-day tasks"]').getAttribute('aria-busy'),
        'true',
      );
    } finally {
      releaseBeforeDenied();
    }
    await refreshedDay;
    await waitIdle(page);
    await continuationFrame(page, 'selected-day tasks');
    const beforeDenied = reads.length;
    mode = 'deny-continuation';
    await continueLoading(page, 'selected-day tasks');
    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).waitFor();
    assert.equal(reads.length, beforeDenied + 1);
    assert.match(reads.at(-1)!, /cursor=more/);
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 0);

    assert.equal(await page.locator('.task-row').count(), 0);

    mode = 'held';

    const started = new Promise((resolve) => {
      held = resolve;
    });

    await page.getByRole('button', { name: 'Refresh calendar', exact: true }).click();
    await started;
    mode = 'ready';
    await page.evaluate(() => window.selectCalendarWorkspace(2));
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 1);
    release();

    assert.equal(await page.locator('.task-row').count(), 1);

    for (const failure of ['unavailable', 'unsupported', 'legacy']) {
      mode = failure;
      await page.reload();
      await page.getByRole('button', { name: 'Refresh calendar', exact: true }).waitFor();

      assert.equal(await page.getByText('Partial loaded fallback must not appear').count(), 0);
      assert.equal(reads.filter((value) => value.startsWith('/api/v1/agenda/calendar?')).length, 0);
    }

    mode = 'ready';
    await page.reload();
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);
    await page.getByRole('button', { name: 'Next month', exact: true }).click();
    await page.getByRole('button', { name: 'Next month', exact: true }).click();
    await page.getByRole('heading', { name: 'November 2026', exact: true }).waitFor();
    await page.getByRole('button', { name: /Sunday, November 1, 2026/ }).click();
    await rowCount(page.locator('.calendar-today-panel .task-row'), 50);
    await page
      .locator('.calendar-today-panel')
      .getByRole('button', { name: /Calendar task 1\b/ })
      .first()
      .waitFor();

    assert.equal(
      await page.locator('.calendar-selected-panel .task-row').count(),
      0,
      'Empty selected November day is separate from complete Today panel',
    );

    anchorEnabled = true;
    mode = 'ready';
    await page.reload();
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 50);
    await page
      .getByRole('button', { name: /Calendar task 1\b/ })
      .first()
      .click();
    await page.getByLabel('Unsaved task draft').fill('Retained calendar draft');

    for (let index = 0; index < 10; index++) await advanceWindow(page, false);

    const beforeRows = await page
      .locator('.calendar-selected-panel .task-row')
      .evaluateAll((rows) => rows.map((row) => Number(row.dataset.taskId)));

    assert.ok(
      beforeRows[0] > 1 && beforeRows.length <= 300,
      'Earlier rows evict inside a bounded reversible window',
    );

    assert.equal(await page.getByRole('button', { name: /^Back to beginning/ }).count(), 0);

    const staleControl = page.getByRole('button', {
      name: 'Continue loading selected-day tasks',
      exact: true,
    });

    await staleControl.scrollIntoViewIfNeeded();
    await staleControl.focus();

    const visible = await page
      .locator('.calendar-selected-panel .calendar-task-scroll')
      .evaluate((panel) => {
        const viewport = panel.getBoundingClientRect();
        const row = [...panel.querySelectorAll<HTMLElement>('[data-task-id]')].find(
          (item) => item.getBoundingClientRect().bottom > Math.max(0, viewport.top),
        );

        return { id: Number(row!.dataset.taskId), offset: row!.getBoundingClientRect().top };
      });

    mode = 'anchor-stale';
    await page.keyboard.press('Enter');
    await waitIdle(page);

    assert.deepEqual(
      await page
        .locator('.calendar-selected-panel .task-row')
        .evaluateAll((rows) => rows.map((row) => Number(row.dataset.taskId))),
      beforeRows,
    );

    assert.ok(
      anchorReads.some((read) => read.anchor === beforeRows[0] && !read.cursor),
      'Revision recovery uses the actual retained head',
    );

    const restoredBounds = await page
      .locator(`.calendar-selected-panel [data-task-id="${visible.id}"]`)
      .boundingBox();

    assert.ok(
      restoredBounds && Math.abs(restoredBounds.y - visible.offset) < 3,
      'Anchored rebase keeps actual visible task and pixel offset',
    );

    assert.equal(await page.getByRole('button', { name: /^Back to beginning/ }).count(), 0);

    let gestures = 0;

    while (
      Number(
        await page
          .locator('.calendar-selected-panel .task-row')
          .last()
          .getAttribute('data-task-id'),
      ) < 1000
    ) {
      assert.ok(++gestures < 40);

      await advanceWindow(page, false);
    }

    assert.equal(await page.locator('.calendar-selected-panel .task-row').count(), 300);

    assert.equal(
      await page
        .getByRole('button', { name: 'Sunday, September 27, 2026: 1000 tasks', exact: true })
        .count(),
      1,
    );

    gestures = 0;

    while (
      Number(
        await page
          .locator('.calendar-selected-panel .task-row')
          .first()
          .getAttribute('data-task-id'),
      ) > 1
    ) {
      assert.ok(++gestures < 40);

      await advanceWindow(page, true);
    }

    assert.equal(await page.locator('.calendar-selected-panel .task-row').count(), 300);

    assert.equal(
      await page.getByLabel('Unsaved task draft').inputValue(),
      'Retained calendar draft',
    );

    assert.equal(await page.getByLabel('Selected task').textContent(), '1');
    assert.equal(await page.getByRole('button', { name: /^Back to beginning/ }).count(), 0);

    assert.ok(
      reads.some((read) => read.includes('beforeTaskId=')),
      'Actual calendar UI adopts the nearest-before contract',
    );

    assert.equal(
      await page.getByText(/Loading (selected-day|today) tasks/).count(),
      0,
      'Continuation never inserts spinner rows',
    );

    for (const reverse of [false, true]) {
      const seen = new Set();
      let wheels = 0;
      const panel = page.locator('.calendar-selected-panel .calendar-task-scroll');

      await panel.scrollIntoViewIfNeeded();

      while (true) {
        const ids = await panel
          .locator('.task-row')
          .evaluateAll((rows) => rows.map((row) => Number(row.dataset.taskId)));

        ids.forEach((id) => seen.add(id));

        assert.ok(ids.length <= 300);

        if (reverse ? ids[0] === 1 : ids.at(-1) === 1000) break;

        assert.ok(
          ++wheels < 500,
          'Natural wheel navigation reaches both ends without a reset control',
        );

        const bounds = await panel.boundingBox();

        assert.ok(bounds);

        await page.mouse.move(
          bounds.x + bounds.width / 2,
          bounds.y + Math.min(bounds.height / 2, 100),
        );
        await page.mouse.wheel(0, reverse ? -2400 : 2400);
        await page.waitForTimeout(30);
        await waitIdle(page);
      }

      assert.equal(
        seen.size,
        1000,
        'Every calendar row remains reachable through natural wheel navigation',
      );
    }

    anchorEnabled = false;
    allAnchored = true;
    mode = 'ready';
    await page.reload();
    await rowCount(page.locator('.calendar-selected-panel .task-row'), 49);

    assert.equal(
      await page.getByRole('button', { name: /^Back to beginning/ }).count(),
      0,
      'A terminal anchored calendar with every row does not claim earlier tasks are hidden',
    );

    assert.deepEqual(errors, []);

    async function continueLoading(page: Page, label: string) {
      await waitIdle(page);
      await continuationFrame(page, label);

      const control = page.getByRole('button', { name: 'Continue loading ' + label, exact: true });

      // A retained focused control does not re-scroll after appended rows move it.
      // Reach the actual continuation before requesting the next page/bookmark.
      await control.scrollIntoViewIfNeeded();
      await control.focus();
      await page.keyboard.press('Enter');
    }

    async function continuationFrame(page: Page, label: string) {
      await page.waitForFunction(async (label) => {
        const read = () => {
          const owner = [
            ...document.querySelectorAll<HTMLElement>('[data-scroll-continuation]'),
          ].find((node) => node.dataset.scrollContinuation === label);
          const button = owner?.querySelector<HTMLButtonElement>('button');

          if (
            !owner ||
            owner.getAttribute('aria-busy') !== 'false' ||
            !button?.isConnected ||
            button.getAttribute('aria-disabled') === 'true'
          )
            return null;

          const bounds = button.getBoundingClientRect();

          return { owner, button, bounds: [bounds.x, bounds.y, bounds.width, bounds.height] };
        };

        const before = read();

        if (!before) return false;

        await new Promise((resolve) => requestAnimationFrame(resolve));

        const after = read();

        return (
          after &&
          before.owner === after.owner &&
          before.button === after.button &&
          before.bounds.every((value, index) => Math.abs(value - after.bounds[index]) < 0.5)
        );
      }, label);
    }

    async function boundedWait(promise: Promise<unknown>, label: string) {
      let timer!: NodeJS.Timeout;

      try {
        return await Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timed out awaiting ${label}`)), 5000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }

    async function waitIdle(page: Page) {
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLElement>('.calendar-page [aria-busy="true"]') &&
          !document.body.textContent.includes('Loading calendar...'),
      );
    }

    async function advanceWindow(page: Page, reverse: boolean) {
      const rows = page.locator('.calendar-selected-panel .task-row');
      const previous = await (reverse ? rows.first() : rows.last()).getAttribute('data-task-id');

      await continueLoading(page, reverse ? 'previous selected-day tasks' : 'selected-day tasks');
      await page.waitForFunction(
        ({ previous, reverse }) => {
          const rows = [
            ...document.querySelectorAll<HTMLElement>('.calendar-selected-panel .task-row'),
          ];

          return (reverse ? rows[0] : rows.at(-1))?.dataset.taskId !== previous;
        },
        { previous, reverse },
      );
      await waitIdle(page);

      assert.ok((await rows.count()) <= 300);
    }

    async function rowCount(locator: Locator, count: number) {
      const deadline = Date.now() + 8000;

      while ((await locator.count()) !== count && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 25));

      assert.equal(await locator.count(), count);
    }
  });
}
