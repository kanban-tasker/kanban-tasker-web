import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const scenario of [
  { width: 1280, theme: 'dark' },
  { width: 1280, theme: 'light' },
  { width: 390, theme: 'dark' },
  { width: 390, theme: 'light' },
] as const) {
  test(`initial board preparation has one status and retains column failure recovery (${scenario.width}px/${scenario.theme})`, async ({
    browser,
    vite,
    origin,
  }) => {
    test.setTimeout(60_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPageViewport.tsx"></script></body></html>',
    );

    const context = await browser.newContext({ viewport: { width: scenario.width, height: 900 } });

    await context.addInitScript((origin) => {
      Object.assign(window, { _env_: { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin } });
    }, origin);

    const capabilityGate = Promise.withResolvers<void>();
    const columnGate = Promise.withResolvers<void>();
    const columnsRequested = Promise.withResolvers<void>();
    let failColumns = false;

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(route.request().method(), 'GET');

      if (url.pathname.endsWith('/paging/capabilities')) {
        await capabilityGate.promise;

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
        columnsRequested.resolve();
        await columnGate.promise;

        if (failColumns)
          return route.fulfill({
            status: 400,
            json: { detail: 'Columns temporarily unavailable.' },
          });

        return route.fulfill({
          json: {
            items: [
              {
                id: 1,
                boardId: 22,
                name: 'Backlog',
                groupKey: '',
                position: 0,
                width: 320,
                colorHex: '',
                isArchive: false,
                isCompleted: false,
                isFuture: false,
                maxTaskLimit: 0,
                taskCount: 0,
                defaultCategory: 'Backlog',
              },
            ],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
            boardColumnCounts: { matchedTaskCount: 0 },
          },
        });
      }

      assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');

      return route.fulfill({
        json: { items: [], nextCursor: null, collectionVersion: 'v1', totalCount: 0 },
      });
    });

    const page = await context.newPage();

    page.setDefaultTimeout(10_000);

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));

    const boardPage = page.locator('.web-board');

    try {
      await page.goto(`${origin}/?paged&theme=${scenario.theme}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByRole('status', { name: 'Loading board', exact: true }).waitFor();

      assert.deepEqual(
        await boardPage.getByRole('status').allTextContents(),
        ['Loading board…'],
        'Capability discovery has only the main board status',
      );

      assert.equal(
        await boardPage.locator('.MuiCircularProgress-root').count(),
        0,
        'The skeleton shimmer does not compete with a spinner',
      );

      const placeholders = boardPage.locator('.board-loading .MuiSkeleton-root');

      assert.equal(await placeholders.count(), 14);

      const shimmer = await placeholders.evaluateAll((elements) =>
        elements.map((element) => {
          const wave = getComputedStyle(element, '::after');

          return {
            name: wave.animationName,
            duration: wave.animationDuration,
            iterations: wave.animationIterationCount,
            background: wave.backgroundImage,
            overflow: getComputedStyle(element).overflow,
          };
        }),
      );

      assert.ok(
        shimmer.every(
          (wave) =>
            wave.name === 'board-placeholder-shimmer' &&
            wave.duration === '2s' &&
            wave.iterations === 'infinite' &&
            wave.background.includes('linear-gradient') &&
            wave.overflow === 'hidden',
        ),
        'Each decorative placeholder has the same slow clipped left-to-right shimmer',
      );

      const movement = await page.locator('.board-loading').evaluate((root) => {
        const card = root.querySelector<HTMLElement>('.board-loading-card')!;
        const bounds = card.getBoundingClientRect().toJSON();

        const waves = root
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation instanceof CSSAnimation &&
              animation.animationName === 'board-placeholder-shimmer',
          );

        for (const wave of waves) {
          wave.pause();
          wave.currentTime = 0;
        }

        const before = new DOMMatrixReadOnly(getComputedStyle(card, '::after').transform).m41;

        for (const wave of waves) wave.currentTime = 1000;

        const after = new DOMMatrixReadOnly(getComputedStyle(card, '::after').transform).m41;

        return {
          before,
          after,
          bounds,
          settled: card.getBoundingClientRect().toJSON(),
          count: waves.length,
        };
      });

      assert.equal(movement.count, 14);
      assert.ok(movement.before < movement.after, 'The highlight moves left to right');

      assert.deepEqual(
        movement.bounds,
        movement.settled,
        'Only the decorative highlight moves, not card geometry',
      );

      await page.emulateMedia({ reducedMotion: 'reduce' });

      assert.ok(
        (
          await placeholders.evaluateAll((elements) =>
            elements.map((element) => {
              const wave = getComputedStyle(element, '::after');

              return wave.animationName === 'none' && wave.display === 'none';
            }),
          )
        ).every(Boolean),
        'Reduced-motion users get static placeholders',
      );

      assert.equal(
        await boardPage.getByRole('status').count(),
        1,
        'Reduced motion keeps the small readable loading status',
      );

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      capabilityGate.resolve();
      await columnsRequested.promise;

      assert.equal(
        await boardPage.getByRole('status').count(),
        1,
        'Held initial column read does not duplicate the skeleton status',
      );

      assert.equal(await page.getByText('Loading board columns…', { exact: true }).count(), 0);
      assert.equal(await page.getByText('Loading board cards…', { exact: true }).count(), 0);

      if (process.env.BOARD_LOADING_SCREENSHOT_DIR) {
        await page.screenshot({
          path: `${process.env.BOARD_LOADING_SCREENSHOT_DIR}/${scenario.width}-${scenario.theme}-loading.png`,
        });
      }

      columnGate.resolve();
      await page.getByRole('region', { name: 'Board columns', exact: true }).waitFor();
      await page.locator('[data-kanban-column-id="1"] .kanban-column-empty').waitFor();
      await page.locator('.board-loading').waitFor({ state: 'hidden' });

      assert.equal(
        await page.getByRole('button', { name: 'Add column', exact: true }).count(),
        0,
        'An in-flight column read never becomes an empty-board prompt',
      );

      failColumns = true;
      await page.reload();
      await page.getByRole('button', { name: 'Retry columns', exact: true }).waitFor();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Columns temporarily unavailable.' })
        .waitFor();

      assert.equal(
        await page.locator('.board-loading').count(),
        0,
        'Read failure replaces loading, not hides the error',
      );

      failColumns = false;
      await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
      await page.getByRole('region', { name: 'Board columns', exact: true }).waitFor();

      assert.deepEqual(errors, []);

      console.log(
        `${scenario.width}px/${scenario.theme}: discovery, held columns, success and explicit retry passed`,
      );
    } catch (error) {
      console.error('Board loading failure', { text: await boardPage.innerText(), errors });

      throw error;
    } finally {
      capabilityGate.resolve();
      columnGate.resolve();
      await context.close();
    }
  });
}

for (const scenario of [
  { width: 1280, height: 900, theme: 'dark', scale: 1 },
  { width: 1280, height: 900, theme: 'light', scale: 1 },
  { width: 390, height: 844, theme: 'dark', scale: 1 },
  { width: 390, height: 844, theme: 'light', scale: 1 },
  { width: 640, height: 450, theme: 'dark', scale: 2 },
] as const) {
  test(`initial column cards have one centered status without losing continuation or retry (${scenario.width}px/${scenario.theme}/${scenario.scale}x)`, async ({
    browser,
    vite,
    origin,
  }) => {
    test.setTimeout(120_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPageViewport.tsx"></script></body></html>',
    );

    const context = await browser.newContext({
      viewport: { width: scenario.width, height: scenario.height },
      deviceScaleFactor: scenario.scale,
    });

    await context.addInitScript((origin) => {
      Object.assign(window, { _env_: { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin } });
    }, origin);

    let firstGate = Promise.withResolvers<void>();
    const nextGate = Promise.withResolvers<void>();
    const openGate = Promise.withResolvers<void>();
    let failTasks = false;
    let nextReads = 0;
    let populateOpen = false;
    let version = 1;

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
              'tasks',
              'task-effective-columns',
              'task-effective-column-move',
              'task-before-anchors',
              'effective-board-columns',
            ],
          },
        });

      if (url.pathname.endsWith('/effective-columns'))
        return route.fulfill({
          json: {
            items: ['Backlog', 'Open'].map((name, index) => ({
              id: index + 1,
              boardId: 22,
              name,
              groupKey: '',
              position: index,
              width: 320,
              colorHex: '',
              isArchive: false,
              isCompleted: false,
              isFuture: false,
              maxTaskLimit: 0,
              taskCount: index === 0 ? 2 : populateOpen ? 1 : 0,
              defaultCategory: 'Backlog',
            })),
            nextCursor: null,
            collectionVersion: `v${version}`,
            totalCount: 2,
            boardColumnCounts: { matchedTaskCount: populateOpen ? 3 : 2 },
          },
        });

      assert.equal(url.pathname, '/api/v1/workspaces/6/tasks');

      if (url.searchParams.get('effectiveColumnId') === '2') {
        assert.ok(populateOpen, 'The proven empty column needs no initial card request');
        await openGate.promise;

        return route.fulfill({
          json: {
            items: [
              {
                id: 201,
                boardId: 22,
                title: 'Newly discovered card',
                category: 'Open',
                positionKey: 1,
                descriptionPreview: '',
                colorKey: 'None',
                stepCount: 0,
                stepPreview: [],
              },
            ],
            nextCursor: null,
            collectionVersion: `v${version}`,
            totalCount: 1,
          },
        });
      }

      assert.equal(
        url.searchParams.get('effectiveColumnId'),
        '1',
        'The proven empty column needs no card request',
      );

      const more = url.searchParams.has('cursor');

      if (more) {
        nextReads++;
        await nextGate.promise;
      } else await firstGate.promise;

      if (failTasks)
        return route.fulfill({ status: 400, json: { detail: 'Cards temporarily unavailable.' } });

      const id = more ? 102 : 101;

      return route.fulfill({
        json: {
          items: [
            {
              id,
              boardId: 22,
              title: `Card ${id}`,
              category: 'Backlog',
              positionKey: id,
              descriptionPreview: '',
              colorKey: 'None',
              stepCount: 0,
              stepPreview: [],
            },
          ],
          nextCursor: more ? null : 'tasks-next',
          collectionVersion: `v${version}`,
          totalCount: 2,
        },
      });
    });

    const page = await context.newPage();

    page.setDefaultTimeout(10_000);

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));

    const backlog = page.getByTestId('kanban-column-Backlog');
    const loading = backlog.getByText(/^Loading .*cards…$/);
    const status = backlog.getByRole('status', { name: 'Loading Backlog cards', exact: true });

    try {
      await page.goto(`${origin}/?paged&theme=${scenario.theme}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await backlog.locator('.kanban-column-empty').waitFor();

      assert.equal(
        await loading.count(),
        1,
        'Initial column read must not duplicate its centered loading message in a footer',
      );

      await status.waitFor();

      assert.equal(await backlog.locator('.kanban-column-recovery').count(), 0);

      await page
        .getByTestId('kanban-column-Open')
        .getByText('Drop cards here', { exact: true })
        .waitFor();

      const centered = await status.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const text = document.createRange();

        text.selectNodeContents(element);

        const label = text.getBoundingClientRect();

        return Math.abs(label.y + label.height / 2 - (box.y + box.height / 2)) < 2;
      });

      assert.ok(
        centered,
        'The single loading label stays vertically centered in its column placeholder',
      );

      if (process.env.BOARD_LOADING_SCREENSHOT_DIR) {
        await page.screenshot({
          path: `${process.env.BOARD_LOADING_SCREENSHOT_DIR}/${scenario.width}-${scenario.theme}-${scenario.scale}x-column-loading.png`,
        });
      }

      firstGate.resolve();
      await backlog.getByTestId('kanban-card-101').waitFor();

      assert.equal(await status.count(), 0);

      const continuation = backlog.getByRole('button', {
        name: 'Continue loading Backlog cards',
        exact: true,
      });

      await continuation.focus();
      await page.keyboard.press('Enter');
      await backlog
        .locator('[data-scroll-continuation="Backlog cards"][aria-busy="true"]')
        .waitFor();

      assert.equal(
        await backlog.getByTestId('kanban-card-101').count(),
        1,
        'Paging retains the existing card',
      );

      assert.equal(
        await loading.count(),
        0,
        'Continuation does not restore the initial placeholder or a second loading label',
      );

      assert.equal(nextReads, 1);

      nextGate.resolve();
      await backlog.getByTestId('kanban-card-102').waitFor();

      failTasks = true;
      firstGate = Promise.withResolvers<void>();
      await page.reload();
      await status.waitFor();
      firstGate.resolve();
      await backlog
        .getByRole('alert')
        .filter({ hasText: 'Cards temporarily unavailable.' })
        .waitFor();

      const retry = backlog.getByRole('button', { name: 'Retry Backlog cards', exact: true });

      await retry.waitFor();

      assert.equal(await loading.count(), 0, 'Failure stops loading and keeps explicit recovery');

      failTasks = false;
      firstGate = Promise.withResolvers<void>();
      await retry.click();
      await status.waitFor();

      assert.equal(await loading.count(), 1, 'A held retry also has only the centered status');

      firstGate.resolve();
      await backlog.getByTestId('kanban-card-101').waitFor();

      populateOpen = true;
      version++;
      firstGate = Promise.withResolvers<void>();
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();

      const open = page.getByTestId('kanban-column-Open');
      const openStatus = open.getByRole('status', { name: 'Loading Open cards', exact: true });
      await openStatus.waitFor();

      assert.equal(await open.getByText('Drop cards here', { exact: true }).count(), 0);
      assert.equal(
        await backlog.getByTestId('kanban-card-101').count(),
        1,
        'A refresh keeps already loaded cards visible while another column loads',
      );
      assert.equal(await loading.count(), 0);

      const backlogResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === '/api/v1/workspaces/6/tasks' &&
          url.searchParams.get('effectiveColumnId') === '1'
        );
      });
      firstGate.resolve();
      await (await backlogResponse).finished();
      assert.equal(await backlog.getByTestId('kanban-card-101').count(), 1);
      assert.equal(await openStatus.count(), 1, 'The slower column remains explicitly pending');

      openGate.resolve();
      await open.getByTestId('kanban-card-201').waitFor();
      assert.equal(await openStatus.count(), 0);
      assert.equal(await open.getByText('Drop cards here', { exact: true }).count(), 0);

      assert.deepEqual(errors, []);

      console.log(
        `${scenario.width}px/${scenario.theme}/${scenario.scale}x viewport: centered column loading, retained paging, empty proof and retry passed`,
      );
    } finally {
      firstGate.resolve();
      nextGate.resolve();
      openGate.resolve();
      await context.close();
    }
  });
}
