import type { MoveTaskRequestDto } from '../../../src/models/kanban';
import assert from 'node:assert/strict';
import { expect, test, type Browser, type Locator, type Page } from '../../support/playwright';

test('board move reconciliation @scale', async ({ browser, vite, origin }) => {
  test.setTimeout(900_000);

  const html = await vite.transformIndexHtml(
    '/fixture',
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
  );

  const card = (id: number, category: string) => ({
    id,
    boardId: 22,
    title: `Move card ${id}`,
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

  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });

  await context.addInitScript((value) => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
  }, origin);

  let category = 'Open';
  let version = 1;
  let atStart = true;
  let releaseMove: (() => void) | undefined;
  let releaseTarget: (() => void) | undefined;
  let reject = false;
  const writes: MoveTaskRequestDto[] = [];
  const errors: string[] = [];

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());

    if (url.origin !== origin) return route.abort();

    if (route.request().resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html });

    if (!url.pathname.startsWith('/api/')) return route.continue();

    if (url.pathname.endsWith('/capabilities'))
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

    if (route.request().method() === 'POST') {
      const request = route.request().postDataJSON();

      writes.push(request);

      assert.equal(
        request.collectionVersion,
        String(version),
        'A quick next move uses the refreshed revision',
      );

      if (reject)
        return route.fulfill({
          status: 409,
          json: {
            code: 'paging_collection_changed',
            message: 'The board changed. Refresh it before moving a task.',
          },
        });

      await new Promise<void>((resolve) => {
        releaseMove = resolve;
      });
      category = request.category;
      atStart = request.beforeTaskId !== null;
      version++;

      return route.fulfill({
        json: { task: card(1, category), affectedTasks: [], clientMoveId: request.clientMoveId },
      });
    }

    assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');

    const column = ['Open', 'Done', 'Review'][
      Number(url.searchParams.get('effectiveColumnId')) - 1
    ];

    if (version > 1 && column === category)
      await new Promise<void>((resolve) => {
        releaseTarget = resolve;
      });

    const items = [card(column === 'Open' ? 3 : column === 'Done' ? 2 : 4, column)];

    if (column === category)
      atStart ? items.unshift(card(1, category)) : items.push(card(1, category));

    return route.fulfill({
      json: {
        items,
        nextCursor: null,
        isAnchoredWindow: url.searchParams.has('anchorTaskId'),
        collectionVersion: String(version),
        totalCount: items.length,
      },
    });
  });

  const page = await context.newPage();

  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/fixture?three-columns&void-receipt', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.getByTestId('kanban-card-1').waitFor();
  await page.getByTestId('kanban-card-2').waitFor();

  const open = page.getByTestId('kanban-column-Open');
  const done = page.getByTestId('kanban-column-Done');
  const review = page.getByTestId('kanban-column-Review');

  for (const [destination, neighbor, firstPosition] of [
    [done, 2, false],
    [review, 4, false],
    [open, 3, false],
    [open, 3, true],
  ] as const) {
    releaseMove = undefined;
    releaseTarget = undefined;
    await dragAfter(page, 1, neighbor, firstPosition);
    await until(() => Boolean(releaseMove));
    await destination.getByTestId('kanban-card-1').waitFor();

    assert.equal(
      await page.getByTestId('kanban-card-1').count(),
      1,
      'Pending move renders exactly one card at its target',
    );

    releaseMove!();
    await until(() => Boolean(releaseTarget));
    await destination.getByTestId('kanban-card-1').waitFor();

    assert.equal(
      await page.getByTestId('kanban-card-1').count(),
      1,
      'Independent source refresh cannot snap the card back',
    );

    releaseTarget!();
    await page.waitForFunction(
      () =>
        document
          .querySelector<HTMLElement>('[data-testid="kanban-board"]')
          ?.getAttribute('aria-busy') === 'false',
    );

    assert.equal(
      await destination.getByTestId('kanban-card-1').count(),
      1,
      'Confirmed refresh retains the dropped card',
    );

    assert.equal(
      await page.getByRole('button', { name: /^Back to beginning/ }).count(),
      0,
      'A terminal anchored window containing every row does not claim earlier cards are hidden',
    );
  }

  assert.equal(writes.length, 4);
  assert.equal(writes[0].effectiveColumnId, 2);
  assert.equal(writes[0].category, 'Done');
  assert.equal(writes[1].effectiveColumnId, 3);
  assert.equal(writes[1].category, 'Review');
  assert.equal(writes[2].effectiveColumnId, 1);

  assert.equal(
    writes[3].beforeTaskId,
    3,
    'The first position is available when a terminal anchored window contains every row',
  );

  reject = true;
  releaseTarget = undefined;
  await dragAfter(page, 1, 2);
  await until(() => Boolean(releaseTarget));
  releaseTarget!();

  const conflictMessage =
    'The board changed, so this move was not saved. Review the cards and choose the position again.';
  const conflictStatus = page.getByRole('status').filter({ hasText: conflictMessage });

  await conflictStatus.waitFor();

  assert.equal(
    await conflictStatus.textContent(),
    conflictMessage,
    'Scoped revision conflicts show the neutral rejection message',
  );

  const feedback = await page.getByTestId('board-move-feedback').boundingBox();
  const canvas = await page.getByTestId('board-canvas').boundingBox();
  const alert = await page.getByRole('alert').boundingBox();

  assert.ok(
    alert && alert.height < 100 && canvas!.height > 600,
    'A page-level failure cannot consume the board grid content row',
  );

  assert.ok(
    feedback &&
      canvas &&
      feedback.width <= 496 &&
      feedback.height < 100 &&
      feedback.y >= canvas.y &&
      feedback.y + feedback.height <= canvas.y + canvas.height,
    'Conflict feedback is compact inside the board',
  );

  await open.getByTestId('kanban-card-1').waitFor();

  assert.equal(writes.length, 5, 'A conflicting write never retries automatically');
  assert.deepEqual(errors, [], 'Rejected drag promises are handled');

  await context.close();
  await queuedReorder(browser, origin, html);
  await queuedReorder(browser, origin, html, 4);
  await refreshFeedback(browser, origin, html);

  async function until(predicate: () => boolean) {
    await expect.poll(predicate, { timeout: 8000, intervals: [25] }).toBe(true);
  }

  async function refreshFeedback(browser: Browser, origin: string, html: string) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    let writes = 0;
    let failRead = false;
    let writeStatus = 409;
    let holdReads = false;
    const releases: (() => void)[] = [];
    const errors: string[] = [];

    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname.endsWith('/capabilities'))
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
              'effective-board-columns',
            ],
          },
        });

      if (route.request().method() === 'POST') {
        writes++;

        return route.fulfill({
          status: writeStatus,
          json: {
            code: writeStatus === 409 ? 'paging_collection_changed' : 'server_error',
            message:
              writeStatus === 409
                ? 'The board changed. Refresh it before moving a task.'
                : 'Move outcome is uncertain.',
          },
        });
      }

      if (failRead)
        return route.fulfill({ status: 503, json: { message: 'Refresh is unavailable.' } });

      if (holdReads) await new Promise<void>((resolve) => releases.push(resolve));

      if (url.pathname.endsWith('/effective-columns'))
        return route.fulfill({
          json: {
            items: ['Open', 'Done'].map((name, index) => ({
              id: index + 1,
              boardId: 22,
              name,
              groupKey: '',
              position: index,
              maxTaskLimit: 0,
              width: 320,
              colorHex: '',
              isArchive: false,
              isCompleted: false,
              isFuture: false,
              taskCount: index === 0 ? 2 : 1,
              defaultCategory: 'Open',
            })),
            collectionVersion: 'fresh',
            nextCursor: null,
            totalCount: 2,
            boardColumnCounts: { matchedTaskCount: 3 },
          },
        });

      const column = Number(url.searchParams.get('effectiveColumnId')) === 1 ? 'Open' : 'Done';
      const items = column === 'Open' ? [card(1, column), card(3, column)] : [card(2, column)];

      return route.fulfill({
        json: { items, collectionVersion: 'fresh', nextCursor: null, totalCount: items.length },
      });
    });

    try {
      const page = await context.newPage();

      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/fixture?local-move-errors', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByTestId('kanban-card-1').waitFor();
      await page.getByTestId('kanban-card-2').waitFor();
      await dragAfter(page, 1, 2);
      await page.getByTestId('board-move-feedback').waitFor();

      const refresh = page.getByRole('button', { name: 'Refresh board', exact: true });

      failRead = true;
      await refresh.click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Refresh is unavailable.' })
        .first()
        .waitFor();

      assert.equal(
        await page.getByTestId('board-move-feedback').count(),
        1,
        'Failed authoritative refresh preserves the move conflict',
      );

      failRead = false;
      holdReads = true;
      await refresh.click();
      await until(() => releases.length === 3);

      assert.equal(
        await page.getByTestId('board-move-feedback').count(),
        1,
        'Click and seed success alone cannot clear a conflict while authoritative reads are held',
      );

      holdReads = false;
      releases.splice(0).forEach((release) => release!());
      await page.waitForFunction(
        () => !document.querySelector<HTMLElement>('[data-testid="board-move-feedback"]'),
      );

      assert.equal(
        writes,
        1,
        'Successful explicit refresh clears only presentation, never replays the conflict',
      );

      // A late explicit refresh from A cannot clear a newer notice after query A -> B -> A.
      await page.reload();
      await page.getByTestId('kanban-card-1').waitFor();
      await page.getByTestId('kanban-card-2').waitFor();
      await dragAfter(page, 1, 2);
      await page.getByTestId('board-move-feedback').waitFor();
      await page.evaluate(() => {
        window.holdExplicitRefresh = true;
      });
      await refresh.click();
      await page.waitForFunction(() => Boolean(window.releaseExplicitRefresh));
      await page.getByRole('combobox', { name: 'Sort' }).click();
      await page.getByRole('option', { name: 'Priority', exact: true }).click();
      await page.getByRole('combobox', { name: 'Sort' }).click();
      await page.getByRole('option', { name: 'Manual', exact: true }).click();
      await page.getByTestId('kanban-card-1').waitFor();
      await page.getByTestId('kanban-card-2').waitFor();
      await page.waitForTimeout(500);
      await dragAfter(page, 1, 2);
      await page.getByTestId('board-move-feedback').waitFor();
      await page.evaluate(() => {
        window.holdExplicitRefresh = false;
        window.releaseExplicitRefresh();
      });
      await page.waitForTimeout(300);

      assert.equal(
        await page.getByTestId('board-move-feedback').count(),
        1,
        'Old owner completion cannot clear replacement-view conflict feedback',
      );

      await refresh.click();
      await page.waitForFunction(
        () => !document.querySelector<HTMLElement>('[data-testid="board-move-feedback"]'),
      );

      writeStatus = 500;
      await page.reload();
      await page.getByTestId('kanban-card-1').waitFor();
      await page.getByTestId('kanban-card-2').waitFor();
      await dragAfter(page, 1, 2);
      await page.getByTestId('board-move-feedback').waitFor();
      await refresh.click();
      await page.waitForTimeout(300);

      assert.equal(
        await page.getByTestId('board-move-feedback').textContent(),
        'Move outcome is uncertain.',
        'Successful read does not erase an uncertain write receipt failure',
      );

      assert.equal(
        writes,
        4,
        'Four intentional gestures issue exactly four POSTs; recovery has no automatic POST replay',
      );

      assert.deepEqual(errors, []);
    } finally {
      releases.forEach((release) => release!());
      await context.close();
    }
  }

  async function dragAfter(page: Page, sourceId: number, targetId: number, firstPosition = false) {
    const source = (await page.getByTestId(`kanban-card-${sourceId}`).boundingBox())!;
    const target = (await page.getByTestId(`kanban-card-${targetId}`).boundingBox())!;

    await page.mouse.move(source.x + source.width / 2, source.y + 38);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 5, source.y + 43, { steps: 4 });
    await page.waitForTimeout(80);
    await page.mouse.move(
      target.x + target.width / 2,
      target.y + target.height * (firstPosition ? 0.2 : 0.8),
      { steps: 28 },
    );
    await page.waitForTimeout(100);
    await page.mouse.up();
  }

  async function queuedReorder(
    browser: Browser,
    origin: string,
    html: string,
    cpuThrottlingRate = 1,
  ) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    let version = 1;
    let moved = false;
    let holdOthers = false;
    let releaseMove: (() => void) | undefined;
    let releaseTarget: (() => void) | undefined;
    const releases: (() => void)[] = [];
    const writes: MoveTaskRequestDto[] = [];
    const errors: string[] = [];

    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname.endsWith('/capabilities'))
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

      if (route.request().method() === 'POST') {
        writes.push(route.request().postDataJSON());
        await new Promise<void>((resolve) => {
          releaseMove = resolve;
        });
        moved = true;
        version++;

        return route.fulfill({ json: { task: card(1, 'Open'), affectedTasks: [] } });
      }

      const columnId = Number(url.searchParams.get('effectiveColumnId'));
      const readVersion = version;

      if (holdOthers && columnId < 5) await new Promise<void>((resolve) => releases.push(resolve));

      if (columnId === 5 && moved)
        await new Promise<void>((resolve) => {
          releaseTarget = resolve;
        });

      const items =
        columnId === 5
          ? moved
            ? [card(3, 'Open'), card(1, 'Open')]
            : [card(1, 'Open'), card(3, 'Open')]
          : [];

      return route.fulfill({
        json: {
          items,
          nextCursor: null,
          collectionVersion: String(readVersion),
          totalCount: items.length,
        },
      });
    });

    try {
      const page = await context.newPage();

      page.on('pageerror', (error) => errors.push(error.message));

      if (cpuThrottlingRate > 1) {
        const session = await context.newCDPSession(page);

        await session.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottlingRate });
      }

      await page.goto(origin + '/fixture?queued-reorder&void-receipt', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByTestId('kanban-card-1').waitFor();
      await page.getByTestId('kanban-card-1').scrollIntoViewIfNeeded();

      const column = page.getByTestId('kanban-column-Open');

      await dragAfter(page, 1, 3);
      await until(() => Boolean(releaseMove));

      try {
        const orderAtRequest = await order(column);

        // The drag library schedules presentation in a React transition. Seeing
        // the held POST does not mean that transition has committed to the DOM.
        // Require the original exact optimistic order before releasing any ACK.
        await page.waitForFunction(
          () => {
            const column = document.querySelector<HTMLElement>(
              '[data-testid="kanban-column-Open"]',
            );
            const ids = [
              ...(column?.querySelectorAll<HTMLElement>('[data-testid^="kanban-card-"]') ?? []),
            ].map((card) => card.getAttribute('data-testid'));

            return ids.length === 2 && ids[0] === 'kanban-card-3' && ids[1] === 'kanban-card-1';
          },
          undefined,
          { timeout: 8000 },
        );

        assert.deepEqual(await order(column), ['kanban-card-3', 'kanban-card-1']);

        assert.equal(
          moved,
          false,
          'Optimistic order commits while the server acknowledgement is still held',
        );

        if (cpuThrottlingRate > 1) {
          console.log(
            'Throttled queued reorder:',
            JSON.stringify({
              cpuThrottlingRate,
              orderAtRequest,
              optimisticOrder: await order(column),
              acknowledgementHeld: !moved,
            }),
          );
        }
      } catch (error) {
        const dom = await page.evaluate(() => {
          const board = document.querySelector<HTMLElement>('[data-testid="kanban-board"]');
          const column = document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]');
          const cards = [
            ...(column?.querySelectorAll<HTMLElement>('[data-testid^="kanban-card-"]') ?? []),
          ];

          return {
            busy: board?.getAttribute('aria-busy'),
            boardClass: board?.className,
            order: cards.map((card) => card.getAttribute('data-testid')),
            cards: cards.map((card) => {
              const rect = card.getBoundingClientRect();

              return {
                id: card.getAttribute('data-testid'),
                classes: card.className,
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                transform: getComputedStyle(card).transform,
              };
            }),
            dragClasses: [
              ...document.querySelectorAll<HTMLElement>('.drag-source-placeholder'),
            ].map((element) => element.className),
          };
        });

        console.error(
          'Queued optimistic order failure:',
          JSON.stringify({ request: writes[0], dom }),
        );

        throw error;
      }

      holdOthers = true;
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await until(() => releases.length === 4);
      releaseMove!();
      await page.waitForFunction(() => window.acceptedMoveCount === 1);
      await page.waitForTimeout(100);

      assert.deepEqual(
        await order(column),
        ['kanban-card-3', 'kanban-card-1'],
        'A same-column overlay cannot retire on an old page queued behind four unrelated reads',
      );

      holdOthers = false;
      releases.forEach((release) => release!());
      await until(() => Boolean(releaseTarget));
      releaseTarget!();
      await page.waitForFunction(
        () =>
          document
            .querySelector<HTMLElement>('[data-testid="kanban-board"]')
            ?.getAttribute('aria-busy') === 'false',
      );

      assert.deepEqual(await order(column), ['kanban-card-3', 'kanban-card-1']);
      assert.equal(writes.length, 1, 'Queued reconciliation does not replay a saved write');
      assert.deepEqual(errors, []);
    } finally {
      releases.forEach((release) => release!());
      releaseTarget?.();
      await context.close();
    }
  }

  async function order(column: Locator) {
    return column
      .getByTestId(/^kanban-card-/)
      .evaluateAll((cards) => cards.map((card) => card.dataset.testid));
  }
});
