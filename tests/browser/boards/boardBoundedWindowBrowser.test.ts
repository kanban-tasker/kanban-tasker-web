import assert from 'node:assert/strict';

import { expect, test, type Locator, type Page, type Route } from '../../support/playwright';

for (const width of [1440, 390]) {
  test(`board bounded window browser @scale (${width})`, async ({
    context,
    page,
    vite,
    origin,
  }) => {
    test.setTimeout(900_000);

    const cpuRate = Number(process.env.KANBAN_TEST_CPU_THROTTLE ?? '1');

    assert.ok([1, 4].includes(cpuRate), 'Only normal or explicitly added CPU4 stress is supported');

    // Vite's listen() treats port zero as its default; bind the public HTTP server
    // directly so this isolated fixture cannot take a retained development port.

    const address = vite.httpServer!.address();

    assert.ok(address && typeof address !== 'string');
    assert.equal(address!.address, '127.0.0.1');

    console.log(
      'Isolated fixture listener',
      JSON.stringify({ pid: process.pid, address: address!.address, port: address!.port }),
    );

    const html = await vite.transformIndexHtml(
      '/fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
    );

    const rows = Array.from({ length: 1000 }, (_, index) => ({
      id: index + 1,
      boardId: 22,
      category: 'Open',
      title: `Bounded card ${index + 1}`,
      positionKey: index + 1,
      colorKey: 'None',
      descriptionPreview:
        `Variable preview ${index + 1}. ` + 'Synthetic local summary. '.repeat(index % 7),
      tags: '',
      isArchived: false,
      stepCount: 0,
      completedStepCount: 0,
      attachmentCount: 0,
      stepPreview: [],
    }));

    const headers = ['Open', 'Done'].map((name, index) => ({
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
      taskCount: index === 0 ? rows.length : 0,
      defaultCategory: 'Open',
    }));

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);
    await context.addInitScript(() => {
      const timeline: Window['boardBoundaryTimeline'] = (window.boardBoundaryTimeline = []);

      const observe = (phase: string, key: string | null, target: EventTarget | null) => {
        const scroller = document.querySelector<HTMLElement>(
          '[data-testid="kanban-column-Open"] .kanban-column-scroll',
        );

        if (!scroller) return;

        const bounds = scroller.getBoundingClientRect();
        const sentinel = scroller.querySelector<HTMLElement>(
          '[data-scroll-continuation="Open cards"]',
        );
        const sentinelBounds = sentinel?.getBoundingClientRect();

        timeline.push({
          phase,
          key,
          at: performance.now(),
          targetTag: target instanceof Element ? target.tagName : null,
          targetControl:
            target instanceof Element
              ? (target.closest<HTMLElement>('button')?.textContent?.slice(0, 80) ?? null)
              : null,
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          loaded: Number(
            scroller.closest<HTMLElement>('[data-loaded-card-count]')!.dataset.loadedCardCount,
          ),
          sentinelTop: sentinelBounds ? sentinelBounds.top - bounds.top : null,
          sentinelBottom: sentinelBounds ? sentinelBounds.bottom - bounds.top : null,
          busy: sentinel?.getAttribute('aria-busy') === 'true',
        });

        if (timeline.length > 100) timeline.splice(0, timeline.length - 100);
      };

      document.addEventListener(
        'keydown',
        (event) => {
          if (!['PageDown', 'End'].includes(event.key)) return;

          observe('keydown', event.key, event.target);
          requestAnimationFrame(() => {
            observe('key-frame', event.key, event.target);
            requestAnimationFrame(() => observe('key-next-frame', event.key, event.target));
          });
        },
        true,
      );
      document.addEventListener(
        'scroll',
        (event) => {
          if (event.target instanceof HTMLElement && event.target.matches('.kanban-column-scroll'))
            observe('scroll', null, event.target);
        },
        true,
      );
    });

    let reads = 0;
    let beforeReads = 0;
    let serial = 0;
    let rapidReverse = false;
    let heldUpwardResponse: ReturnType<typeof responseHold> | null = null;
    const cursors: Map<string, { offset: number; anchor: number }> = new Map();
    const errors: string[] = [];

    const readHistory: {
      read: number;
      hasCursor: boolean;
      anchor: number | null;
      before: number | null;
    }[] = [];

    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== origin) return route.abort();

      if (request.resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(request.method(), 'GET', 'Window traversal never writes');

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

      if (url.pathname.endsWith('/effective-columns')) {
        assert.equal(url.pathname, '/api/v1/workspaces/6/boards/22/effective-columns');
        assert.equal(url.searchParams.get('pageSize'), '50');

        const anchor = Number(url.searchParams.get('anchorColumnId')) || undefined;
        const before = Number(url.searchParams.get('beforeColumnId')) || undefined;

        assert.equal(Boolean(anchor && before), false);

        assert.equal(
          url.searchParams.has('cursor'),
          false,
          'The complete two-header fixture has no continuation',
        );

        const start = before ? Math.max(0, before - 1 - 50) : anchor ? anchor - 1 : 0;
        const end = before ? before - 1 : undefined;

        return route.fulfill({
          json: {
            items: headers.slice(start, end),
            nextCursor: null,
            totalCount: headers.length,
            collectionVersion: 'one',
            boardColumnCounts: { matchedTaskCount: rows.length },
            isAnchoredWindow: Boolean(anchor || before),
          },
        });
      }

      assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');
      assert.equal(url.searchParams.get('pageSize'), '50');
      assert.equal(url.searchParams.get('boardId'), '22');

      if (url.searchParams.get('effectiveColumnId') !== '1')
        return route.fulfill({
          json: {
            items: [],
            nextCursor: null,
            totalCount: 0,
            collectionVersion: 'one',
          },
        });

      reads++;

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorTaskId'));
      const before = Number(url.searchParams.get('beforeTaskId'));

      readHistory.push({
        read: reads,
        hasCursor: Boolean(cursor),
        anchor: anchor || null,
        before: before || null,
      });

      assert.equal(Boolean(anchor && before), false);

      if (before) {
        beforeReads++;

        if (before === 51 && heldUpwardResponse) {
          heldUpwardResponse.requested = true;
          await heldUpwardResponse.promise;
        }

        if (rapidReverse) await new Promise((resolve) => setTimeout(resolve, 80));

        const end = rows.findIndex((row) => row.id === before);
        const start = Math.max(0, end - 50);

        return route.fulfill({
          json: {
            items: rows.slice(start, end),
            nextCursor: start ? `previous-${++serial}` : null,
            totalCount: rows.length,
            collectionVersion: 'one',
            isAnchoredWindow: true,
          },
        });
      }

      let offset = anchor ? rows.findIndex((row) => row.id === anchor) : 0;

      if (cursor) {
        const issued = cursors.get(cursor);

        assert.ok(issued, 'Only issued cursors may continue');
        assert.equal(issued.anchor, anchor, 'Issued cursor keeps its original anchor binding');

        offset = issued.offset;
      }

      assert.ok(offset >= 0);

      const nextCursor = offset + 50 < rows.length ? `opaque-${++serial}` : null;

      if (nextCursor) cursors.set(nextCursor, { offset: offset + 50, anchor });

      return route.fulfill({
        json: {
          items: rows.slice(offset, offset + 50),
          nextCursor,
          totalCount: rows.length,
          collectionVersion: 'one',
          isAnchoredWindow: Boolean(anchor),
        },
      });
    });

    page.on('pageerror', (error) => errors.push(error.message));

    const cdp = await context.newCDPSession(page);

    if (cpuRate !== 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });

    await page.goto(`${origin}/fixture?theme=${width < 500 ? 'dark' : 'light'}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const column = page.getByTestId('kanban-column-Open');
    const scroll = column.locator('.kanban-column-scroll');

    await page.getByTestId('kanban-card-1').waitFor();
    await keyboardScrollFocusTraversal(page, scroll, () => reads);
    await farWindowKeyboardPickup(page, scroll, () => reads);

    if (process.env.KANBAN_TEST_KEYBOARD_PICKUP === '1') {
      assert.deepEqual(errors, []);

      return;
    }

    await page.reload();
    await page.getByTestId('kanban-card-1').waitFor();
    await resizeAboveUpwardViewport(page, scroll);
    await page.reload();
    await page.getByTestId('kanban-card-1').waitFor();
    await naturalCardBoundaryTraversal(page, column, scroll, () => reads, readHistory);
    // The added input control has its own traversal. Both original complete
    // forward/backward cycles still start at the first canonical task page.
    await page.reload();
    await page.getByTestId('kanban-card-1').waitFor();
    await page.evaluate(() => {
      window.windowViolations = [];
      new MutationObserver(() => {
        const column = document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]');

        if (Number(column!.dataset.loadedCardCount) > 300)
          window.windowViolations.push('retained-bound');

        if (column!.querySelectorAll<HTMLElement>('[data-kanban-task-id]').length > 60)
          window.windowViolations.push('realized-bound');

        if (column!.textContent.includes('Showing cards from your previous position'))
          window.windowViolations.push('reset-notice');
      }).observe(document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]')!, {
        subtree: true,
        attributes: true,
        childList: true,
      });
    });

    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage');

      return (await cdp.send('Runtime.getHeapUsage')).usedSize;
    };

    const sampled: number[] = [];

    for (let cycle = 0; cycle < 2; cycle++) {
      let gestures = 0;

      while (
        await page.getByRole('button', { name: 'Continue loading Open cards', exact: true }).count()
      ) {
        assert.ok(++gestures < 40, 'Forward UI traversal must finish');

        const continuation = page.getByRole('button', {
          name: 'Continue loading Open cards',
          exact: true,
        });

        await continuation.scrollIntoViewIfNeeded();
        await continuation.focus();
        await page.waitForTimeout(130);

        const bookmark = await capture(scroll);
        const before = reads;

        await continuation.press('Enter');
        await waitRead(page, () => reads, before);

        assert.ok(Number(await column.getAttribute('data-loaded-card-count')) <= 300);

        await retainedBookmark(page, scroll, bookmark);
      }

      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.getByTestId('kanban-card-1000').waitFor();
      rapidReverse = true;
      await rapidWheelReverse(page, scroll, cycle === 0 ? -480 : -2400);
      rapidReverse = false;
      gestures = 0;

      while (
        await page
          .getByRole('button', { name: 'Continue loading earlier Open cards', exact: true })
          .count()
      ) {
        assert.ok(++gestures < 30, 'Backward UI traversal must finish');

        const continuation = page.getByRole('button', {
          name: 'Continue loading earlier Open cards',
          exact: true,
        });

        await continuation.scrollIntoViewIfNeeded();
        await continuation.focus();
        await page.waitForTimeout(130);

        const bookmark = await capture(scroll);
        const before = reads;

        await continuation.press('Enter');
        await waitRead(page, () => reads, before);
        await retainedBookmark(page, scroll, bookmark);
      }

      await scroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.getByTestId('kanban-card-1').waitFor();
      sampled.push(await heap());
    }

    assert.ok(
      beforeReads > 20,
      'Both cycles use canonical preceding reads, not hidden beginning resets',
    );

    assert.deepEqual(await page.evaluate(() => window.windowViolations), []);
    assert.equal(await page.getByRole('button', { name: /^Back to beginning/ }).count(), 0);

    assert.ok(
      sampled[1] - sampled[0] < 5 * 1024 * 1024,
      `Retained heap did not plateau across repeated traversal: ${sampled}`,
    );

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    assert.deepEqual(errors, []);

    for (const arm of ['while-held', 'after-publication']) {
      heldUpwardResponse = responseHold();

      try {
        await heldTenPageUpward(
          page,
          column,
          scroll,
          () => reads,
          readHistory,
          heldUpwardResponse,
          arm,
        );
      } finally {
        heldUpwardResponse!.release!();
        heldUpwardResponse = null;
      }
    }

    assert.deepEqual(errors, []);

    console.log(
      `Bounded board ${width}px: ${reads} reads, ${beforeReads} preceding reads, two 1,000-card forward/backward cycles, <=300 retained/60 realized, task/offset restoration; collected JS heap ${sampled.join(' -> ')} bytes.`,
    );

    async function resizeAboveUpwardViewport(page: Page, scroll: Locator) {
      await scroll.evaluate((element) => {
        element.scrollTop = element.clientHeight * 3;
      });
      await page.waitForTimeout(130);
      await scroll.hover();
      let resizedTaskId: number | undefined;

      for (const padding of [96, 0]) {
        const beforeWheel = await scroll.evaluate((element) => element.scrollTop);

        await page.mouse.wheel(0, -120);
        await page.waitForFunction((previous) => {
          const panel = document.querySelector<HTMLElement>('.kanban-column-scroll');

          return Boolean(panel && panel.scrollTop < previous);
        }, beforeWheel);

        const bookmark = await capture(scroll);
        const resized = await scroll.evaluate((element, requestedId) => {
          const top = element.getBoundingClientRect().top;
          const row = [...element.querySelectorAll<HTMLElement>('.kanban-virtual-row')].find(
            (candidate) => {
              const card = candidate.querySelector<HTMLElement>('[data-kanban-task-id]');

              return requestedId === undefined
                ? candidate.getBoundingClientRect().bottom < top - 160
                : Number(card?.dataset.kanbanTaskId) === requestedId;
            },
          );

          return row && row.getBoundingClientRect().bottom < top
            ? Number(row.querySelector<HTMLElement>('[data-kanban-task-id]')!.dataset.kanbanTaskId)
            : undefined;
        }, resizedTaskId);

        assert.ok(resized, 'The resize fixture keeps its measured row fully above the viewport');
        resizedTaskId = resized;
        await scroll.locator(`.kanban-virtual-row:has([data-kanban-task-id="${resized}"])`).evaluate(
          (row, extra) => { row.style.paddingBottom = `${extra}px`; },
          padding,
        );
        await page.evaluate(() => new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => resolve());
            });
          });
        }));

        const after = await capture(scroll);

        assert.equal(
          after?.id,
          bookmark?.id,
          'A delayed height change above an upward viewport preserves the visible task',
        );
        assert.ok(
          after && bookmark && Math.abs(after.offset - bookmark.offset) <= 6,
          'A delayed height change preserves the visible task offset during upward input',
        );
      }
    }

    async function keyboardScrollFocusTraversal(page: Page, scroll: Locator, reads: () => number) {
      const card = page.getByTestId('kanban-card-1');

      await card.focus();

      const before = reads();

      await page.keyboard.press('End');

      assert.equal(
        await scroll.evaluate((element: Element | null) => document.activeElement === element),
        true,
        'End transfers outer-card focus to the stable scroll pane before virtualization',
      );

      await waitRead(page, reads, before);

      assert.equal(
        await card.count(),
        0,
        'The original focused card is genuinely virtualized away',
      );
      assert.equal(await scroll.getAttribute('role'), 'region');
      assert.equal(await scroll.getAttribute('aria-label'), 'Open cards');
      assert.equal(await scroll.getAttribute('tabindex'), '0');

      assert.equal(
        await scroll.evaluate((element: Element | null) => document.activeElement === element),
        true,
        'Page settlement cannot abandon the keyboard owner on BODY',
      );

      await page.keyboard.press('Home');
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLElement>(
            '[data-testid="kanban-column-Open"] .kanban-column-scroll',
          )?.scrollTop === 0,
      );
      await card.waitFor();

      assert.equal(
        (await capture(scroll))?.id,
        1,
        'Home returns naturally after End without assigning scrollTop or refocusing a card',
      );

      for (const key of ['PageDown', 'PageUp']) {
        await card.focus();
        await page.keyboard.press(key);

        assert.equal(
          await scroll.evaluate((element: Element | null) => document.activeElement === element),
          true,
          `${key} keeps the stable native scroll region as keyboard owner`,
        );

        await page.waitForTimeout(250);
        await page.keyboard.press('Home');
        await page.waitForFunction(
          () =>
            document.querySelector<HTMLElement>(
              '[data-testid="kanban-column-Open"] .kanban-column-scroll',
            )?.scrollTop === 0,
        );
        await card.waitFor();
      }
    }

    async function farWindowKeyboardPickup(page: Page, scroll: Locator, reads: () => number) {
      const before = reads();

      await page.keyboard.press('End');
      await waitRead(page, reads, before);

      const bookmark = await capture(scroll);

      assert.ok(bookmark, 'Natural End exposes a real visible far-window card');

      const taskId = bookmark.id;
      const source = page.getByTestId(`kanban-card-${taskId}`);

      await source.waitFor();
      await source.focus();

      const beforePickup = await pickupGeometry(page, taskId);

      assert.ok(
        beforePickup.activeIndex! >= 50,
        'Keyboard pickup starts beyond the first rendered page',
      );

      await page.keyboard.press('Space');

      let observation!: {
        taskId: number;
        sourcePresent: boolean;
        focusedTaskId: string | null;
        focusedTag: string | null;
        beforePickup?: Awaited<ReturnType<typeof pickupGeometry>>;
        afterPickup?: Awaited<ReturnType<typeof pickupGeometry>>;
      };

      try {
        await page.waitForFunction(() =>
          document
            .querySelector<HTMLElement>('.kanban-drag-overlay')
            ?.hasAttribute('data-dnd-dragging'),
        );
        await page.waitForTimeout(500);
        observation = await page.evaluate(
          (taskId) => ({
            taskId,
            sourcePresent: Boolean(
              document.querySelector<HTMLElement>(`[data-testid="kanban-card-${taskId}"]`),
            ),
            focusedTaskId:
              document.activeElement
                ?.closest<HTMLElement>('[data-kanban-task-id]')
                ?.getAttribute('data-kanban-task-id') ?? null,
            focusedTag: document.activeElement?.tagName ?? null,
          }),
          taskId,
        );
        observation.beforePickup = beforePickup;
        observation.afterPickup = await pickupGeometry(page, taskId);
      } finally {
        await page.keyboard.press('Escape');
        await page.waitForFunction(
          () => !document.querySelector<HTMLElement>('.kanban-drag-overlay')?.textContent.trim(),
        );
      }

      console.log('Far-window keyboard pickup', JSON.stringify(observation));

      assert.equal(
        observation.sourcePresent,
        true,
        'Keyboard pickup keeps the far-window source mounted',
      );

      assert.equal(
        observation.focusedTaskId,
        String(taskId),
        'Keyboard pickup keeps focus on the real far-window source',
      );

      assert.equal(
        await scroll.evaluate((element) => element.contains(document.activeElement)),
        true,
        'Keyboard cancellation cannot abandon column ownership on BODY',
      );
    }

    async function pickupGeometry(page: Page, taskId: number) {
      return page.evaluate((taskId) => {
        const column = document.querySelector<HTMLElement>('[data-testid="kanban-column-Open"]');
        const scroller = column!.querySelector<HTMLElement>('.kanban-column-scroll');
        const source = column!.querySelector<HTMLElement>(`[data-testid="kanban-card-${taskId}"]`);
        const rows = [...column!.querySelectorAll<HTMLElement>('.kanban-virtual-row')];
        const indices = rows.map((row) => Number(row.dataset.index));
        const ids = rows.map((row) =>
          Number(row.querySelector<HTMLElement>('[data-kanban-task-id]')?.dataset.kanbanTaskId),
        );

        return {
          scrollTop: scroller!.scrollTop,
          scrollHeight: scroller!.scrollHeight,
          clientHeight: scroller!.clientHeight,
          loadedCount: Number(column!.dataset.loadedCardCount),
          renderedCount: rows.length,
          firstIndex: indices[0] ?? null,
          lastIndex: indices.at(-1) ?? null,
          firstId: ids[0] ?? null,
          lastId: ids.at(-1) ?? null,
          activeIndex: source
            ? Number(source.closest<HTMLElement>('.kanban-virtual-row')!.dataset.index)
            : null,
          sourceHeight: source?.getBoundingClientRect().height ?? null,
          windowTransform:
            column!.querySelector<HTMLElement>('.kanban-virtual-window')?.style.transform ?? null,
        };
      }, taskId);
    }

    async function naturalCardBoundaryTraversal(
      page: Page,
      column: Locator,
      scroll: Locator,
      reads: () => number,
      readHistory: {
        read: number;
        hasCursor: boolean;
        anchor: number | null;
        before: number | null;
      }[],
    ) {
      const continuation = page.getByRole('button', {
        name: 'Continue loading Open cards',
        exact: true,
      });

      // Use the existing explicit action for setup, including the first eviction.
      // The diagnostic input itself never assigns scroll position or virtual state.
      for (let turn = 0; turn < 6; turn++) {
        await continuation.scrollIntoViewIfNeeded();
        await continuation.focus();
        await page.waitForTimeout(130);

        const bookmark = await capture(scroll);
        const before = reads();

        await continuation.press('Enter');
        await waitRead(page, reads, before);
        await retainedBookmark(page, scroll, bookmark);

        assert.ok(Number(await column.getAttribute('data-loaded-card-count')) <= 300);
      }

      assert.equal(Number(await column.getAttribute('data-loaded-card-count')), 300);
      assert.ok((await column.locator('[data-kanban-task-id]').count()) <= 60);

      const visibleTaskId = await scroll.evaluate((element) => {
        const viewport = element.getBoundingClientRect();

        return (
          [
            ...element.querySelectorAll<HTMLElement>(
              'div.kanban-card[role="button"][data-kanban-task-id]',
            ),
          ]
            .filter((card) => {
              const bounds = card.getBoundingClientRect();

              return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
            })
            .at(-1)?.dataset.kanbanTaskId ?? null
        );
      });

      assert.ok(visibleTaskId, 'The natural control starts from an actually visible real card');

      const card = page.getByTestId(`kanban-card-${visibleTaskId}`);

      await card.focus();

      assert.equal(
        await card.evaluate((element: Element | null) => document.activeElement === element),
        true,
      );

      const before = reads();

      await page.keyboard.press('End');

      try {
        await waitRead(page, reads, before);

        assert.ok(Number(await column.getAttribute('data-loaded-card-count')) <= 300);

        console.log(
          'Natural visible card End dispatched',
          JSON.stringify({ visibleTaskId, before, after: reads() }),
        );
      } catch (error) {
        await boundaryFailure(page, scroll, readHistory, 'natural-card-End');

        throw error;
      }

      await enabledFooterBoundaryControl(page, column, scroll, continuation, reads, readHistory);
    }

    function responseHold() {
      let release!: (value?: void) => void;
      const promise = new Promise((resolve) => {
        release = resolve;
      });

      return { requested: false, promise, release };
    }

    async function heldTenPageUpward(
      page: Page,
      _column: Locator,
      scroll: Locator,
      reads: () => number,
      readHistory: {
        read: number;
        hasCursor: boolean;
        anchor: number | null;
        before: number | null;
      }[],
      hold: ReturnType<typeof responseHold>,
      arm: string,
    ) {
      await page.reload();
      await page.getByTestId('kanban-card-1').waitFor();

      const continuation = page.getByRole('button', {
        name: 'Continue loading Open cards',
        exact: true,
      });

      let setup = 0;

      while (await continuation.count()) {
        assert.ok(
          ++setup < 40,
          'Held response setup retains the original finite forward traversal',
        );

        await continuation.scrollIntoViewIfNeeded();
        await continuation.focus();
        await page.waitForTimeout(130);

        const before = reads();

        await continuation.press('Enter');
        await waitRead(page, reads, before);
      }

      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.getByTestId('kanban-card-1000').waitFor();

      const box = await scroll.boundingBox();

      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await startHeldFrameTrace(scroll, arm);

      const delta = -10 * (await scroll.evaluate((element) => element.clientHeight));

      for (let gesture = 0; gesture < 100 && !hold.requested; gesture++) {
        await page.mouse.wheel(0, delta);
        await page.waitForTimeout(20);
      }

      assert.equal(hold.requested, true, 'The canonical beforeTaskId051 response is actually held');

      const earlier = scroll.locator('[data-scroll-continuation="earlier Open cards"]');

      await expect(earlier).toHaveAttribute('aria-busy', 'true');

      if (arm === 'while-held') {
        const inputStart = await page.evaluate(() => window.heldUpwardTrace.length);

        await page.mouse.wheel(0, delta);
        await page.waitForFunction(
          (start) =>
            window.heldUpwardTrace
              .slice(start)
              .some((row) => row.phase === 'wheel' && row.trusted && row.delta! < 0 && row.held),
          inputStart,
        );
        await page.evaluate(() => window.recordHeldUpwardPhase('response-release'));
        hold.release();
      } else {
        await page.evaluate(() => window.recordHeldUpwardPhase('response-release'));
        hold.release();

        // Observe publication through the actual continuation UI, not a private
        // listener name or a patch of EventTarget.prototype.
        await expect(
          scroll.locator('[data-scroll-continuation="earlier Open cards"][aria-busy="true"]'),
        ).toHaveCount(0);

        await page.mouse.wheel(0, delta);
      }

      for (let gesture = 0; gesture < 100 && (await capture(scroll))?.id !== 1; gesture++) {
        await page.mouse.wheel(0, delta);
        await page.waitForTimeout(20);
      }

      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLElement>(
            '[data-testid="kanban-column-Open"] [aria-busy="true"]',
          ),
      );
      await page.waitForTimeout(250);

      const trace = await page.evaluate(() => {
        window.heldUpwardActive = false;

        return window.heldUpwardTrace;
      });

      // Painted real-card identity, not raw scrollTop, is the direction authority:
      // a prepended prefix may increase scrollTop while preserving ID and pixel.
      const frames = trace.filter((row) => row.phase === 'frame' && row.id !== null);

      const reversals = frames.flatMap((row, index: number) =>
        index && row.id! > frames[index - 1].id! + 2
          ? [{ before: frames[index - 1], after: row }]
          : [],
      );

      const prefixPreservations = frames.flatMap((row, index: number) =>
        index &&
        row.top > frames[index - 1].top &&
        row.id === frames[index - 1].id &&
        Math.abs(row.offset! - frames[index - 1].offset!) <= 2
          ? [{ before: frames[index - 1], after: row }]
          : [],
      );

      console.log(
        'Held ten-page upward trace',
        JSON.stringify({
          arm,
          frameCount: frames.length,
          trace: trace.slice(-40),
          reversals: reversals.slice(0, 8),
          prefixPreservations: prefixPreservations.slice(-4),
          reads: readHistory.slice(-12),
        }),
      );

      assert.ok(
        frames.length > 0 &&
          trace.some((row) => row.phase === 'wheel' && row.trusted && row.delta! < 0),
      );

      assert.deepEqual(
        reversals,
        [],
        'Genuine upward-only input cannot transiently reverse from051 toward064/later cards',
      );

      const settled = await capture(scroll);

      assert.equal(
        settled?.id,
        1,
        'Held upward traversal fully settles at canonical beginning without reset',
      );

      assert.ok(
        Math.abs(settled.offset) <= 6,
        'Latest settled real-ID/pixel anchor remains at the beginning',
      );

      assert.equal(await scroll.evaluate((element) => element.scrollTop), 0);

      assert.ok(
        trace.every(
          (row: { loaded: number; realized: number }) => row.loaded <= 300 && row.realized <= 60,
        ),
        'Original retained/realized bounds remain true on every sampled frame',
      );
    }

    async function startHeldFrameTrace(scroll: Locator, arm: string) {
      await scroll.evaluate((element, mode) => {
        window.heldUpwardTrace = [];
        window.heldUpwardActive = true;

        const record = (phase: string, event?: WheelEvent) => {
          const bounds = element.getBoundingClientRect();
          const cards = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')];

          const row = cards.find((card) => {
            const cardBounds = card.getBoundingClientRect();

            return cardBounds.bottom > bounds.top && cardBounds.top < bounds.bottom;
          });

          window.heldUpwardTrace.push({
            phase,
            at: performance.now(),
            arm: mode,
            id: row ? Number(row.dataset.kanbanTaskId) : null,
            offset: row ? row.getBoundingClientRect().top - bounds.top : null,
            top: element.scrollTop,
            height: element.scrollHeight,
            loaded: Number(
              element.closest<HTMLElement>('[data-loaded-card-count]')!.dataset.loadedCardCount,
            ),
            realized: cards.length,
            held: Boolean(
              element.querySelector<HTMLElement>(
                '[data-scroll-continuation="earlier Open cards"][aria-busy="true"]',
              ),
            ),
            delta: event?.deltaY ?? null,
            trusted: event?.isTrusted ?? null,
          });

          if (window.heldUpwardTrace.length > 2000)
            throw new Error('Held frame trace exceeded its finite bound');
        };

        const wheel: EventListener = (event) => record('wheel', event as WheelEvent);
        const nativeScroll = () => record('scroll');

        window.recordHeldUpwardPhase = (phase: string) => record(phase);
        element.addEventListener('wheel', wheel, { passive: true });
        element.addEventListener('scroll', nativeScroll, { passive: true });

        const frame = () => {
          if (!window.heldUpwardActive) {
            element.removeEventListener('wheel', wheel);
            element.removeEventListener('scroll', nativeScroll);

            return;
          }

          record('frame');
          requestAnimationFrame(frame);
        };

        requestAnimationFrame(frame);
      }, arm);
    }

    async function enabledFooterBoundaryControl(
      page: Page,
      column: Locator,
      scroll: Locator,
      continuation: Locator,
      reads: () => number,
      readHistory: {
        read: number;
        hasCursor: boolean;
        anchor: number | null;
        before: number | null;
      }[],
    ) {
      const geometry = () =>
        scroll.evaluate((element) => {
          const viewport = element.getBoundingClientRect();
          const sentinel = element
            .querySelector<HTMLElement>('[data-scroll-continuation="Open cards"]')!
            .getBoundingClientRect();

          return {
            scrollTop: element.scrollTop,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
            loaded: Number(
              element.closest<HTMLElement>('[data-loaded-card-count]')!.dataset.loadedCardCount,
            ),
            sentinelTop: sentinel.top - viewport.top,
            sentinelBottom: sentinel.bottom - viewport.top,
          };
        });

      const preReveal = await geometry();
      const beforeReveal = reads();

      await continuation.scrollIntoViewIfNeeded();
      await continuation.focus();
      await page.waitForTimeout(130);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );

      if (reads() > beforeReveal) await waitRead(page, reads, beforeReveal);
      else
        await page.waitForFunction(
          () =>
            !document.querySelector<HTMLElement>(
              '[data-testid="kanban-column-Open"] [aria-busy="true"]',
            ),
        );

      const preClick = await geometry();

      console.log(
        'Separate footer reveal before click',
        JSON.stringify({
          preReveal,
          preClick,
          before: beforeReveal,
          after: reads(),
          revealDispatched: reads() > beforeReveal,
        }),
      );

      assert.equal(
        await continuation.isEnabled(),
        true,
        'The separate explicit footer action is enabled',
      );

      assert.equal(await continuation.getAttribute('aria-disabled'), 'false');

      // Capture only after intentional reveal/focus movement has settled.
      const bookmark = await capture(scroll);
      const beforeClick = reads();

      await continuation.click();

      try {
        await waitRead(page, reads, beforeClick);
        await retainedBookmark(page, scroll, bookmark);

        assert.ok(Number(await column.getAttribute('data-loaded-card-count')) <= 300);
        assert.ok((await column.locator('[data-kanban-task-id]').count()) <= 60);

        console.log(
          'Separate enabled footer click dispatched',
          JSON.stringify({ before: beforeClick, after: reads() }),
        );
      } catch (error) {
        await boundaryFailure(page, scroll, readHistory, 'accessible-footer');

        throw error;
      }
    }

    async function boundaryFailure(
      page: Page,
      scroll: Locator,
      readHistory: {
        read: number;
        hasCursor: boolean;
        anchor: number | null;
        before: number | null;
      }[],
      phase: string,
    ) {
      const geometry = await scroll.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const cards = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')];
        const anchor = cards.find((card) => card.getBoundingClientRect().bottom > bounds.top);
        const focused = document.activeElement?.closest<HTMLElement>('[data-kanban-task-id]');

        return {
          loaded: Number(
            element.closest<HTMLElement>('[data-loaded-card-count]')!.dataset.loadedCardCount,
          ),
          scrollTop: element.scrollTop,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          bookmarkId: anchor ? Number(anchor.dataset.kanbanTaskId) : null,
          bookmarkIndex: anchor
            ? Number(anchor.closest<HTMLElement>('[data-index]')!.dataset.index)
            : null,
          focusedTaskId: focused ? Number(focused.dataset.kanbanTaskId) : null,
          busy: Boolean(element.querySelector<HTMLElement>('[aria-busy="true"]')),
          renderedIds: cards.map((card) => Number(card.dataset.kanbanTaskId)),
        };
      });

      console.log(
        'Canonical task-boundary failure',
        JSON.stringify({
          phase,
          geometry,
          reads: readHistory.slice(-12),
          timeline: await page.evaluate(() => window.boardBoundaryTimeline ?? []),
          alerts: await page.getByRole('alert').allTextContents(),
        }),
      );
    }

    async function waitRead(page: Page, reads: () => number, before: number) {
      const deadline = Date.now() + 5000;

      while (reads() <= before && Date.now() < deadline) await page.waitForTimeout(10);

      assert.ok(reads() > before, 'A deliberate gesture dispatches one read');

      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLElement>(
            '[data-testid="kanban-column-Open"] [aria-busy="true"]',
          ),
      );
      // Allow the explicitly bounded six-frame dynamic-measurement restoration to settle.
      await page.waitForTimeout(130);
    }

    async function capture(scroll: Locator) {
      return scroll.evaluate((element) => {
        const top = element.getBoundingClientRect().top;
        const row = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].find(
          (card) => card.getBoundingClientRect().bottom > top,
        );

        return row
          ? { id: Number(row.dataset.kanbanTaskId), offset: row.getBoundingClientRect().top - top }
          : null;
      });
    }

    async function retainedBookmark(
      page: Page,
      scroll: Locator,
      bookmark: { id: number; offset: number } | null,
    ) {
      if (!bookmark) return;

      const row = await page
        .getByTestId(`kanban-card-${bookmark.id}`)
        .boundingBox({ timeout: 1000 })
        .catch(() => null);

      const viewport = await scroll.boundingBox();

      if (!row || Math.abs(row.y - viewport!.y - bookmark.offset) > 6) {
        console.log(
          'Bounded viewport diagnostic',
          JSON.stringify({
            bookmark,
            viewport,
            geometry: await scroll.evaluate((element) => ({
              top: element.scrollTop,
              height: element.scrollHeight,
              client: element.clientHeight,
              loaded: element.closest<HTMLElement>('[data-loaded-card-count]')!.dataset
                .loadedCardCount,
              rows: [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].map(
                (card) => ({
                  id: card.dataset.kanbanTaskId,
                  index: card.closest<HTMLElement>('[data-index]')!.dataset.index,
                  top: card.getBoundingClientRect().top,
                }),
              ),
              virtual: element
                .querySelector<HTMLElement>('.kanban-virtual-window')
                ?.getAttribute('style'),
            })),
          }),
        );
      }

      assert.ok(
        row && Math.abs(row.y - viewport!.y - bookmark.offset) <= 6,
        `Visible task ${bookmark.id} moved from offset ${bookmark.offset} to ${row ? row.y - viewport!.y : 'unmounted'}`,
      );
    }

    async function rapidWheelReverse(page: Page, scroll: Locator, wheelDelta: number) {
      const box = await scroll.boundingBox();

      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await scroll.evaluate((element) => {
        window.rapidScrollSamples = [];
        window.rapidScrollGeometry = [];
        window.rapidScrollReversalGeometry = [];
        window.rapidScrollActive = true;

        const sample = () => {
          if (!window.rapidScrollActive) return;

          const top = element.getBoundingClientRect().top;
          const row = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].find(
            (card) => card.getBoundingClientRect().bottom > top,
          );

          if (row) {
            const id = Number(row.dataset.kanbanTaskId);

            window.rapidScrollSamples.push(id);
            window.rapidScrollGeometry.push({
              id,
              frame: window.rapidScrollSamples.length - 1,
              top: element.scrollTop,
              height: element.scrollHeight,
              offset: row.getBoundingClientRect().top - top,
              transform:
                element.querySelector<HTMLElement>('.kanban-virtual-window')?.style.transform,
              first:
                element.querySelector<HTMLElement>('[data-kanban-task-id]')?.dataset.kanbanTaskId,
              loadingPrevious: element
                .querySelector<HTMLElement>('[data-scroll-continuation="earlier Open cards"]')
                ?.getAttribute('aria-busy'),
            });

            if (window.rapidScrollGeometry.length > 40) window.rapidScrollGeometry.shift();

            if (window.rapidScrollSamples.length > 1 && id > window.rapidScrollSamples.at(-2)! + 2)
              window.rapidScrollReversalGeometry = [...window.rapidScrollGeometry];
          }

          requestAnimationFrame(sample);
        };

        requestAnimationFrame(sample);
      });

      for (let gesture = 0; gesture < 600; gesture++) {
        await page.mouse.wheel(0, wheelDelta);
        await page.waitForTimeout(wheelDelta === -480 ? 12 : 0);

        const bookmark = await capture(scroll);

        if (bookmark?.id === 1) break;
      }

      await page.waitForTimeout(250);

      const samples = await page.evaluate(() => {
        window.rapidScrollActive = false;

        return window.rapidScrollSamples;
      });

      const reversals = samples.flatMap((id: number, index: number) =>
        index && id > samples[index - 1] + 2
          ? [{ before: samples[index - 1], after: id, frame: index }]
          : [],
      );

      console.log(
        'Rapid reverse diagnostic',
        JSON.stringify({
          first: samples[0],
          last: samples.at(-1),
          reversals: reversals.slice(0, 12),
        }),
      );

      if (reversals.length)
        console.log(
          'Rapid reverse geometry',
          JSON.stringify(await page.evaluate(() => window.rapidScrollReversalGeometry)),
        );

      assert.equal(
        (await capture(scroll))?.id,
        1,
        'Rapid reverse wheel traversal reaches the first card without a reset',
      );

      assert.deepEqual(
        reversals,
        [],
        `Upward wheel input must not snap back toward later cards: ${JSON.stringify(reversals.slice(0, 8))}`,
      );

      console.log(
        `Rapid upward wheel ${wheelDelta}px: ${samples.length} sampled frames, delayed preceding reads, no backward progress reversal.`,
      );
    }
  });
}

declare global {
  interface Window {
    boardBoundaryTimeline: {
      phase: string;
      key: string | null;
      at: number;
      targetTag: string | null;
      targetControl: string | null;
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
      loaded: number;
      sentinelTop: number | null;
      sentinelBottom: number | null;
      busy: boolean;
    }[];
    windowViolations: string[];
    heldUpwardActive: boolean;
    heldUpwardTrace: {
      phase: string;
      at: number;
      arm: string;
      id: number | null;
      offset: number | null;
      top: number;
      height: number;
      loaded: number;
      realized: number;
      held: boolean;
      delta: number | null;
      trusted: boolean | null;
    }[];
    recordHeldUpwardPhase: (phase: string) => void;
    rapidScrollSamples: number[];
    rapidScrollGeometry: {
      id: number;
      frame: number;
      top: number;
      height: number;
      offset: number;
      transform: string | undefined;
      first: string | undefined;
      loadingPrevious: string | null | undefined;
    }[];
    rapidScrollReversalGeometry: Window['rapidScrollGeometry'];
    rapidScrollActive: boolean;
  }
}

declare global {
  interface Window {
    recordHeldUpwardPhase: (phase: string) => void;
  }
}
