import assert from 'node:assert/strict';
import { test, type Page, type Route } from '../../support/playwright';

test('board throttle recovery @scale', async ({ browser, vite, origin }) => {
  test.setTimeout(900_000);

  const html = await vite.transformIndexHtml(
    '/fixture',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
  );

  const names = ['Open', 'Done', 'Review', 'Closed', 'Backlog'];

  const card = (id: number, category: string) => ({
    id,
    boardId: 22,
    title: `Card ${id}`,
    category,
    positionKey: id,
    colorKey: 'None',
    descriptionPreview: '',
    tags: '',
    isArchived: false,
    stepCount: 0,
    completedStepCount: 0,
    attachmentCount: 0,
    stepPreview: [],
  });

  await test.step('sustained forward traversal', sustained);
  await test.step('small columns retain bounded read budgets', smallColumns);
  await test.step('large retained windows recover coherently', largeRetainedWindows);
  await test.step('deep source moves to a partial head gap', deepSourceToPartialHeadGap);
  await test.step('stale scroll history at normal scale', () => staleScrollHistory());
  await test.step('stale scroll history after long traversal', () => staleScrollHistory(400));
  await test.step('fast wheel input at a page boundary', fastWheelBoundary);

  for (const status of [429, 401, 403])
    await test.step(`recovery after HTTP ${status}`, () => recovery(status));

  await test.step('recovery after authentication replacement', () => recovery(401, true));
  await test.step('cold capability discovery', coldCapability);

  for (const status of [200, 429])
    await test.step(`owner reentry after HTTP ${status}`, () => ownerReentry(status));

  await test.step('cold workspace discovery', coldWorkspace);
  await test.step('uncertain response never replays a move', uncertainResponse);

  async function fixture(handler: (route: Route, url: URL) => Promise<unknown>) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1000 } });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const errors: string[] = [];

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      return handler(route, url);
    });

    const page = await context.newPage();

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/fixture?five-columns&local-move-errors', {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    return { context, page, errors };
  }

  function capability(route: Route) {
    return route.fulfill({
      json: {
        version: 1,
        defaultPageSize: 50,
        maxPageSize: 100,
        collections: [
          'tasks',
          'task-effective-columns',
          'task-effective-column-move',
          'task-before-anchors',
        ],
      },
    });
  }

  function response(route: Route, items: unknown[], version: number) {
    return route.fulfill({
      json: {
        items,
        nextCursor: null,
        collectionVersion: String(version),
        totalCount: items.length,
      },
    });
  }

  async function settle(page: Page) {
    await page.waitForFunction(
      () =>
        document
          .querySelector<HTMLElement>('[data-testid="kanban-board"]')
          ?.getAttribute('aria-busy') === 'false',
    );
    await page.waitForTimeout(40);
  }

  async function drag(page: Page, destination: number) {
    const source = await page.getByTestId('kanban-card-1').boundingBox();
    const target = await page.getByTestId(`kanban-card-${10 + destination}`).boundingBox();

    await page.mouse.move(source!.x + source!.width / 2, source!.y + 38);
    await page.mouse.down();
    await page.mouse.move(source!.x + source!.width / 2 + 5, source!.y + 43, { steps: 4 });
    await page.waitForTimeout(30);
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height * 0.8, {
      steps: 15,
    });
    await page.waitForTimeout(40);
    await page.mouse.up();
  }

  async function sustained() {
    let location = 0;
    let version = 1;
    let reads = 0;
    let capabilities = 0;
    let writes = 0;
    let conflict = false;

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) {
        capabilities++;

        return capability(route);
      }

      if (route.request().method() === 'POST') {
        writes++;

        const request = route.request().postDataJSON();

        assert.equal(
          request.collectionVersion,
          String(version),
          'Untouched stale destination is refreshed before write',
        );

        if (conflict) {
          version++;

          return route.fulfill({
            status: 409,
            json: { code: 'paging_collection_changed', message: 'External change. Refresh.' },
          });
        }

        location = request.effectiveColumnId - 1;
        version++;

        return route.fulfill({ json: { task: card(1, names[location]), affectedTasks: [] } });
      }

      reads++;

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;

      await new Promise((resolve) => setTimeout(resolve, 20));

      const items = [card(10 + id, names[id])];

      if (id === location) items.push(card(1, names[id]));

      return response(route, items, version);
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);
      await page.evaluate(() => {
        window.flicker = [];
        new MutationObserver(() => {
          if (document.body.textContent.includes('Loading cards')) window.flicker.push('loading');

          const columns = [...document.querySelectorAll<HTMLElement>('[data-kanban-column-name]')];

          if (
            columns.length === 5 &&
            columns.every(
              (column) =>
                column.querySelector<HTMLElement>('.kanban-column-title span')?.textContent ===
                '0 items',
            )
          )
            window.flicker.push('zero counts');

          if (document.querySelectorAll<HTMLElement>('[data-testid="kanban-card-1"]').length > 1)
            window.flicker.push('duplicate');
        }).observe(document.querySelector<HTMLElement>('[data-testid="board-canvas"]')!, {
          subtree: true,
          childList: true,
          characterData: true,
        });
      });

      for (let index = 1; index <= 25; index++) {
        const destination = index % 5;

        await drag(page, destination);
        await page.waitForFunction((count: number) => window.acceptedMoveCount === count, index);
        await settle(page);

        assert.equal(
          await page
            .getByTestId(`kanban-column-${names[destination]}`)
            .getByTestId('kanban-card-1')
            .count(),
          1,
        );
      }

      assert.equal(writes, 25);
      assert.equal(capabilities, 1, 'Capabilities cache is per stable API, not per movement');
      assert.ok(reads < 60, `${reads} task-page reads exceed the ordinary 25-move read budget`);

      console.log(
        `Controlled 25-move fixture: ${reads} task-page HTTP reads, ${capabilities} paging-capability HTTP read, ${writes} POSTs.`,
      );

      assert.deepEqual(
        await page.evaluate(() => window.flicker),
        [],
        'Observe transient mutations, not just settled state',
      );

      conflict = true;
      await drag(page, 1);

      const conflictMessage =
        'The board changed, so this move was not saved. Review the cards and choose the position again.';
      const conflictStatus = page.getByRole('status').filter({ hasText: conflictMessage });

      await conflictStatus.waitFor();

      assert.equal(
        await conflictStatus.textContent(),
        conflictMessage,
        'Scoped revision conflicts show the neutral rejection message',
      );

      assert.equal(writes, 26, 'Concurrent external mutation is not a blind write retry');
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  async function recovery(status: number, provePrematureSettle = false) {
    let location = 0;
    let version = 1;
    let failing = false;
    let writes = 0;
    let holdAuthoritativeRefresh = false;
    const refreshReleases: ((value?: void) => void)[] = [];

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        writes++;
        location = route.request().postDataJSON().effectiveColumnId - 1;
        version++;
        failing = true;

        return route.fulfill({ json: { task: card(1, names[location]), affectedTasks: [] } });
      }

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;

      if (holdAuthoritativeRefresh) await new Promise((resolve) => refreshReleases.push(resolve));

      if (failing && id === 0)
        return route.fulfill({
          status,
          headers: { 'Retry-After': '1' },
          json: { message: 'Read temporarily unavailable.' },
        });

      const items =
        id === location
          ? [card(1, names[id]), ...(id === 0 ? [] : [card(10 + id, names[id])])]
          : id >= 3 || id === 0
            ? []
            : [card(10 + id, names[id])];

      return response(route, items, version);
    });

    try {
      await page.goto(origin + '/fixture?five-columns&local-move-errors&void-receipt', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);

      const geometry = await page
        .getByTestId('kanban-column-Closed')
        .locator('.kanban-column-empty')
        .boundingBox();

      await drag(page, 1);
      await page
        .getByRole(status === 429 ? 'status' : 'alert')
        .filter({ hasText: status === 429 ? 'Requests are paused' : 'Read temporarily' })
        .waitFor();

      if (status === 429) {
        assert.equal(
          await page.getByTestId('kanban-column-Done').getByTestId('kanban-card-1').count(),
          1,
        );

        assert.equal(
          await page.getByTestId('kanban-card-1').count(),
          1,
          'Fresh target plus retained source stays unique',
        );

        const retainedGeometry = await page
          .getByTestId('kanban-column-Closed')
          .locator('.kanban-column-empty')
          .boundingBox();

        assert.deepEqual(
          retainedGeometry,
          geometry,
          'Known empty unrelated column geometry does not jump during recovery',
        );

        assert.equal(
          await page.locator('.kanban-column-recovery').count(),
          0,
          'Owner-wide cooldown does not duplicate recovery in column footers',
        );

        await drag(page, 2);

        assert.equal(writes, 1, 'Unreconciled saved placement cannot be overwritten');

        const wait = page.getByRole('button', { name: 'Waiting before retry' });

        assert.ok(await wait.count());

        await page.getByRole('button', { name: 'Retry board', exact: true }).waitFor();
      }

      failing = false;

      if (status !== 429) location = 2;

      holdAuthoritativeRefresh = provePrematureSettle;
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await settle(page);

      const authoritativeCard = page
        .getByTestId(`kanban-column-${status === 429 ? 'Done' : 'Review'}`)
        .getByTestId('kanban-card-1');

      if (provePrematureSettle) {
        assert.ok(refreshReleases.length, 'The authoritative refresh is actually held');

        assert.equal(
          await page.getByTestId('kanban-card-1').count(),
          1,
          'The prior displayed row survives before completion',
        );

        assert.equal(
          await authoritativeCard.count(),
          0,
          'Legacy busy=false settle returns before authoritative placement is published',
        );

        holdAuthoritativeRefresh = false;
        refreshReleases.splice(0).forEach((resolve) => resolve());
      }

      await authoritativeCard.waitFor({ state: 'visible', timeout: 8000 });

      assert.equal(await page.getByTestId('kanban-card-1').count(), 1);

      assert.equal(
        await page
          .getByTestId(`kanban-column-${status === 429 ? 'Done' : 'Review'}`)
          .getByTestId('kanban-card-1')
          .count(),
        1,
        'Authoritative recovery does not resurrect the denied optimistic destination',
      );

      assert.deepEqual(errors, []);
    } finally {
      holdAuthoritativeRefresh = false;
      refreshReleases.splice(0).forEach((resolve) => resolve());
      await context.close();
    }
  }

  async function smallColumns() {
    let location = 0;
    let version = 1;
    let reads = 0;
    let writes = 0;
    let hold = false;
    let throttle = false;
    const releases: ((value?: void) => void)[] = [];

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        writes++;

        const request = route.request().postDataJSON();

        assert.equal(request.collectionVersion, String(version));

        location = request.effectiveColumnId - 1;
        version++;

        return route.fulfill({
          json: {
            task: card(1, names[location]),
            affectedTasks: [],
            clientMoveId: request.clientMoveId,
          },
        });
      }

      reads++;

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;

      if (throttle)
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          json: { message: 'Shared account budget is cooling down.' },
        });

      if (hold) await new Promise((resolve) => releases.push(resolve));

      return response(route, id === location ? [card(1, names[id])] : [], version);
    });

    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);
      await page.evaluate(() => {
        window.smallGeometryFailures = [];
        window.smallLoadingColumns = [];

        const sample = () => {
          for (const scroll of document.querySelectorAll<HTMLElement>('.kanban-column-scroll'))
            if (scroll.scrollHeight > scroll.clientHeight + 1)
              window.smallGeometryFailures.push({
                client: scroll.clientHeight,
                content: scroll.scrollHeight,
              });

          for (const column of document.querySelectorAll<HTMLElement>('[data-kanban-column-name]')) {
            if (column.querySelector('.kanban-column-empty[role="status"]'))
              window.smallLoadingColumns.push(column.dataset.kanbanColumnName!);
          }
        };

        new MutationObserver(sample).observe(
          document.querySelector<HTMLElement>('[data-testid="board-canvas"]')!,
          { subtree: true, childList: true, characterData: true, attributes: true },
        );
        new ResizeObserver(sample).observe(
          document.querySelector<HTMLElement>('[data-testid="board-canvas"]')!,
        );
        sample();
      });

      for (let index = 1; index <= 25; index++) {
        const target = await page
          .getByTestId(`kanban-column-${names[index % 2]}`)
          .locator('.kanban-column-empty')
          .boundingBox();

        const source = await page.getByTestId('kanban-card-1').boundingBox();

        await page.mouse.move(source!.x + source!.width / 2, source!.y + 30);
        await page.mouse.down();
        await page.mouse.move(source!.x + source!.width / 2 + 6, source!.y + 36, { steps: 4 });
        await page.waitForTimeout(20);
        await page.mouse.move(target!.x + target!.width / 2, target!.y + 50, { steps: 12 });
        await page.waitForTimeout(30);
        await page.mouse.up();
        await page.waitForFunction((count: number) => window.acceptedMoveCount === count, index);
        await settle(page);

        assert.equal(
          await page
            .getByTestId(`kanban-column-${names[index % 2]}`)
            .getByTestId('kanban-card-1')
            .count(),
          1,
        );
      }

      assert.ok(reads < 60, `Single-card alternating moves emitted ${reads} reads`);
      assert.equal(writes, 25);
      assert.deepEqual(
        await page.evaluate(() => window.smallLoadingColumns),
        [],
        'Acknowledged moves never replace known columns with loading placeholders',
      );

      const beforeHold = await page
        .getByTestId('kanban-column-Closed')
        .locator('.kanban-column-empty')
        .boundingBox();

      hold = true;
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();

      while (releases.length < 4) await page.waitForTimeout(10);

      assert.equal(await page.getByTestId('kanban-card-1').count(), 1);

      const refreshingColumns = names.filter((_, index) => index !== location).sort();

      assert.deepEqual(
        await page.locator('.kanban-column-empty[role="status"]').evaluateAll((elements) =>
          elements
            .map(
              (element) =>
                element.closest<HTMLElement>('[data-kanban-column-name]')!.dataset
                  .kanbanColumnName!,
            )
            .sort(),
        ),
        refreshingColumns,
        'Only empty columns show centered loading while explicit refresh reads are pending',
      );

      assert.deepEqual(
        await page
          .getByTestId('kanban-column-Closed')
          .locator('.kanban-column-empty')
          .boundingBox(),
        beforeHold,
        'Held background reads keep known empty geometry',
      );

      hold = false;
      releases.forEach((resolve) => resolve());
      await page.waitForTimeout(80);

      const geometryAfterRefresh = await page
        .getByTestId('kanban-column-Closed')
        .locator('.kanban-column-empty')
        .boundingBox();

      // A separate client can consume the shared account budget before the next explicit drag preflight.
      throttle = true;

      const target = await page
        .getByTestId('kanban-column-Open')
        .locator('.kanban-column-empty')
        .boundingBox();

      const source = await page.getByTestId('kanban-card-1').boundingBox();

      // Force a stale window with one acknowledged same-owner move, then exercise a cooldown on its next destination.
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Requests are paused briefly' }).waitFor();

      assert.equal(await page.getByTestId('kanban-card-1').count(), 1);

      assert.deepEqual(
        await page
          .getByTestId('kanban-column-Closed')
          .locator('.kanban-column-empty')
          .boundingBox(),
        geometryAfterRefresh,
      );

      assert.equal(
        await page.getByRole('button', { name: 'Waiting before retry', exact: true }).count(),
        1,
        'One owner-wide cooldown recovery, not one per column',
      );

      assert.equal(await page.locator('.kanban-column-recovery').count(), 0);

      const beforeCooldown = reads;

      await page.mouse.move(source!.x + source!.width / 2, source!.y + 30);
      await page.mouse.down();
      await page.mouse.move(target!.x + target!.width / 2, target!.y + 50, { steps: 12 });
      await page.mouse.up();

      assert.equal(writes, 25);
      assert.equal(reads, beforeCooldown, 'Cooldown blocks new write/read attempts without a loop');

      assert.deepEqual(
        await page.evaluate(() => window.smallGeometryFailures),
        [],
        'One short card never gains a transient scrollbar',
      );
      assert.deepEqual(
        await page.evaluate(() => [...new Set(window.smallLoadingColumns)].sort()),
        refreshingColumns,
        'Explicit refresh never replaces the retained populated column with loading',
      );

      assert.deepEqual(errors, []);

      console.log(
        `Controlled single-card alternating25-move fixture: ${beforeCooldown} total task reads including explicit recovery, ${writes} POSTs; no transient overflow.`,
      );
    } finally {
      hold = false;
      releases.forEach((resolve) => resolve());
      await context.close();
    }
  }

  async function largeRetainedWindows() {
    let version = 1;
    let reads = 0;
    let writes = 0;
    const rows = names.map((name, index) =>
      Array.from({ length: 200 }, (_, row) => card(index * 200 + row + 1, name)),
    );

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        const request = route.request().postDataJSON();

        writes++;

        assert.equal(
          request.collectionVersion,
          String(version),
          'Every large-window write uses the actual destination preflight revision',
        );

        const destination = request.effectiveColumnId - 1;
        const task = rows.flat().find((row) => row.id === 1)!;

        rows.forEach((column, index) => {
          rows[index] = column.filter((row) => row.id !== 1);
        });

        const after = rows[destination].find((row) => row.id === request.afterTaskId);
        const before = rows[destination].find((row) => row.id === request.beforeTaskId);

        Object.assign(task, {
          category: names[destination],
          positionKey:
            after && before
              ? (after.positionKey + before.positionKey) / 2
              : after
                ? after.positionKey + 1
                : before
                  ? before.positionKey - 1
                  : 1,
        });
        rows[destination].push(task);
        rows[destination].sort(
          (left, right) => left.positionKey - right.positionKey || left.id - right.id,
        );
        version++;

        return route.fulfill({
          json: { task, affectedTasks: [], clientMoveId: request.clientMoveId },
        });
      }

      reads++;

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;
      const cursor = url.searchParams.get('cursor');

      if (cursor)
        assert.ok(
          cursor.startsWith(`${version}:`),
          'No client-fabricated/restamped cursor reaches the server',
        );

      const anchor = Number(url.searchParams.get('anchorTaskId'));

      const offset = cursor
        ? Number(cursor.split(':')[1])
        : anchor
          ? rows[id].findIndex((row) => row.id === anchor)
          : 0;

      assert.ok(offset >= 0);

      return route.fulfill({
        json: {
          items: rows[id].slice(offset, offset + 50),
          totalCount: rows[id].length,
          nextCursor: offset + 50 < rows[id].length ? `${version}:${offset + 50}` : null,
          isAnchoredWindow: Boolean(anchor),
          collectionVersion: String(version),
        },
      });
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);

      for (const name of names)
        for (let batch = 0; batch < 3; batch++) {
          const continuation = page.getByRole('button', {
            name: `Continue loading ${name} cards`,
            exact: true,
          });

          await continuation.focus();
          await continuation.press('Enter');
          await page.waitForTimeout(60);
        }

      assert.equal(
        reads,
        20,
        'Five200-row windows are loaded only through15 explicit keyboard continuation gestures',
      );

      await page.locator('.kanban-column-scroll').evaluateAll((elements) =>
        elements.forEach((element) => {
          element.scrollTop = 0;
        }),
      );
      await page.waitForTimeout(80);

      for (let index = 1; index <= 25; index++) {
        const destination = index % 2;
        const neighbor = destination ? 201 : 2;
        const source = await page.getByTestId('kanban-card-1').boundingBox();
        const target = await page.getByTestId(`kanban-card-${neighbor}`).boundingBox();

        await page.mouse.move(source!.x + source!.width / 2, source!.y + 30);
        await page.mouse.down();
        await page.mouse.move(source!.x + source!.width / 2 + 6, source!.y + 36, { steps: 4 });
        await page.waitForTimeout(20);
        await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height * 0.8, {
          steps: 12,
        });
        await page.waitForTimeout(30);
        await page.mouse.up();
        await page.waitForFunction((count: number) => window.acceptedMoveCount === count, index);
        await settle(page);

        assert.equal(
          await page
            .getByTestId(`kanban-column-${names[destination]}`)
            .getByTestId('kanban-card-1')
            .count(),
          1,
        );

        assert.equal(
          await page.getByText(/Showing cards from your previous position/).count(),
          0,
          'Ordinary drag preflight must not create an anchored suffix warning',
        );

        assert.equal(await page.getByRole('button', { name: /^Back to beginning/ }).count(), 0);

        assert.equal(
          await page.getByRole('button', { name: /^Continue loading .* cards$/ }).count(),
          0,
          'Receipt retains all200 loaded rows, not just a refreshed50-row suffix',
        );
      }

      assert.equal(writes, 25);
      assert.ok(reads < 60, `${reads} reads exceed large loaded-window25-move budget`);
      assert.deepEqual(errors, []);

      console.log(
        `Controlled5x200-card retained-window fixture: ${reads} task reads including20 user-requested bootstrap reads;25 moves without prefix eviction/anchor warning.`,
      );
    } finally {
      await context.close();
    }
  }

  async function staleScrollHistory(rejectionStatus = 409) {
    let version = 1;
    let reads = 0;
    let staleRequests = 0;
    const rows = Array.from({ length: 1000 }, (_, index) => card(index + 1, 'Open'));

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      assert.equal(route.request().method(), 'GET');

      const id = Number(url.searchParams.get('effectiveColumnId'));

      if (id !== 1) return response(route, [], version);

      reads++;

      const cursor = url.searchParams.get('cursor');

      if (cursor && !cursor.startsWith(`${version}:`)) {
        staleRequests++;

        return route.fulfill({
          status: rejectionStatus,
          json:
            rejectionStatus === 400
              ? {
                  code: 'paging_cursor_invalid',
                  message: 'The page cursor is invalid or expired. Refresh this collection.',
                }
              : { code: 'paging_collection_changed' },
        });
      }

      const anchor = Number(url.searchParams.get('anchorTaskId'));
      const before = Number(url.searchParams.get('beforeTaskId'));

      assert.equal(Boolean(anchor && before), false);

      if (before) {
        const boundary = rows.findIndex((item) => item.id === before);
        const offset = Math.max(0, boundary - 50);

        return route.fulfill({
          json: {
            items: rows.slice(offset, boundary),
            totalCount: rows.length,
            nextCursor: offset ? `${version}:before:${offset}` : null,
            collectionVersion: String(version),
            isAnchoredWindow: true,
          },
        });
      }

      const offset = cursor
        ? Number(cursor.split(':')[1])
        : anchor
          ? rows.findIndex((item) => item.id === anchor)
          : 0;

      await new Promise((resolve) => setTimeout(resolve, 15));

      return route.fulfill({
        json: {
          items: rows.slice(offset, offset + 50),
          totalCount: rows.length,
          nextCursor: offset + 50 < rows.length ? `${version}:${offset + 50}` : null,
          collectionVersion: String(version),
          isAnchoredWindow: Boolean(anchor),
        },
      });
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);

      const column = page.getByTestId('kanban-column-Open');
      const scroll = column.locator('.kanban-column-scroll');

      for (let index = 0; index < 5; index++) {
        const continuation = page.getByRole('button', {
          name: 'Continue loading Open cards',
          exact: true,
        });

        await continuation.scrollIntoViewIfNeeded();
        await continuation.focus();
        await continuation.press('Enter');
        await page.waitForFunction(
          (count: number) =>
            document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]')?.dataset
              .loadedCardCount === String(count),
          (index + 2) * 50,
        );
      }

      assert.equal(reads, 6);

      await page.evaluate(() => {
        window.prefixLoss = [];
        new MutationObserver(() => {
          const column = document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]');

          if (column!.dataset.loadedCardCount !== '300')
            window.prefixLoss.push(column!.dataset.loadedCardCount);
        }).observe(document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]')!, {
          subtree: true,
          childList: true,
          attributes: true,
        });
      });

      const continuation = page.getByRole('button', {
        name: 'Continue loading Open cards',
        exact: true,
      });

      await continuation.scrollIntoViewIfNeeded();
      await continuation.focus();
      await page.waitForTimeout(80);

      const bookmark = await scroll.evaluate((element) => {
        const top = element.getBoundingClientRect().top;
        const card = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].find(
          (row) => row.getBoundingClientRect().bottom > top,
        );

        return {
          id: Number(card!.dataset.kanbanTaskId),
          offset: card!.getBoundingClientRect().top - top,
        };
      });

      version++;
      await continuation.press('Enter');

      const recoveryDeadline = Date.now() + 15_000;

      while (reads < 13 && Date.now() < recoveryDeadline) await page.waitForTimeout(20);

      await page.waitForTimeout(180);

      assert.equal(staleRequests, 1);

      assert.equal(
        reads,
        13,
        'One stale continuation then six previously-owned pages; no1000-row enumeration',
      );

      assert.equal(await column.getAttribute('data-loaded-card-count'), '300');
      assert.equal(await page.getByText(/Showing cards from your previous position/).count(), 0);

      const row = await page.getByTestId(`kanban-card-${bookmark.id}`).boundingBox();
      const viewport = await scroll.boundingBox();

      assert.ok(
        row && Math.abs(row.y - viewport!.y - bookmark.offset) <= 5,
        `Viewport bookmark ${bookmark.id} shifted after stale continuation`,
      );

      assert.deepEqual(
        await page.evaluate(() => window.prefixLoss),
        [],
        'Staging never clears or publishes a short suffix',
      );

      await page.evaluate(() => {
        window.prefixLoss = [];
      });
      await continuation.scrollIntoViewIfNeeded();
      await continuation.focus();
      await continuation.press('Enter');
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]')?.dataset
            .loadedCardCount === '300' &&
          document
            .querySelector<HTMLElement>('[data-scroll-continuation="Open cards"]')
            ?.getAttribute('aria-busy') === 'false',
      );

      assert.equal(
        reads,
        14,
        'Forward gesture fetches one page while the retained window stays bounded',
      );

      await scroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.waitForTimeout(80);
      await scroll.hover();
      await page.mouse.wheel(0, -900);
      await page.waitForTimeout(200);

      assert.equal(reads, 15, 'Upward user gesture reads predecessors without a beginning reset');

      await scroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.getByTestId('kanban-card-1').waitFor();

      assert.equal(
        await page.getByRole('button', { name: /^Back to beginning/ }).count(),
        0,
        'Scrollback to001 requires no manual reset',
      );

      assert.deepEqual(errors, []);

      assert.equal(
        await page.getByRole('button', { name: 'Refresh Open cards', exact: true }).count(),
        0,
        'Successful owned-cursor recovery exposes no manual refresh control',
      );

      console.log(
        `Controlled300-of1000 history HTTP${rejectionStatus}: rejected issued cursor rebuilt only300 owned rows atomically, restored task/offset, advanced within300 retained rows and loaded predecessors by upward wheel back to001.`,
      );
    } finally {
      await context.close();
    }
  }

  async function deepSourceToPartialHeadGap() {
    let version = 1;
    let writes = 0;
    let submitted;
    let releaseDeepPage!: (value?: void) => void;
    let startDeepPage!: (value?: void) => void;
    const deepPageStarted = new Promise((resolve) => {
      startDeepPage = resolve;
    });
    const rows = names.map((name, column) =>
      Array.from({ length: 200 }, (_, index) => card(1000 + column * 200 + index, name)),
    );

    rows[2][190] = { ...card(1, 'Review'), positionKey: rows[2][190].positionKey };

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        writes++;
        submitted = route.request().postDataJSON();

        assert.equal(submitted.beforeTaskId, rows[0][1].id);
        assert.equal(submitted.afterTaskId, rows[0][0].id);
        assert.equal(submitted.collectionVersion, String(version));

        const source = rows.findIndex((items) => items.some((item) => item.id === 1));

        const task = rows[source].splice(
          rows[source].findIndex((item) => item.id === 1),
          1,
        )[0];

        Object.assign(task, {
          category: 'Open',
          positionKey: (rows[0][0].positionKey + rows[0][1].positionKey) / 2,
        });
        rows[0].splice(1, 0, task);
        version++;

        return route.fulfill({
          json: { task, affectedTasks: [], clientMoveId: submitted.clientMoveId },
        });
      }

      const column = Number(url.searchParams.get('effectiveColumnId')) - 1;
      const cursor = url.searchParams.get('cursor');
      const offset = cursor ? Number(cursor.split(':')[1]) : 0;

      if (column === 2 && offset === 150 && !releaseDeepPage) {
        await new Promise((resolve) => {
          releaseDeepPage = resolve;
          startDeepPage();
        });
      }

      return route.fulfill({
        json: {
          items: rows[column].slice(offset, offset + 50),
          totalCount: rows[column].length,
          nextCursor: offset + 50 < rows[column].length ? `${version}:${offset + 50}` : null,
          collectionVersion: String(version),
          isAnchoredWindow: false,
        },
      });
    });

    try {
      await page.getByTestId('kanban-card-1000').waitFor();
      await settle(page);

      for (let batch = 0; batch < 3; batch++) {
        const more = page.getByRole('button', {
          name: 'Continue loading Review cards',
          exact: true,
        });

        await more.focus();
        await more.press('Enter');

        if (batch === 2) {
          await controlledDeadline(
            deepPageStarted,
            'Last Review page did not enter the held read.',
          );

          assert.equal(
            await page.getByTestId('kanban-column-Review').getAttribute('data-loaded-card-count'),
            '150',
            'A held final page cannot be mistaken for completed rendered setup',
          );

          releaseDeepPage();
        }

        await page.waitForFunction(
          (count: number) => {
            const column = document.querySelector<HTMLElement>(
              '[data-testid="kanban-column-Review"]',
            );
            const continuation = column?.querySelector<HTMLElement>(
              '[data-scroll-continuation="Review cards"]',
            );

            return (
              column?.dataset.loadedCardCount === String(count) &&
              (count === 200 ? !continuation : continuation?.getAttribute('aria-busy') === 'false')
            );
          },
          (batch + 2) * 50,
        );
      }

      const sourceScroll = page
        .getByTestId('kanban-column-Review')
        .locator('.kanban-column-scroll');

      await sourceScroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight - element.clientHeight - 500;
      });
      await page.getByTestId('kanban-card-1').waitFor();

      const previouslyRendered = await page.getByTestId('kanban-card-1').elementHandle();

      await sourceScroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.waitForFunction(
        () => !document.querySelector<HTMLElement>('[data-testid="kanban-card-1"]'),
      );

      assert.equal(
        await previouslyRendered.evaluate((element) => element.isConnected),
        false,
        'A real virtual-range change retires physical DOM without removing the retained source identity',
      );

      assert.equal(
        await page.getByTestId('kanban-column-Review').getAttribute('data-loaded-card-count'),
        '200',
      );

      await previouslyRendered.dispose();
      await sourceScroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight - element.clientHeight - 500;
      });
      await page.getByTestId('kanban-card-1').waitFor();
      await sourceScroll.evaluate((element) => {
        const row = element.querySelector<HTMLElement>('[data-testid="kanban-card-1"]');

        assertFixture(row, 'Deep retained source must mount before its viewport placement.');
        element.scrollTop +=
          row!.getBoundingClientRect().top - element.getBoundingClientRect().top - 100;

        function assertFixture(value: Element | null, message: string | undefined) {
          if (!value) throw new Error(message);
        }
      });

      const geometry = await stableDeepGapGeometry(page);
      const { source, first, second } = geometry;
      const gap = (first.y + first.height + second.y) / 2;

      assert.ok(
        gap > first.y + first.height && gap < second.y,
        'The gesture ends in the real gap, not a card half',
      );

      const gapTarget = await page.evaluate(
        async ({ point, groups }) => {
          const drag = await import('/src/features/boards/components/kanbanBoardDrag.ts');

          return drag.resolveDropTarget(
            { taskId: 1, columnName: 'Review', type: 'card' },
            null,
            point,
            groups,
            drag.captureDragRectSnapshot(1),
          );
        },
        {
          point: { x: first.x + first.width / 2, y: gap },
          groups: { Open: rows[0].slice(0, 50), Review: rows[2] },
        },
      );

      assert.notEqual(
        gapTarget!.position,
        'end',
        'The actual inter-card gap must resolve known adjacent rows, never the unloaded tail',
      );

      await page.mouse.move(source.x + source.width / 2, source.y + 30);
      await page.mouse.down();
      await page.mouse.move(source.x + source.width / 2 + 6, source.y + 36, { steps: 4 });
      await page.waitForTimeout(20);
      await page.mouse.move(source.x + source.width / 2, gap, { steps: 8 });
      await page.mouse.move(first.x + first.width / 2, gap, { steps: 12 });
      await page.waitForTimeout(40);
      await page.mouse.up();
      await page.waitForFunction(() => window.acceptedMoveCount === 1);
      await settle(page);

      assert.equal(writes, 1);

      assert.equal(
        await page.getByTestId('kanban-column-Open').getAttribute('data-loaded-card-count'),
        '51',
      );

      assert.equal(
        await page.getByTestId('kanban-column-Review').getAttribute('data-loaded-card-count'),
        '199',
      );

      assert.equal(await page.getByTestId('board-move-feedback').count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  async function controlledDeadline(promise: Promise<unknown>, message: string | undefined) {
    let timer!: NodeJS.Timeout;

    try {
      await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function stableDeepGapGeometry(page: Page) {
    const result = await page.waitForFunction(
      () => {
        const scroller = document.querySelector<HTMLElement>(
          '[data-testid="kanban-column-Review"] .kanban-column-scroll',
        );
        const cards = [1, 1000, 1001].map((id) =>
          document.querySelector<HTMLElement>(`[data-testid="kanban-card-${id}"]`),
        );

        if (!scroller || cards.some((row) => !row?.isConnected)) return false;

        const [source, first, second] = cards.map((row) => row!.getBoundingClientRect().toJSON());
        const viewport = scroller.getBoundingClientRect();

        if (source.y < viewport.top || source.y + source.height > viewport.bottom) return false;

        const current = JSON.stringify({ source, first, second });
        const stable: boolean = window.deepGapPreviousGeometry === current;

        window.deepGapPreviousGeometry = current;

        return stable ? { source, first, second } : false;
      },
      undefined,
      { polling: 'raf', timeout: 5000 },
    );

    const value = await result.jsonValue();

    assert.ok(value);

    return value;
  }

  async function uncertainResponse() {
    let location = 0;
    let version = 1;
    let writes = 0;

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        writes++;
        location = route.request().postDataJSON().effectiveColumnId - 1;
        version++;

        return route.abort('failed');
      }

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;
      const items = [card(10 + id, names[id])];

      if (id === location) items.push(card(1, names[id]));

      return response(route, items, version);
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);
      await drag(page, 1);
      await page.getByTestId('kanban-column-Done').getByTestId('kanban-card-1').waitFor();
      await settle(page);

      assert.equal(writes, 1, 'A lost accepted-write response never replays the POST');

      assert.equal(
        await page.getByTestId('kanban-card-1').count(),
        1,
        'Bounded authorized reads resolve uncertain saved placement',
      );

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  async function coldCapability() {
    let calls = 0;
    let deletionCalls = 0;
    let announcementCalls = 0;
    let allow = false;

    const { context, page, errors } = await fixture(
      async (route: Route, url: { pathname: string }) => {
        if (url.pathname === '/api/v1/account/deletion/capabilities') {
          deletionCalls++;

          return route.fulfill({ json: { version: 1, durableDeletion: true } });
        }

        if (url.pathname === '/api/v1/announcements/active') {
          announcementCalls++;

          return route.fulfill({ json: [] });
        }

        if (url.pathname.endsWith('/capabilities')) {
          calls++;

          if (!allow)
            return route.fulfill({
              status: 429,
              headers: { 'Retry-After': '120' },
              json: { message: 'Cold throttle.' },
            });

          return capability(route);
        }

        return response(route, [], 1);
      },
    );

    try {
      await page.getByRole('status').filter({ hasText: 'Cold throttle.' }).waitFor();

      assert.equal(await page.getByText('Loading cards…', { exact: true }).count(), 0);
      assert.equal(await page.getByText('Loading board columns…', { exact: true }).count(), 0);

      const retry = await page.evaluate(async () => {
        try {
          await window.apiFixture.supportsTaskPaging();
        } catch (error) {
          return (error as { retryAfterMs: number }).retryAfterMs;
        }
      });

      assert.ok(
        retry! > 60000,
        'Owner GET cooldown preserves provider Retry-After above 60 seconds',
      );

      assert.equal(calls, 1, 'Cold capability retry cannot emit HTTP during owner cooldown');

      allow = true;
      await page.evaluate(async () => {
        const { KanbanApi, LocalDevKanbanApiAuthProvider } = await import(
          '/src/services/kanbanApi.ts'
        );

        window.currentFixtureOwner = 'next';

        const client = new KanbanApi(
          new LocalDevKanbanApiAuthProvider(),
          'next',
          () => window.currentFixtureOwner === 'next',
        );

        await Promise.all([
          client.supportsTaskPaging(),
          client.supportsTaskPaging(),
          client.supportsRenderedColumnPaging(new AbortController().signal),
        ]);
        await Promise.all([client.supportsDurableDeletion(), client.supportsDurableDeletion()]);
        await client.supportsDurableDeletion();
        await Promise.all([client.getActiveAnnouncements(), client.getActiveAnnouncements()]);
        await client.getActiveAnnouncements();
        window.currentFixtureOwner = 'changed';

        try {
          await client.supportsTaskPaging();

          throw new Error('Obsolete cached owner accepted');
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'AbortError') throw error;
        }
      });

      assert.equal(
        calls,
        2,
        'A distinct API owner is isolated from the preceding cooldown and coalesces discovery',
      );

      assert.equal(
        deletionCalls,
        1,
        'Durable deletion capabilities are owner-instance single-flight and cached',
      );

      assert.equal(
        announcementCalls,
        1,
        'Simultaneous/focus announcement reads coalesce in the short owner freshness window',
      );

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  async function ownerReentry(status: number) {
    let location = 0;
    let version = 1;
    let release!: (value?: void) => void;
    let taskReads = 0;

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        await new Promise((resolve) => {
          release = resolve;
        });

        if (status === 429)
          return route.fulfill({
            status,
            headers: { 'Retry-After': '120' },
            json: { message: 'Obsolete write throttle.' },
          });

        location = route.request().postDataJSON().effectiveColumnId - 1;
        version++;

        return route.fulfill({ json: { task: card(1, names[location]), affectedTasks: [] } });
      }

      taskReads++;

      const id = Number(url.searchParams.get('effectiveColumnId')) - 1;
      const items = [card(10 + id, names[id])];

      if (id === location) items.push(card(1, names[id]));

      return response(route, items, version);
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);
      await drag(page, 1);

      while (!release) await page.waitForTimeout(10);

      const search = page.getByRole('textbox', { name: 'Search cards', exact: true });

      await search.fill('other');
      await page.waitForTimeout(300);
      await settle(page);
      await search.fill('');
      await page.waitForTimeout(300);
      await settle(page);

      const before = taskReads;

      release();
      await page.waitForTimeout(150);

      assert.equal(
        taskReads,
        before,
        'Old A completion cannot reconcile replacement A after A→B→A',
      );

      assert.equal(
        await page.getByTestId('kanban-column-Open').getByTestId('kanban-card-1').count(),
        1,
        'Old overlay cannot reappear in replacement query',
      );

      assert.equal(
        await page.getByTestId('board-move-feedback').count(),
        0,
        'Late old-owner rejection cannot publish feedback',
      );

      assert.deepEqual(errors, []);
    } finally {
      release?.();
      await context.close();
    }
  }

  async function coldWorkspace() {
    const appHtml = await vite.transformIndexHtml(
      '/boards',
      '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/sessionStartup.tsx"></script></body></html>',
    );

    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: '',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    let failed = false;
    let workspaceReads = 0;
    const workspace = { id: 6, name: 'Cold fixture', role: 'Owner', archivedAt: null };

    const fixtures: Record<string, unknown> = {
      '/api/v1/announcements/active': [],
      '/api/v1/paging/capabilities': {
        version: 1,
        defaultPageSize: 50,
        maxPageSize: 100,
        collections: [
          'workspaces',
          'boards',
          'tasks',
          'task-effective-columns',
          'task-effective-column-move',
          'task-before-anchors',
          'effective-board-columns',
          'tags',
          'tag-catalog-anchors',
        ],
      },
      '/api/v1/workspaces': {
        items: [workspace],
        nextCursor: null,
        collectionVersion: 'v1',
        totalCount: 1,
        counts: { activeCount: 1, archivedCount: 0 },
      },
      '/api/v1/workspaces/6': workspace,
      '/api/v1/workspaces/6/boards': {
        items: [{ id: 22, name: 'Cold board', workspaceId: 6 }],
        nextCursor: null,
        collectionVersion: 'v1',
        totalCount: 1,
      },
      '/api/v1/workspaces/6/boards/22/metadata': { id: 22, name: 'Cold board', workspaceId: 6 },
      '/api/v1/workspaces/6/boards/22/effective-columns': {
        items: [
          {
            id: 1,
            boardId: 22,
            name: 'Open',
            groupKey: '',
            position: 0,
            maxTaskLimit: 0,
            width: 320,
            colorHex: '',
            isArchive: false,
            isCompleted: false,
            isFuture: false,
            taskCount: 0,
            defaultCategory: 'Open',
          },
        ],
        nextCursor: null,
        collectionVersion: 'v1',
        totalCount: 1,
        boardColumnCounts: { matchedTaskCount: 0 },
      },
      '/api/v1/workspaces/6/tasks': {
        items: [],
        nextCursor: null,
        collectionVersion: 'v1',
        totalCount: 0,
      },
      '/api/v1/workspaces/6/tags': { items: [], nextCursor: null, collectionVersion: 'v1' },
      '/api/v1/billing/overview': {
        status: { subscriptionStatus: 'disabled' },
        entitlements: { features: { workspace_access: true } },
        plans: [],
      },
    };

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: appHtml });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname === '/api/v1/auth/browser/session')
        return route.fulfill({
          json: {
            csrfToken: 'fixture-csrf',
            csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
            user: { id: 1, email: 'fixture@example.test', displayName: 'Fixture', identities: [] },
          },
        });

      if (url.pathname === '/api/v1/account/deletion/capabilities')
        return route.fulfill({ status: 404, json: {} });

      if (url.pathname === '/api/v1/workspaces') {
        workspaceReads++;

        if (!failed) {
          failed = true;

          return route.fulfill({
            status: 429,
            headers: { 'Retry-After': '1' },
            json: { message: 'Workspace catalog throttle.' },
          });
        }
      }

      assert.ok(Object.hasOwn(fixtures, url.pathname), `Unexpected ${url.pathname}`);
      assert.equal(route.request().method(), 'GET', 'Catalog recovery must not replay writes');

      if (
        [
          '/api/v1/workspaces',
          '/api/v1/workspaces/6/boards',
          '/api/v1/workspaces/6/boards/22/effective-columns',
          '/api/v1/workspaces/6/tasks',
          '/api/v1/workspaces/6/tags',
        ].includes(url.pathname)
      ) {
        assert.ok(
          Number(url.searchParams.get('pageSize')) > 0,
          'Collection recovery uses canonical query paging',
        );
      }

      return route.fulfill({ json: fixtures[url.pathname] });
    });

    const page = await context.newPage();
    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));

    try {
      await page.goto(origin + '/boards', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.getByRole('status').filter({ hasText: 'Workspace catalog throttle.' }).waitFor();

      assert.equal(
        await page.getByRole('heading', { name: 'Loading board', exact: true }).count(),
        0,
        'Cold catalog failure must not leave a spinner',
      );

      await page.getByRole('button', { name: 'Retry board', exact: true }).click();
      await page.getByTestId('kanban-column-Open').waitFor();

      assert.equal(
        workspaceReads,
        2,
        'Retry rediscovers catalog before reading seed when no workspace is selected',
      );

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  async function fastWheelBoundary() {
    let version = 1;
    let reads = 0;
    let location = 0;
    const rows = names.map((name, column) =>
      Array.from({ length: 200 }, (_, index) => card(1000 + column * 200 + index, name)),
    );

    rows[0].unshift(card(1, 'Open'));

    const { context, page, errors } = await fixture(async (route: Route, url: URL) => {
      if (url.pathname.endsWith('/capabilities')) return capability(route);

      if (route.request().method() === 'POST') {
        const request = route.request().postDataJSON();
        const target = request.effectiveColumnId - 1;

        const task = rows[location].splice(
          rows[location].findIndex((item) => item.id === 1),
          1,
        )[0];

        location = target;
        Object.assign(task, {
          category: names[target],
          positionKey: rows[target][0].positionKey + 0.5,
        });
        rows[target].splice(1, 0, task);
        version++;

        return route.fulfill({
          json: { task, affectedTasks: [], clientMoveId: request.clientMoveId },
        });
      }

      reads++;

      const column = Number(url.searchParams.get('effectiveColumnId')) - 1;
      const cursor = url.searchParams.get('cursor');

      if (cursor && !cursor.startsWith(`${version}:`))
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      const anchor = Number(url.searchParams.get('anchorTaskId'));

      const offset = cursor
        ? Number(cursor.split(':')[1])
        : anchor
          ? rows[column].findIndex((item) => item.id === anchor)
          : 0;

      return route.fulfill({
        json: {
          items: rows[column].slice(offset, offset + 50),
          totalCount: rows[column].length,
          nextCursor: offset + 50 < rows[column].length ? `${version}:${offset + 50}` : null,
          collectionVersion: String(version),
          isAnchoredWindow: Boolean(anchor),
        },
      });
    });

    try {
      await page.getByTestId('kanban-card-1').waitFor();
      await settle(page);

      for (const target of [1, 0]) {
        await page.waitForTimeout(130);

        const source = await page.getByTestId('kanban-card-1').boundingBox();
        const destination = await page
          .getByTestId(`kanban-card-${1000 + target * 200}`)
          .boundingBox();

        assert.ok(
          source && destination,
          `Retained move rows must remain rendered before fast-wheel setup target ${target}: ${JSON.stringify(await page.locator('.kanban-column-scroll').evaluateAll((elements) => elements.map((element) => ({ top: element.scrollTop, cards: [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].map((row) => row.dataset.kanbanTaskId) }))))}`,
        );

        await page.mouse.move(source.x + source.width / 2, source.y + 30);
        await page.mouse.down();
        await page.mouse.move(source.x + source.width / 2 + 6, source.y + 36, { steps: 4 });
        await page.waitForTimeout(20);
        await page.mouse.move(
          destination.x + destination.width / 2,
          destination.y + destination.height * 0.8,
          { steps: 12 },
        );
        await page.waitForTimeout(30);
        await page.mouse.up();
        await settle(page);
      }

      const column = page.getByTestId('kanban-column-Review');
      const scroller = column.locator('.kanban-column-scroll');
      const beforeProgrammatic = reads;

      await scroller.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.waitForTimeout(150);

      assert.equal(
        reads,
        beforeProgrammatic,
        'Programmatic scroll alone is not a user paging intent',
      );

      assert.equal(await column.getAttribute('data-loaded-card-count'), '50');

      await scroller.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.waitForTimeout(60);
      await scroller.hover();
      await page.mouse.wheel(0, 8 * 900);
      await page.waitForTimeout(300);
      await page.mouse.wheel(0, 8 * 900);
      await page.waitForTimeout(300);

      const geometry = await column.evaluate((element) => {
        const scroll = element.querySelector<HTMLElement>('.kanban-column-scroll');
        const sentinel = element.querySelector<HTMLElement>('[data-scroll-continuation]');

        return {
          count: element.dataset.loadedCardCount,
          top: scroll!.scrollTop,
          height: scroll!.scrollHeight,
          client: scroll!.clientHeight,
          sentinel: sentinel?.getBoundingClientRect().toJSON(),
          viewport: scroll!.getBoundingClientRect().toJSON(),
          busy: sentinel?.getAttribute('aria-busy'),
        };
      });

      console.log('Controlled fast wheel after two moves:', JSON.stringify({ ...geometry, reads }));

      assert.ok(
        Number(geometry.count) >= 100,
        'Two settled8-page native wheel bursts must recover the stale cursor then continue',
      );

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

declare global {
  interface Window {
    flicker: string[];
    smallGeometryFailures: { client: number; content: number }[];
    smallLoadingColumns: string[];
    prefixLoss: (string | undefined)[];
    deepGapPreviousGeometry: string;
    currentFixtureOwner: string;
  }
}
