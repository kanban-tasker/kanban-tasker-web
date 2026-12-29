import assert from 'node:assert/strict';
import { test, type Page } from '../../support/playwright';

for (const width of [1280, 390]) {
  for (const populated of [true, false]) {
    test(`board viewport budget @scale (${width} / ${populated})`, async ({
      context,
      page,
      vite,
      origin,
    }) => {
      test.setTimeout(900_000);

      const html = await vite.transformIndexHtml(
        '/',
        '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
      );

      await page.setViewportSize({ width, height: 900 });

      await context.addInitScript((origin) => {
        window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };

        const lifetimes = new Set();
        const tokens = new WeakMap();
        const windows = new WeakMap();
        let serial = 0;

        const observation = (window.viewportBudgetAdmission = {
          requests: [] as { id: number; lifetime: string; admitted: boolean }[],
          admittedLifetimes: 0,
        });

        const sample = () => {
          const scroller = document.querySelector<HTMLElement>('.kanban-board');

          if (!scroller) return;

          const bounds = scroller.getBoundingClientRect();
          const rows = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-column-id]')];

          rows.forEach((node) => {
            if (!tokens.has(node)) tokens.set(node, ++serial);

            const loaded = Number(node.dataset.loadedCardCount) > 0;
            const previous = windows.get(node);

            windows.set(node, {
              epoch: (previous?.epoch ?? 1) + (previous?.loaded && !loaded ? 1 : 0),
              loaded,
            });
          });
          rows.forEach((row, index) => {
            const box = row.getBoundingClientRect();

            if (box.right <= bounds.left || box.left >= bounds.right) return;

            rows.slice(Math.max(0, index - 1), index + 2).forEach((node) => {
              lifetimes.add(
                `${node.dataset.kanbanColumnId}:${tokens.get(node)}:${windows.get(node).epoch}`,
              );
            });
          });
          observation.admittedLifetimes = lifetimes.size;
        };

        new MutationObserver(sample).observe(document, { childList: true, subtree: true });
        document.addEventListener('scroll', sample, true);
        document.addEventListener('focusin', sample, true);
        window.addEventListener('resize', sample);

        const fetch = window.fetch.bind(window);

        window.fetch = (...args) => {
          const url = new URL(args[0] instanceof Request ? args[0].url : String(args[0]), origin);

          if (url.pathname.endsWith('/tasks')) {
            sample();

            const id = Number(url.searchParams.get('effectiveColumnId'));
            const node = document.querySelector<HTMLElement>(`[data-kanban-column-id="${id}"]`);
            const lifetime = `${id}:${node ? tokens.get(node) : undefined}:${node ? windows.get(node).epoch : undefined}`;

            observation.requests.push({ id, lifetime, admitted: lifetimes.has(lifetime) });
          }

          return fetch(...args);
        };
      }, origin);

      const headers = Array.from({ length: 1000 }, (_, index) => ({
        id: index + 1,
        boardId: 22,
        name: `Column ${index + 1}`,
        groupKey: '',
        position: index,
        maxTaskLimit: 0,
        width: 320,
        colorHex: '',
        isArchive: false,
        isCompleted: false,
        isFuture: false,
        taskCount: populated ? 2 : 0,
        defaultCategory: 'Column 1',
      }));

      const counts = { headers: 0, tasks: 0, capabilities: 0, peak: 0 };
      const taskReads = new Map();
      const errors: string[] = [];
      const cursors = new Map();
      const requestTimes: number[] = [];
      let active = 0;
      let serial = 0;

      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());

        if (url.origin !== origin) return route.abort();

        if (route.request().resourceType() === 'document')
          return route.fulfill({ contentType: 'text/html', body: html });

        if (!url.pathname.startsWith('/api/')) return route.continue();

        assert.equal(route.request().method(), 'GET');

        requestTimes.push(performance.now());

        if (url.pathname.endsWith('/paging/capabilities')) {
          counts.capabilities++;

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
        }

        if (url.pathname.endsWith('/effective-columns')) {
          counts.headers++;

          assert.equal(url.searchParams.get('pageSize'), '50');

          const cursor = url.searchParams.get('cursor');
          const anchor = Number(url.searchParams.get('anchorColumnId')) || undefined;
          const before = Number(url.searchParams.get('beforeColumnId')) || undefined;
          let start = anchor ? anchor - 1 : 0;
          const end = before ? before - 1 : undefined;

          if (before) start = Math.max(0, end! - 50);

          if (cursor) {
            const issued = cursors.get(cursor);

            assert.ok(issued);
            assert.equal(issued.anchor, anchor);

            start = issued.start;
          }

          const nextCursor = before
            ? start
              ? `before-${++serial}`
              : null
            : start + 50 < headers.length
              ? `after-${++serial}`
              : null;

          if (nextCursor && !before) cursors.set(nextCursor, { start: start + 50, anchor });

          return route.fulfill({
            json: {
              items: headers.slice(start, end ?? start + 50),
              nextCursor,
              collectionVersion: 'v1',
              totalCount: headers.length,
              boardColumnCounts: { matchedTaskCount: populated ? 2000 : 0 },
              isAnchoredWindow: Boolean(anchor || before),
            },
          });
        }

        assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');
        assert.equal(url.searchParams.get('pageSize'), '50');

        const id = Number(url.searchParams.get('effectiveColumnId'));

        assert.ok(id > 0 && id <= 1000);

        counts.tasks++;
        taskReads.set(id, (taskReads.get(id) ?? 0) + 1);
        active++;
        counts.peak = Math.max(counts.peak, active);

        try {
          return await route.fulfill({ json: taskPage(url, populated) });
        } finally {
          active--;
        }
      });

      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForFunction(
        () => document.querySelectorAll<HTMLElement>('[data-kanban-column-id]').length === 50,
      );
      await settledVisible(page, populated);

      const cold = { ...counts };
      const coldIds = await admittedColumnIds(page);

      assert.equal(cold.headers, 1);
      assert.equal(cold.capabilities, 1);

      assert.equal(
        cold.tasks,
        populated ? coldIds.length : 0,
        'Exactly the measured columns and one neighbor are admitted',
      );

      assert.ok(coldIds.length < 10, JSON.stringify({ cold, coldIds }));

      if (!populated) assert.equal(cold.tasks, 0, 'Authorized empty headers need no task HTTP');

      if (populated) {
        const priorIds = new Set(taskReads.keys());

        await showColumn(page, 44);
        await settledVisible(page, true);

        const afterJump = counts.tasks;
        const expectedJump = (await admittedColumnIds(page)).filter((id) => !priorIds.has(id));

        assert.deepEqual(
          [...taskReads.keys()].filter((id) => !priorIds.has(id)),
          expectedJump,
          'A rapid jump admits exactly visible columns and one neighbor on each side',
        );

        assert.equal(
          afterJump - cold.tasks,
          expectedJump.length,
          'Each new admitted window has exactly one request',
        );

        await revisit(page, 1, taskReads, counts);
        await revisit(page, 44, taskReads, counts);
        await revisit(page, 45, taskReads, counts);

        const warmReads = counts.tasks;

        await showColumn(page, 44);
        await settledVisible(page, true);

        assert.equal(counts.tasks, warmReads, 'A warm revisit does not duplicate requests');
      }

      const seen = new Set();
      const traversalStarted = performance.now();

      const ids = async () => {
        const value = await page
          .locator('[data-kanban-column-id]')
          .evaluateAll((nodes) => nodes.map((node) => Number(node.dataset.kanbanColumnId)));

        assert.ok(value.length <= 100);

        value.forEach((id) => seen.add(id));

        return value;
      };

      let retained = await ids();

      for (let turn = 0; retained.at(-1)! < 1000; turn++) {
        assert.ok(turn < 80);

        const tail = retained.at(-1);

        await page.locator('.kanban-board').evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await continueLoading(page, 'columns');
        await page.waitForFunction(
          (tail) =>
            Number(
              [...document.querySelectorAll<HTMLElement>('[data-kanban-column-id]')].at(-1)?.dataset
                .kanbanColumnId,
            ) > tail!,
          tail,
        );
        await settledVisible(page, populated);
        retained = await ids();
      }

      assert.equal(seen.size, 1000);

      seen.clear();
      retained.forEach((id) => seen.add(id));

      for (let turn = 0; retained[0] > 1; turn++) {
        assert.ok(turn < 80);

        const head = retained[0];

        await page.locator('.kanban-board').evaluate((node) => {
          node.scrollLeft = 0;
        });
        await continueLoading(page, 'previous columns');
        await page.waitForFunction(
          (head) =>
            Number(
              document.querySelector<HTMLElement>('[data-kanban-column-id]')?.dataset
                .kanbanColumnId,
            ) < head,
          head,
        );
        await settledVisible(page, populated);
        retained = await ids();
      }

      assert.equal(seen.size, 1000);
      assert.ok(counts.headers < 60);

      const admission = await page.evaluate(() => window.viewportBudgetAdmission);

      assert.ok(
        admission.requests.every((request) => request.admitted),
        JSON.stringify(admission.requests.filter((request) => !request.admitted)),
      );

      const issuedLifetimes = admission.requests.map((request) => request.lifetime);

      assert.equal(
        new Set(issuedLifetimes).size,
        issuedLifetimes.length,
        'At most one GET per retained column window',
      );

      assert.ok(
        counts.tasks <= admission.admittedLifetimes,
        'Every task GET is bounded by a measured admitted lifetime',
      );

      if (!populated) assert.equal(counts.tasks, 0);

      assert.ok(counts.peak <= 4);

      assert.ok(
        [...taskReads.values()].every((count) => count <= 2),
        'This roundtrip admits at most two windows per column',
      );

      assert.deepEqual(errors, []);

      console.log(
        JSON.stringify({
          width,
          populated,
          cold,
          roundtrip: counts,
          distinctTaskColumns: taskReads.size,
          maxPerColumn: Math.max(0, ...taskReads.values()),
          admittedLifetimes: admission.admittedLifetimes,
          elapsedTraversalSeconds: (performance.now() - traversalStarted) / 1000,
          peakRequestBurst: {
            oneSecond: maximumBurst(requestTimes, 1000),
            tenSeconds: maximumBurst(requestTimes, 10000),
            oneMinute: maximumBurst(requestTimes, 60000),
          },
        }),
      );

      function maximumBurst(times: number[], interval: number) {
        let start = 0;
        let peak = 0;

        times.forEach((time: number, end: number) => {
          while (time - times[start] > interval) start++;

          peak = Math.max(peak, end - start + 1);
        });

        return peak;
      }

      async function showColumn(page: Page, id: number) {
        await page.locator(`[data-kanban-column-id="${id}"]`).evaluate((node) => {
          const scroller = node.closest<HTMLElement>('.kanban-board')!;

          scroller.scrollLeft +=
            node.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
        });
      }

      async function continueLoading(page: Page, label: string) {
        const control = page.getByRole('button', {
          name: `Continue loading ${label}`,
          exact: true,
        });

        await control.focus();
        await page.keyboard.press('Enter');
      }

      async function admittedColumnIds(page: Page) {
        return page.locator('.kanban-board').evaluate((scroller) => {
          const bounds = scroller.getBoundingClientRect();
          const rows = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-column-id]')];
          const admitted = new Set<number>();

          rows.forEach((row, index) => {
            const box = row.getBoundingClientRect();

            if (box.right <= bounds.left || box.left >= bounds.right) return;

            rows
              .slice(Math.max(0, index - 1), index + 2)
              .forEach((item) => admitted.add(Number(item.dataset.kanbanColumnId)));
          });

          return [...admitted];
        });
      }

      async function settledVisible(page: Page, populated: boolean) {
        await page.waitForFunction((populated) => {
          const scroller = document.querySelector<HTMLElement>('.kanban-board');

          if (!scroller) return false;

          const bounds = scroller.getBoundingClientRect();
          const rows = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-column-id]')];
          const admitted = new Set<HTMLElement>();

          rows.forEach((row, index) => {
            const box = row.getBoundingClientRect();

            if (box.right <= bounds.left || box.left >= bounds.right) return;

            rows.slice(Math.max(0, index - 1), index + 2).forEach((item) => admitted.add(item));
          });

          return (
            admitted.size > 0 &&
            [...admitted].every(
              (row) =>
                !row.textContent!.includes('Loading cards') &&
                !row.textContent!.includes('could not load') &&
                Number(row.dataset.loadedCardCount) === (populated ? 2 : 0),
            )
          );
        }, populated);
      }

      function taskPage(url: URL, populated: boolean) {
        assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');
        assert.equal(url.searchParams.get('boardId'), '22');
        assert.equal(url.searchParams.get('pageSize'), '50');
        assert.equal(url.searchParams.get('cursor'), null);

        const columnId = Number(url.searchParams.get('effectiveColumnId'));

        assert.ok(Number.isInteger(columnId) && columnId > 0 && columnId <= 1000);

        const anchor = taskBoundary(url, 'anchorTaskId');
        const before = taskBoundary(url, 'beforeTaskId');

        assert.ok(!(anchor && before));

        const rows = populated
          ? [1, 2].map((offset) => ({
              id: columnId * 10 + offset,
              boardId: 22,
              category: `Column ${columnId}`,
              title: `Card ${columnId}-${offset}`,
              positionKey: offset,
              descriptionPreview: '',
              colorKey: 'None',
              stepCount: 0,
              stepPreview: [],
            }))
          : [];

        const boundary = anchor ?? before;

        if (boundary)
          assert.ok(
            rows.some((row) => row.id === boundary),
            'Seek boundary belongs to this exact column',
          );

        return {
          items: rows.filter(
            (row) => (!anchor || row.id >= anchor) && (!before || row.id < before),
          ),
          totalCount: rows.length,
          nextCursor: null,
          collectionVersion: 'v1',
          isAnchoredWindow: Boolean(boundary),
        };
      }

      function taskBoundary(url: URL, name: string) {
        const raw = url.searchParams.get(name);

        if (raw === null) return undefined;

        assert.match(raw, /^[1-9][0-9]*$/);

        const id = Number(raw);

        assert.ok(Number.isSafeInteger(id));

        return id;
      }

      async function revisit(
        page: Page,
        target: number,
        reads: Map<number, number>,
        counts: { tasks: number },
      ) {
        const warm = new Set(
          await page
            .locator('[data-kanban-column-id]')
            .evaluateAll((nodes) =>
              nodes
                .filter((node) => Number(node.dataset.loadedCardCount) > 0)
                .map((node) => Number(node.dataset.kanbanColumnId)),
            ),
        );

        assert.ok(warm.size <= 8, 'Ordinary settled task cache has at most eight warm windows');

        const before = new Map(reads);
        const total = counts.tasks;

        await showColumn(page, target);
        await settledVisible(page, true);

        const admitted = await admittedColumnIds(page);
        const cold = admitted.filter((id) => !warm.has(id));

        for (const id of admitted) {
          assert.equal(
            reads.get(id)! - (before.get(id) ?? 0),
            warm.has(id) ? 0 : 1,
            `Column ${id} makes exactly one cold-window read, or zero while warm`,
          );
        }

        assert.equal(
          counts.tasks - total,
          cold.length,
          'No reads outside the newly admitted cold windows',
        );
      }
    });
  }
}

declare global {
  interface Window {
    viewportBudgetAdmission: {
      requests: { id: number; lifetime: string; admitted: boolean }[];
      admittedLifetimes: number;
    };
  }
}
