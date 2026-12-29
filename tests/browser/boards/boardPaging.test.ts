import assert from 'node:assert/strict';
import { test, type Browser, type Locator, type Page, type Route } from '../../support/playwright';

test('board paging @scale', async ({ browser, vite, origin }) => {
  test.setTimeout(900_000);

  const html = await vite.transformIndexHtml(
    '/board-fixture',
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
  );

  const step = (id: number) => ({
    id,
    taskId: 1,
    title: `Step ${id}`,
    isComplete: id <= 2,
    position: id,
  });

  const card = (id: number, category = 'Open') => ({
    id,
    boardId: 22,
    title: id === 101 ? 'Needle outside loaded page' : `Card ${id}`,
    category:
      category === 'Open'
        ? ({ 2: 'open', 3: ' Open ', 4: '', 5: 'Removed column' }[id] ?? category)
        : category,
    positionKey: id,
    colorKey: 'High',
    descriptionPreview: 'Bounded description preview',
    tags: '',
    isArchived: false,
    stepCount: id === 1 ? 7 : id === 3 ? 1 : 0,
    completedStepCount: id === 1 ? 2 : 0,
    attachmentCount: 0,
    stepPreview:
      id === 1 ? [step(1), step(2), step(3)] : id === 3 ? [{ ...step(30), taskId: 3 }] : [],
  });

  for (const width of [1280, 390]) {
    await initialReadRecovery(browser, width);
  }

  for (const [width, theme] of [
    [1280, 'light'],
    [390, 'dark'],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
      timezoneId: 'America/New_York',
    });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    const reads: string[] = [];
    const writes = [];
    const errors: string[] = [];

    await context.route('**/*', (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (route.request().method() !== 'GET') {
        writes.push({ path: url.pathname, body: route.request().postDataJSON() });

        if (url.pathname.endsWith('/steps/30/completion')) {
          assert.equal(route.request().method(), 'PATCH');
          assert.deepEqual(route.request().postDataJSON(), { isComplete: true });

          return route.fulfill({ json: { ...step(30), taskId: 3, isComplete: true } });
        }

        return route.fulfill({ json: { task: card(1), affectedTasks: [] } });
      }

      reads.push(url.pathname + url.search);

      if (url.pathname === '/api/v1/paging/capabilities')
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
              'task-steps',
              'task-step-anchors',
              'task-step-before-anchors',
              'task-step-counts',
              'task-step-field-mutations-v1',
              'boards',
            ],
          },
        });

      if (url.pathname.endsWith('/boards')) {
        assert.equal(url.searchParams.get('archive'), 'active');

        const more = url.searchParams.has('cursor');
        const searching = url.searchParams.get('query');
        const ids = more || searching ? [24] : [22, 23];

        return route.fulfill({
          json: {
            items: ids.map((id) => ({
              id,
              workspaceId: 6,
              name: `Discovery board ${id}`,
              notesPreview: 'Short preview',
              taskCount: 0,
            })),
            nextCursor: more || searching ? null : 'more-boards',
            collectionVersion: 'boards-v1',
            totalCount: searching ? 1 : 3,
          },
        });
      }

      if (url.pathname.endsWith('/boards/24/metadata'))
        return route.fulfill({
          json: {
            id: 24,
            workspaceId: 6,
            name: 'Discovery board 24',
            notes: 'Complete editable notes beyond preview.',
          },
        });

      if (url.pathname.endsWith('/steps')) {
        const more = url.searchParams.has('cursor');

        return route.fulfill({
          json: {
            items: (more ? [6, 7] : [1, 2, 3, 4, 5]).map(step),
            nextCursor: more ? null : 'steps-more',
            collectionVersion: 'steps-v1',
            totalCount: 7,
            stepCounts: { completedCount: 2 },
          },
        });
      }

      assert.equal(
        url.pathname,
        '/api/v1/workspaces/6/tasks',
        'No legacy collection or detail reads for cards',
      );

      assert.equal(url.searchParams.get('pageSize'), '50');
      assert.equal(url.searchParams.get('timeZoneId'), 'America/New_York');

      assert.equal(
        url.searchParams.has('column'),
        false,
        'Exact effective groups must not use raw category filtering',
      );

      const columnId = Number(url.searchParams.get('effectiveColumnId'));

      assert.ok(columnId === 1 || columnId === 2);

      const column = columnId === 1 ? 'Open' : 'Done';
      const search = url.searchParams.get('query');
      const more = url.searchParams.has('cursor');
      const sorted = url.searchParams.get('sort') !== 'manual';
      const anchor = Number(url.searchParams.get('anchorTaskId'));

      if (anchor) {
        const start = anchor + (more ? 4 : 0);

        return route.fulfill({
          json: {
            items: Array.from({ length: 4 }, (_, index) => card(start + index, column)),
            nextCursor: more ? null : `${column}-anchored-more`,
            isAnchoredWindow: true,
            collectionVersion: 'v2',
            totalCount: column === 'Done' ? 3 : 52,
          },
        });
      }

      const ids =
        column === 'Done'
          ? more
            ? [203]
            : [201, 202]
          : search
            ? [101]
            : more
              ? [51, 52]
              : Array.from({ length: 50 }, (_, index) => index + 1);

      if (sorted) ids.reverse();

      return route.fulfill({
        json: {
          items: ids.map((id) => card(id, column)),
          nextCursor: search || more ? null : `${column}-more`,
          collectionVersion: 'v1',
          totalCount: search ? 1 : column === 'Done' ? 3 : 52,
        },
      });
    });

    const page = await context.newPage();

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/board-fixture?theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const open = page.getByTestId('kanban-column-Open');

    await cardCount(open, 50);
    await cardCount(page.getByTestId('kanban-column-Done'), 2);

    assert.equal(reads.filter((path) => path.includes('/tasks')).length, 2);

    await open.getByTestId('kanban-card-2').waitFor();
    await open.getByTestId('kanban-card-3').waitFor();
    await open.getByTestId('kanban-card-4').waitFor();
    await open.getByTestId('kanban-card-5').waitFor();

    assert.equal(
      await page.evaluate(async () => {
        try {
          await window.trySaveSummary();

          return false;
        } catch {
          return true;
        }
      }),
      true,
    );

    assert.equal(writes.length, 0, 'Summary cannot enter write contract');

    if (width > 1000) {
      await dragAfter(page, 1, 202);
      await page
        .getByRole('status')
        .filter({ hasText: 'Load more cards or refresh the target column' })
        .waitFor();

      assert.equal(writes.length, 0, 'Partial target end cannot become a true-end move');
    }

    const first = page.getByTestId('kanban-card-1');

    await first.getByLabel('2 of 7 steps complete').waitFor();

    assert.equal(await first.getByRole('checkbox').count(), 3);

    await first.getByRole('button', { name: '+4 more', exact: true }).click();
    await first.getByText('Step 5', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Load more steps', exact: true }).click();
    await first.getByText('Step 7', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Show less', exact: true }).click();

    const beforeToggleReads = reads.length;

    await page.getByTestId('kanban-card-3').getByRole('checkbox').click();

    const refreshDeadline = Date.now() + 5000;

    while (
      !reads
        .slice(beforeToggleReads)
        .some((path) => path.includes('/tasks') && path.includes('effectiveColumnId=1')) &&
      Date.now() < refreshDeadline
    )
      await page.waitForTimeout(20);

    await cardCount(open, 50);

    assert.ok(
      reads
        .slice(beforeToggleReads)
        .some((path) => path.includes('/tasks') && path.includes('effectiveColumnId=1')),
      'Orphan checklist update refreshes the effective first column',
    );

    assert.equal(
      await open.getByRole('button', { name: 'Back to beginning of Open', exact: true }).count(),
      0,
      'Ordinary checklist refresh preserves the known head window',
    );

    await cardCount(open, 50);
    await continueLoading(page, 'Open cards');
    await cardCount(open, 52);
    await open.locator('.kanban-column-scroll').evaluate((element) => {
      element.scrollTop = 2400;
    });
    await page.waitForTimeout(100);

    const anchorBefore = await open.locator('.kanban-column-scroll').evaluate((element) => {
      const top = element.getBoundingClientRect().top;
      const card = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].find(
        (item) => item.getBoundingClientRect().bottom > top,
      );

      return {
        id: Number(card!.dataset.kanbanTaskId),
        offset: card!.getBoundingClientRect().top - top,
      };
    });

    assert.ok(anchorBefore.id > 1, 'Scrolled anchor is beyond the first card');

    await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
    await cardCount(open, 52);

    assert.equal(
      await open.getByRole('button', { name: 'Back to beginning of Open', exact: true }).count(),
      0,
    );

    assert.equal(
      await open.getByText('Earlier cards are not loaded.', { exact: false }).count(),
      0,
    );

    await page.waitForTimeout(100);

    const anchorAfter = await page.getByTestId(`kanban-card-${anchorBefore.id}`).boundingBox();
    const scrollAfter = await open.locator('.kanban-column-scroll').boundingBox();

    assert.ok(
      Math.abs(anchorAfter!.y - scrollAfter!.y - anchorBefore.offset) <= 5,
      'Refresh retains the visible card and its offset when the remaining content can scroll',
    );

    await open.locator('.kanban-column-scroll').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.getByTestId('kanban-card-1').waitFor();

    assert.equal(
      reads.some((path) => path.includes('/tasks') && path.includes('anchorTaskId=')),
      false,
      'Known prefix/viewport restoration never turns into a server suffix anchor',
    );

    assert.equal(
      await open.getByRole('button', { name: 'Back to beginning of Open', exact: true }).count(),
      0,
    );

    await page.getByRole('combobox', { name: 'Sort', exact: true }).click();
    await page.getByRole('option', { name: 'Title', exact: true }).click();
    await page.getByTestId('kanban-card-50').waitFor();

    assert.equal(
      await open.locator('[data-kanban-task-id]').first().getAttribute('data-kanban-task-id'),
      '50',
      'Server order is not resorted by loaded manual keys',
    );

    await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('Needle');
    await page.getByText('Needle outside loaded page', { exact: true }).first().waitFor();

    const searchedCard = page.getByTestId('kanban-card-101').first();

    assert.equal(
      await searchedCard.isEnabled(),
      true,
      'Disabling reordering must not disable opening a search result',
    );

    await searchedCard.click();
    await page.waitForFunction(() => window.lastOpenedTask === 101);

    const opened = await page.evaluate(() => window.openedTaskCount);

    await searchedCard.focus();
    await searchedCard.press('Enter');
    await page.waitForFunction((count: number) => window.openedTaskCount === count + 1, opened);

    assert.equal(
      reads.some((path) => path.includes('/boards')),
      false,
      'Discovery loads only when opened',
    );

    await page.getByRole('button', { name: 'Switch board', exact: true }).click();
    await page.getByText('3 boards in this workspace', { exact: true }).waitFor();
    await continueLoading(page, 'boards');
    await page.getByText('Discovery board 24', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit Discovery board 24', exact: true }).click();

    const editor = page.getByRole('dialog').filter({ hasText: 'Edit board' });

    await editor.waitFor();

    assert.equal(
      await editor.getByRole('textbox', { name: 'Description', exact: true }).inputValue(),
      'Complete editable notes beyond preview.',
    );

    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Switch board', exact: true }).click();
    await page.getByPlaceholder('Search boards').fill('not-in-first-page');
    await page.getByText('1 board matching your search', { exact: true }).waitFor();
    await page.getByText('Discovery board 24', { exact: true }).waitFor();

    assert.ok(
      reads.some((path) => path.includes('/boards') && path.includes('query=not-in-first-page')),
    );

    await page.getByRole('button', { name: 'Close boards', exact: true }).click();

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    assert.deepEqual(errors, []);

    await context.close();
  }

  for (const mode of ['missing-move', 'unavailable', 'legacy', 'empty-columns']) {
    const context = await browser.newContext();

    try {
      await context.addInitScript((value) => {
        window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
      }, origin);

      const apiReads: string[] = [];

      await context.route('**/*', (route: Route) => {
        const url = new URL(route.request().url());

        if (url.origin !== origin) return route.abort();

        if (route.request().resourceType() === 'document')
          return route.fulfill({ body: html, contentType: 'text/html' });

        if (!url.pathname.startsWith('/api/')) return route.continue();

        apiReads.push(url.pathname);

        assert.equal(
          url.pathname,
          '/api/v1/paging/capabilities',
          'Unavailable modern contracts must never enumerate legacy tasks',
        );

        if (mode === 'legacy') return route.fulfill({ status: 404, json: {} });

        if (mode === 'unavailable')
          return route.fulfill({ status: 503, json: { detail: 'Shared enforcement unavailable' } });

        if (mode === 'empty-columns')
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

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: ['tasks', 'task-effective-columns'],
          },
        });
      });

      const page = await context.newPage();

      await page.goto(
        `${origin}/board-fixture${mode === 'empty-columns' ? '?empty-columns=1' : ''}`,
        { waitUntil: 'domcontentloaded', timeout: 30_000 },
      );

      if (mode === 'legacy')
        await page
          .getByText('Paged tasks are not available on this server yet.', { exact: true })
          .waitFor();
      else if (mode === 'empty-columns') {
        await page.getByRole('heading', { name: 'No columns yet', exact: true }).waitFor();
        await page
          .getByText('Create a column to start organizing tasks.', { exact: true })
          .waitFor();

        assert.equal(
          await page.getByRole('button', { name: 'New task', exact: true }).isDisabled(),
          true,
        );
      } else
        await page
          .getByText(
            mode === 'unavailable'
              ? 'Shared enforcement unavailable'
              : 'This server does not yet support complete board-column paging and safe ordering.',
            { exact: true },
          )
          .waitFor();

      assert.equal(apiReads.length, 1);
    } finally {
      await context.close();
    }
  }

  async function dragAfter(page: Page, sourceId: number, targetId: number) {
    const source = await page.getByTestId(`kanban-card-${sourceId}`).boundingBox();
    const target = await page.getByTestId(`kanban-card-${targetId}`).boundingBox();

    await page.mouse.move(source!.x + source!.width / 2, source!.y + 38);
    await page.mouse.down();
    await page.mouse.move(source!.x + source!.width / 2 + 5, source!.y + 43, { steps: 4 });
    await page.waitForTimeout(80);
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height * 0.8, {
      steps: 28,
    });
    // Entering the column can reserve a slot before the target and shift it down.
    // Follow the rendered card, not the pre-drag coordinate now occupied by that slot.
    await page.waitForTimeout(220);

    const renderedTarget = await page.getByTestId(`kanban-card-${targetId}`).boundingBox();

    assert.ok(renderedTarget);

    await page.mouse.move(
      renderedTarget.x + renderedTarget.width / 2,
      renderedTarget.y + renderedTarget.height + 12,
    );
    await page
      .locator(`.kanban-drop-placeholder[data-drop-task="${targetId}"][data-drop-position="after"]`)
      .waitFor();

    assert.equal(
      await page.locator('.kanban-drop-placeholder').getAttribute('data-drop-index'),
      '2',
      'The gesture reaches the partial destination tail, not an earlier valid slot',
    );

    await page.mouse.up();
  }

  async function initialReadRecovery(browser: Browser, width: number) {
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
      timezoneId: 'America/New_York',
    });

    let taskReads = 0;
    let headerReads = 0;
    let writes = 0;
    const headerFilters: { query: string; archive: string | null }[] = [];
    const taskFilters: { query: string; archive: string | null }[] = [];
    let mode = 'network';
    let headerCount = 1;
    let headerVersion = 'v1';
    let releaseHeader: ((value?: void) => void) | undefined;
    let releaseTask: ((value?: void) => void) | undefined;

    try {
      await context.addInitScript((value) => {
        window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
        window.failedFetchTypes = [];

        const original = window.fetch;

        window.fetch = async (...args) => {
          try {
            return await original(...args);
          } catch (error) {
            window.failedFetchTypes.push((error as Error).name);

            throw error;
          }
        };
      }, origin);
      await context.route('**/*', async (route: Route) => {
        const url = new URL(route.request().url());

        if (url.origin !== origin) return route.abort();

        if (route.request().resourceType() === 'document')
          return route.fulfill({ body: html, contentType: 'text/html' });

        if (!url.pathname.startsWith('/api/')) return route.continue();

        if (route.request().method() !== 'GET') {
          writes++;

          return route.fulfill({ status: 500 });
        }

        if (url.pathname === '/api/v1/paging/capabilities')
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
          headerReads++;
          headerFilters.push({
            query: url.searchParams.get('query') ?? '',
            archive: url.searchParams.get('archive'),
          });

          const count = headerCount;
          const version = headerVersion;

          if (mode === 'held-header')
            await new Promise((resolve) => {
              releaseHeader = resolve;
            });

          return route.fulfill({
            json: {
              items: [
                {
                  id: 1,
                  boardId: 22,
                  name: 'Open',
                  groupKey: '',
                  position: 0,
                  maxTaskLimit: 0,
                  width: 300,
                  colorHex: '',
                  isArchive: false,
                  isCompleted: false,
                  isFuture: false,
                  taskCount: count,
                  defaultCategory: 'Open',
                },
              ],
              totalCount: 1,
              boardColumnCounts: { matchedTaskCount: count },
              nextCursor: null,
              collectionVersion: version,
            },
          });
        }

        assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');
        assert.equal(url.searchParams.get('effectiveColumnId'), '1');

        taskFilters.push({
          query: url.searchParams.get('query') ?? '',
          archive: url.searchParams.get('archive'),
        });
        taskReads++;

        const capturedMode = mode;

        if (capturedMode === 'held-old')
          await new Promise((resolve) => {
            releaseTask = resolve;
          });

        if (capturedMode === 'network' || capturedMode === 'held-header')
          return route.abort('failed');

        if (capturedMode === 'unavailable' || capturedMode === 'held-old')
          return route.fulfill({ status: 503, json: { detail: 'Fixture task read unavailable' } });

        if (capturedMode === 'denied')
          return route.fulfill({ status: 403, json: { detail: 'Fixture authority removed' } });

        return route.fulfill({
          json: { items: [card(500)], totalCount: 1, nextCursor: null, collectionVersion: 'v2' },
        });
      });

      const page = await context.newPage();

      await page.goto(`${origin}/board-fixture`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      const open = page.getByTestId('kanban-column-Open');

      await open.getByText('Cards could not load.', { exact: true }).waitFor();

      assert.deepEqual(
        await page.evaluate(() => window.failedFetchTypes),
        ['TypeError'],
        'The fixture uses a native fetch rejection',
      );

      await displayedCount(open, '1');

      assert.equal(taskReads, 1, 'An initial network failure is not automatically replayed');
      assert.equal(await open.getAttribute('data-loaded-card-count'), '0');

      mode = 'healthy';
      await open.getByRole('button', { name: 'Retry Open cards', exact: true }).click();
      await open.getByTestId('kanban-card-500').waitFor();
      await displayedCount(open, '1');

      assert.equal(taskReads, 2, 'One explicit retry makes exactly one scoped task read');

      mode = 'unavailable';
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await open.getByText('Fixture task read unavailable', { exact: true }).waitFor();
      await displayedCount(open, '1');

      assert.equal(
        await open.getAttribute('data-loaded-card-count'),
        '1',
        'Ordinary 503 preserves the accepted card and page total',
      );

      mode = 'denied';
      await open.getByRole('button', { name: 'Retry Open cards', exact: true }).click();
      await open.getByText('Fixture authority removed', { exact: true }).waitFor();
      await displayedCount(open, '—');

      assert.ok(
        (await open.locator('.kanban-column-count').getAttribute('title'))!.includes(
          'Item count unavailable',
        ),
      );

      assert.equal(
        await open.getAttribute('data-loaded-card-count'),
        '0',
        'Denied task authority cannot borrow an old header count',
      );

      mode = 'held-header';
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await page.waitForFunction(() =>
        document.querySelector<HTMLElement>('.kanban-column-count')?.textContent.includes('—'),
      );

      const heldHeaderDeadline = Date.now() + 8000;

      while (!releaseHeader && Date.now() < heldHeaderDeadline)
        await new Promise((resolve) => setTimeout(resolve, 20));

      assert.ok(releaseHeader, 'Header refresh reaches the held actual route');

      mode = 'held-old';
      releaseHeader();
      releaseHeader = undefined;
      await displayedCount(open, '1');
      await open.getByRole('button', { name: 'Retry Open cards', exact: true }).click();

      const heldTaskDeadline = Date.now() + 8000;

      while (!releaseTask && Date.now() < heldTaskDeadline)
        await new Promise((resolve) => setTimeout(resolve, 20));

      assert.ok(releaseTask, 'The old API task read is held before replacement');

      headerCount = 7;
      headerVersion = 'v3';
      mode = 'network';
      await page.evaluate(() => window.replaceBoardApi());
      await open.getByText('Cards could not load.', { exact: true }).waitFor();
      await displayedCount(open, '7');
      releaseTask();
      releaseTask = undefined;
      await page.waitForTimeout(100);
      await displayedCount(open, '7');

      assert.equal(
        await open.getByText('Fixture task read unavailable', { exact: true }).count(),
        0,
        'A held old API failure cannot replace current error/count authority',
      );

      headerCount = 9;
      headerVersion = 'v4';
      mode = 'network';
      await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('new-query');
      await displayedCount(open, '9');
      await open.getByText('Cards could not load.', { exact: true }).waitFor();

      assert.deepEqual(headerFilters.at(-1), { query: 'new-query', archive: 'active' });

      assert.deepEqual(
        taskFilters.at(-1),
        headerFilters.at(-1),
        'Initial filtered failure uses the matching filtered header authority',
      );

      headerCount = 11;
      headerVersion = 'v5';
      await page.getByRole('button', { name: 'Archived', exact: true }).click();
      await displayedCount(open, '11');
      await open.getByText('Cards could not load.', { exact: true }).waitFor();

      assert.deepEqual(headerFilters.at(-1), { query: 'new-query', archive: 'archived' });

      assert.deepEqual(
        taskFilters.at(-1),
        headerFilters.at(-1),
        'Initial archived search failure never borrows the active header count',
      );

      assert.equal(writes, 0, 'Read recovery performs no mutation');
      assert.ok(headerReads >= 4);

      console.log(
        `Initial task-read recovery ${width}px passed: native TypeError, one explicit retry, matching search/archive header count, retained503, denied/withdrawn unknown and API/query fences.`,
      );
    } finally {
      releaseHeader?.();
      releaseTask?.();
      await context.close();
    }
  }

  async function displayedCount(column: Locator, expected: string) {
    const value = column.locator('.kanban-column-count > span').first();
    const deadline = Date.now() + 8000;

    while (!(await value.textContent())?.startsWith(`${expected} `) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));

    assert.ok(
      (await value.textContent())?.startsWith(`${expected} `),
      `Expected displayed count ${expected}, got ${await value.textContent()}`,
    );
  }

  async function continueLoading(page: Page, label: string) {
    const control = page.getByRole('button', { name: 'Continue loading ' + label, exact: true });

    await control.focus();
    await page.keyboard.press('Enter');
  }

  async function cardCount(locator: Locator, count: number) {
    const deadline = Date.now() + 8000;

    while (
      (await locator.getAttribute('data-loaded-card-count')) !== String(count) &&
      Date.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(await locator.getAttribute('data-loaded-card-count'), String(count));
  }
});

declare global {
  interface Window {
    failedFetchTypes: (string | undefined)[];
  }
}
