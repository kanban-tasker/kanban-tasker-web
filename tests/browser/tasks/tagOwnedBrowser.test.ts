import assert from 'node:assert/strict';
import { expect, test } from '../../support/playwright';

test('tag owned browser @scale', async ({ context, page, vite, origin }) => {
  test.setTimeout(900_000);

  const html = await vite.transformIndexHtml(
    '/',
    '<html><body><div id="root"></div><script type="module" src="/tests/fixtures/tagOwned.tsx"></script></body></html>',
  );

  await page.setViewportSize({ width: 1200, height: 900 });
  await page.clock.install();

  await context.addInitScript((origin) => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };
  }, origin);

  const catalog = (workspaceId: number) =>
    Array.from({ length: 1000 }, (_, index) => ({
      id: index + 1,
      workspaceId,
      name: `Tag${String(index + 1).padStart(4, '0')}`,
      colorHex: workspaceId === 1 ? '#123456' : '#abcdef',
    }));

  const catalogs = new Map([
    [1, catalog(1)],
    [2, catalog(2)],
  ]);

  const requests: { path: string; method: string; query: string; body: string | null }[] = [];
  const unexpected: string[] = [];
  let version = 1;
  let cursorSerial = 0;
  let mode = 'ready';
  let writes = 0;
  let selectionConflicts = 0;
  let taskCreates = 0;
  let holdNextCursor = false;
  let releaseContinuation: (() => void) | undefined;
  let enteredContinuation: (value: void | PromiseLike<void>) => void;
  let holdNextPatchResponse = false;
  let releasePatchResponse: (() => void) | undefined;
  let enteredPatchResponse: (value: void | PromiseLike<void>) => void;
  let holdColors = true;
  const colorReleases: ((value: void | PromiseLike<void>) => void)[] = [];
  const cursors = new Map();

  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin !== origin) return route.abort();

    if (request.resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html });

    if (!url.pathname.startsWith('/api/')) return route.continue();

    requests.push({
      path: url.pathname,
      method: request.method(),
      query: url.search,
      body: request.postData(),
    });

    if (url.pathname === '/api/v1/paging/capabilities')
      return route.fulfill({
        json: {
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: [
            'tags',
            'tag-catalog-anchors',
            'tasks',
            'task-effective-columns',
            'task-effective-column-move',
            'task-before-anchors',
            'effective-board-columns',
            'effective-column-before-anchors',
          ],
        },
      });

    const board = url.pathname.match(
      /^\/api\/v1\/workspaces\/(\d+)\/boards\/22\/effective-columns$/,
    );

    if (board)
      return route.fulfill({
        json: {
          items: [
            {
              id: 31,
              boardId: 22,
              name: 'Open',
              groupKey: '',
              position: 0,
              maxTaskLimit: 0,
              width: 260,
              colorHex: '',
              isArchive: false,
              isCompleted: false,
              isFuture: false,
              taskCount: 1,
              defaultCategory: 'Open',
              firstConfiguredColumnId: 31,
            },
          ],
          totalCount: 1,
          boardColumnCounts: { matchedTaskCount: 1 },
          nextCursor: null,
          collectionVersion: 'board-v1',
        },
      });

    const taskCollection = url.pathname.match(/^\/api\/v1\/workspaces\/(\d+)\/tasks$/);

    if (taskCollection && request.method() === 'POST') {
      taskCreates++;

      const workspaceId = Number(taskCollection[1]);
      const task = request.postDataJSON();
      const rows = catalogs.get(workspaceId)!;

      for (const name of task.tags
        .split(',')
        .map((value: string) => value.trim())
        .filter(Boolean)) {
        if (!rows.some((tag) => tag.name.toUpperCase() === name.toUpperCase())) {
          rows.push({ id: 2000 + rows.length, workspaceId, name, colorHex: '#22A06B' });
        }
      }

      version++;

      return route.fulfill({ json: { ...task, id: 70001 } });
    }

    if (taskCollection && request.method() === 'GET')
      return route.fulfill({
        json: {
          items: [
            {
              id: 99,
              boardId: 22,
              title: 'Actual colored board task',
              category: 'Open',
              positionKey: 1,
              descriptionPreview: '',
              priority: 'None',
              colorKey: 'None',
              tags: 'Tag0999',
              isArchived: false,
              stepCount: 0,
              completedStepCount: 0,
            },
          ],
          nextCursor: null,
          collectionVersion: 'board-v1',
          totalCount: 1,
        },
      });

    const match = url.pathname.match(/^\/api\/v1\/workspaces\/(\d+)\/tags(?:\/(selection|\d+))?$/);

    if (!match) {
      unexpected.push(url.pathname);

      return route.abort();
    }

    const workspace = Number(match[1]);
    const rows = catalogs.get(workspace)!;

    if (match[2] === 'selection') {
      const names = [
        ...new Set<string>(
          (request.postDataJSON().tags as string)
            .split(',')
            .map((name: string) => name.trim())
            .filter(Boolean),
        ),
      ];

      assert.ok(request.postDataJSON().tags.length <= 2000);

      if (selectionConflicts > 0) {
        selectionConflicts--;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (holdColors) await new Promise<void>((resolve) => colorReleases.push(resolve));

      return route.fulfill({
        json: {
          collectionVersion: `v${version}`,
          items: names.map((name) => ({
            name,
            selected: rows.find((tag) => tag.name.toUpperCase() === name.toUpperCase()) ?? null,
          })),
        },
      });
    }

    if (request.method() === 'PATCH') {
      writes++;

      const tag = request.postDataJSON();
      const index = rows.findIndex((row) => row.id === Number(match[2]));

      rows[index] = { ...rows[index], ...tag };
      version++;

      if (holdNextPatchResponse) {
        holdNextPatchResponse = false;
        enteredPatchResponse();
        await new Promise<void>((resolve) => {
          releasePatchResponse = resolve;
        });
      }

      if (mode === 'fail-after-write') mode = 'read-failure';

      return route.fulfill({ json: rows[index] });
    }

    if (request.method() === 'DELETE') {
      writes++;
      catalogs.set(
        workspace,
        rows.filter((tag) => tag.id !== Number(match[2])),
      );
      version++;

      return route.fulfill({ status: 204 });
    }

    if (request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${url.pathname}`);

      return route.abort();
    }

    assert.equal(url.searchParams.get('pageSize'), '50', 'No complete catalog drain is permitted');

    if (mode === 'catalog-denied')
      return route.fulfill({ status: 403, json: { code: 'paging_access_denied' } });

    if (mode.startsWith('missing-proof-')) {
      if (url.searchParams.has('anchorTagId'))
        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });

      return route.fulfill({
        status: Number(mode.split('-').at(-1)),
        headers: { 'Retry-After': '1' },
        json: { code: 'dependency_unavailable' },
      });
    }

    if (mode === 'read-failure')
      return route.fulfill({ status: 503, json: { code: 'dependency_unavailable' } });

    if (holdNextCursor && url.searchParams.has('cursor')) {
      holdNextCursor = false;
      enteredContinuation();
      await new Promise<void>((resolve) => {
        releaseContinuation = resolve;
      });
    }

    const q = (url.searchParams.get('q') ?? '').toUpperCase();
    const filtered = rows
      .filter((tag) => tag.name.toUpperCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
    const anchor = Number(url.searchParams.get('anchorTagId'));
    const before = Number(url.searchParams.get('beforeTagId'));
    const token = url.searchParams.get('cursor');
    let start = 0;
    let end;

    if (token) {
      const saved = cursors.get(token);

      assert.ok(saved);
      assert.equal(saved.q, q);
      assert.equal(saved.anchor, anchor);

      if (saved.version !== version)
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      start = saved.start;
    } else if (before || anchor) {
      const index = filtered.findIndex((tag) => tag.id === (before || anchor));

      if (index < 0)
        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });

      if (before) {
        end = index;
        start = Math.max(0, end - 50);
      } else start = index;
    }

    const next = before ? start > 0 : start + 50 < filtered.length;
    const cursor = next ? `tag-cursor-${++cursorSerial}` : null;

    if (cursor) cursors.set(cursor, { q, anchor, start: start + 50, version });

    return route.fulfill({
      json: {
        items: filtered.slice(start, end ?? start + 50),
        nextCursor: cursor,
        totalCount: token ? null : filtered.length,
        collectionVersion: `v${version}`,
        isAnchoredWindow: Boolean(before || anchor),
      },
    });
  });

  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('.board-color-fixture .tag-color-pending').first().waitFor();

  const pendingChip = page.locator('.board-color-fixture .kt-tags span').first();
  const pendingWidth = (await pendingChip.boundingBox())!.width;

  assert.equal(await pendingChip.getAttribute('aria-busy'), 'true');

  assert.equal(
    await pendingChip.evaluate((node) => getComputedStyle(node).color),
    'rgba(0, 0, 0, 0)',
    'No incorrect color is presented before metadata arrives',
  );

  holdColors = false;
  colorReleases.splice(0).forEach((release) => release!());
  await page.locator('.task-tag-editor .MuiChip-root').filter({ hasText: 'Tag0999' }).waitFor();
  await page
    .waitForFunction(
      () =>
        document
          .querySelector<HTMLElement>('.board-color-fixture .kt-tags span')
          ?.style.getPropertyValue('--tag-bg') === '#123456',
    )
    .catch(async (error) => {
      console.log({
        alerts: await page.getByRole('alert').allTextContents(),
        requests: requests.map(({ path, method }) => ({ path, method })),
        errors,
        color: await page.locator('.board-color-fixture .kt-tags span').getAttribute('style'),
      });

      throw error;
    });
  await page.locator('[data-task-id="2"]').scrollIntoViewIfNeeded();

  const neutralChipColor = await page
    .locator('.task-tag-editor .MuiChip-root')
    .filter({ hasText: 'unknown' })
    .evaluate((node) => getComputedStyle(node).backgroundColor);

  assert.notEqual(
    neutralChipColor,
    'rgb(231, 240, 255)',
    'Uncatalogued tags use the current theme, not a misleading pale-blue color',
  );

  assert.equal(
    (await pendingChip.boundingBox())!.width,
    pendingWidth,
    'Color hydration preserves chip width',
  );

  const chipGap = await page
    .locator('[data-task-id="2"] .task-row-tag-group')
    .evaluate((node) => getComputedStyle(node).gap);

  assert.equal(chipGap, '6px', 'Shared task row tags are separated');

  await page.waitForFunction(
    () =>
      document
        .querySelector<HTMLElement>('[data-task-id="2"] .task-row-tag')
        ?.style.getPropertyValue('--tag-bg')
        .toLowerCase() === '#abcdef',
  );

  assert.equal(
    await page
      .locator('[data-task-id="2"] .task-row-tag')
      .first()
      .evaluate((node) => node.style.getPropertyValue('--tag-bg').toLowerCase()),
    '#abcdef',
    'All-workspace rows use their own metadata owner',
  );

  await page.waitForFunction(
    () =>
      document
        .querySelector<HTMLElement>('.actual-board-colors .kt-tags span')
        ?.style.getPropertyValue('--tag-bg') === '#123456',
  );

  const selectionReads = requests.filter((request) => request.path.endsWith('/selection'));
  const hydratedNames = new Set(
    selectionReads.flatMap((request) => JSON.parse(request.body!).tags.split(',')),
  );

  assert.ok(
    hydratedNames.size < 50,
    '1000 mounted offscreen agenda rows cannot hydrate a complete catalog',
  );

  assert.ok(selectionReads.length <= 6, 'Visible chips coalesce by workspace, not by card');

  for (let move = 0; move < 5; move++) {
    version++;
    selectionConflicts = move % 2;
    await page.getByRole('button', { name: 'Move colored card', exact: true }).click();
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLElement>('.moving-color-fixture .kt-tags span')].every(
        (node) => node.style.getPropertyValue('--tag-bg') === '#123456',
      ),
    );

    assert.equal(
      await page.getByRole('button', { name: 'Retry tag colors', exact: true }).count(),
      0,
    );

    assert.equal(
      await page
        .locator('.board-color-fixture .kt-tags span')
        .first()
        .evaluate((node) => node.style.getPropertyValue('--tag-bg')),
      '#123456',
      'Moving another card cannot neutralize existing chips',
    );
  }

  await page.getByRole('button', { name: 'Manage tags', exact: true }).click();

  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Manage tags', exact: true }) });
  const list = dialog.getByRole('list', { name: 'Catalog tags' });

  await dialog.getByText('50 of 1000 matching tags retained', { exact: true }).waitFor();

  const seen = new Set();
  const forwardTrace = [];
  let heldViewportChecked = false;

  for (let gesture = 0; gesture < 30; gesture++) {
    const rendered = await list
      .locator('[data-tag-id]')
      .evaluateAll((nodes) => nodes.map((node) => Number(node.dataset.tagId)));

    rendered.forEach((id) => seen.add(id));
    forwardTrace.push({
      gesture,
      first: rendered[0],
      last: rendered.at(-1),
      retained: rendered.length,
      seen: seen.size,
      reads: requests.filter(
        (request) => request.method === 'GET' && request.path.endsWith('/tags'),
      ).length,
    });

    assert.ok((await list.locator('[data-tag-id]').count()) <= 300);

    if (!(await dialog.getByRole('button', { name: 'More tags', exact: true }).count())) break;

    if (!heldViewportChecked && (await list.locator('[data-tag-id]').count()) === 300) {
      const entered = new Promise<void>((resolve) => {
        enteredContinuation = resolve;
      });

      holdNextCursor = true;
      await dialog.getByRole('button', { name: 'More tags', exact: true }).click();
      await withDeadline(entered, 'held tag continuation');

      const latest = await list.evaluate((node) => {
        const target = node.querySelectorAll<HTMLElement>('[data-tag-id]')[80];

        node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top + 7;
        node.dispatchEvent(new WheelEvent('wheel', { deltaY: -900, bubbles: true }));

        const top = node.getBoundingClientRect().top;
        const row = [...node.querySelectorAll<HTMLElement>('[data-tag-id]')].find(
          (row) => row.getBoundingClientRect().bottom > top,
        );

        return { id: row!.dataset.tagId, offset: row!.getBoundingClientRect().top - top };
      });

      releaseContinuation!();
      await page.waitForLoadState('networkidle');

      const accepted = await list.evaluate((node) => {
        const top = node.getBoundingClientRect().top;
        const row = [...node.querySelectorAll<HTMLElement>('[data-tag-id]')].find(
          (row) => row.getBoundingClientRect().bottom > top,
        );

        return { id: row!.dataset.tagId, offset: row!.getBoundingClientRect().top - top };
      });

      assert.equal(
        accepted.id,
        latest.id,
        'Held forward read preserves newer upward real-row intent',
      );

      assert.ok(
        Math.abs(accepted.offset - latest.offset) <= 1,
        'Held publication preserves the latest pixel offset',
      );

      heldViewportChecked = true;

      continue;
    }

    await list.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await dialog.getByRole('button', { name: 'More tags', exact: true }).click();
    await page.waitForLoadState('networkidle');
  }

  await dialog
    .getByRole('status')
    .filter({ hasText: 'Loading tags…' })
    .waitFor({ state: 'hidden' });

  const finalRendered = await list
    .locator('[data-tag-id]')
    .evaluateAll((nodes) => nodes.map((node) => Number(node.dataset.tagId)));

  // The last continuation can remove its button after the loop's initial sample.
  // Count its published rows too; network-idle alone is not a React publication fence.
  finalRendered.forEach((id) => seen.add(id));

  assert.equal(
    seen.size,
    1000,
    JSON.stringify({
      forwardTrace,
      finalFirst: finalRendered[0],
      finalLast: finalRendered.at(-1),
      missing: Array.from({ length: 1000 }, (_, index) => index + 1)
        .filter((id) => !seen.has(id))
        .slice(0, 50),
    }),
  );

  assert.equal(heldViewportChecked, true);

  for (
    let gesture = 0;
    gesture < 30 &&
    (await dialog.getByRole('button', { name: 'Earlier tags', exact: true }).count());
    gesture++
  ) {
    await list.evaluate((node) => {
      node.scrollTop = 0;
    });
    await dialog.getByRole('button', { name: 'Earlier tags', exact: true }).click();
    await page.waitForLoadState('networkidle');

    assert.ok((await list.locator('[data-tag-id]').count()) <= 300);
  }

  assert.equal(await list.locator('[data-tag-id]').first().getAttribute('data-tag-id'), '1');

  await dialog.getByRole('textbox', { name: 'Search tags', exact: true }).fill('Tag0900');
  await list.getByRole('button', { name: 'Tag0900', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Search tags', exact: true }).fill('Tag0001');
  await list.getByRole('button', { name: 'Tag0001', exact: true }).waitFor();

  assert.equal(
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
    'Tag0900',
    'Editing scalar survives search eviction',
  );

  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Renamed0900');
  await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
  await dialog.getByText('Tag saved.', { exact: true }).waitFor();

  assert.equal(writes, 1);

  mode = 'fail-after-write';
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('SavedButReadsFail');

  const acknowledged = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.status() === 200,
  );

  await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
  await acknowledged;
  await dialog.getByText('Tag saved.', { exact: true }).waitFor();
  await dialog
    .getByRole('alert')
    .filter({ hasText: /unavailable|Could not|503/i })
    .first()
    .waitFor();
  await page.waitForLoadState('networkidle');

  assert.equal(writes, 2, 'A failed follow-up read never replays an acknowledged write');

  mode = 'ready';
  await dialog.getByRole('button', { name: 'Retry tags', exact: true }).click();
  await list.getByRole('button', { name: 'Tag0001', exact: true }).waitFor();
  await page.evaluate(() => {
    window.tagFixture.holdMethod = 'PATCH';
  });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('MustNotDispatch');
  await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
  await page.waitForFunction(() => typeof window.tagFixture.releaseHeaders === 'function');
  const replacementCatalog = page.waitForResponse(
    (response) => response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/workspaces/2/tags',
  );
  await page.evaluate(() => window.tagFixture.workspace());
  assert.equal((await replacementCatalog).status(), 200);
  await page.evaluate(() => {
    const release = window.tagFixture.releaseHeaders;
    if (!release) throw new Error('The retired tag write is no longer waiting for headers.');
    release();
  });

  assert.equal(writes, 2, 'Held auth headers + workspace replacement cannot dispatch old intent');

  assert.equal(
    await page.evaluate(() => window.tagFixture.tags()),
    'Tag0999, unknown',
    'Raw selected names were not replaced by catalog discovery',
  );

  await list.getByRole('button', { name: 'Tag0001', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  const confirmation = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Delete tag?', exact: true }) });

  await confirmation.getByRole('button', { name: 'Delete tag', exact: true }).click();
  await dialog.getByText('Tag deleted.', { exact: true }).waitFor();
  await dialog.getByText('0 of 0 matching tags retained', { exact: true }).waitFor();

  assert.equal(writes, 3, 'One confirmed delete dispatch, no full catalog reload or replay');

  for (const status of [403, 404, 503, 429]) {
    await dialog.getByRole('textbox', { name: 'Search tags', exact: true }).fill('Tag0002');
    await list.getByRole('button', { name: 'Tag0002', exact: true }).click();
    await dialog
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill(`Preserved draft ${status}`);
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].some(
        (button) => button.textContent === 'Save tag' && !button.disabled,
      ),
    );

    if (status === 403)
      await page.waitForFunction(() => {
        const chips = [
          ...document.querySelectorAll<HTMLElement>('.task-tag-editor .MuiChip-root'),
        ].filter((node) => node.textContent.includes('Tag0999'));

        return (
          chips.length === 1 && getComputedStyle(chips[0]).backgroundColor.includes('171, 205, 239')
        );
      });

    mode = `missing-proof-${status}`;

    const anchorReadsBefore = requests.filter(
      (request) => new URLSearchParams(request.query).get('anchorTagId') === '2',
    ).length;

    const missingAnchor = page.waitForResponse(
      (response) =>
        response.status() === 404 &&
        new URL(response.url()).searchParams.get('anchorTagId') === '2',
    );

    await dialog
      .getByRole('button', { name: 'Save tag', exact: true })
      .click()
      .catch(async (error) => {
        console.error('Tag proof fixture failed', {
          status,
          alerts: await page.getByRole('alert').allTextContents(),
          requests: requests.slice(-8),
          errors,
        });

        throw error;
      });

    const cooldownWarning = dialog
      .getByRole('alert')
      .filter({ hasText: /Too many requests\. Try again in \d+ seconds\./ })
      .first();

    const admitted = await Promise.race([
      missingAnchor.then(() => true),
      cooldownWarning
        .waitFor()
        .then(() => false)
        .catch(() => true),
    ]);

    if (!admitted) {
      assert.equal(
        writes,
        3,
        'Shared cooldown refuses the proof read without dispatching a mutation',
      );

      assert.equal(
        requests.filter((request) => new URLSearchParams(request.query).get('anchorTagId') === '2')
          .length,
        anchorReadsBefore,
        'No selected-anchor HTTP read is dispatched during the shared deadline',
      );

      const seconds = Number((await cooldownWarning.textContent())!.match(/in (\d+) seconds/)![1]);

      const now = await page.evaluate(() => Date.now());
      await page.clock.setSystemTime(now + (seconds + 1) * 1000);
      await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
    }

    await missingAnchor.catch(async (error) => {
      console.error('Tag anchor proof response missing', {
        status,
        writes,
        alerts: await page.getByRole('alert').allTextContents(),
        requests: requests.slice(-12),
        errors,
      });

      throw error;
    });
    await dialog
      .getByText('Tag authority could not be confirmed. Your draft is preserved.', { exact: true })
      .waitFor()
      .catch(async (error) => {
        console.error('Tag authority retirement fixture failed', {
          status,
          writes,
          alerts: await page.getByRole('alert').allTextContents(),
          requests: requests.slice(-10),
          errors,
        });

        throw error;
      });

    assert.equal(
      await list.locator('[data-tag-id]').count(),
      0,
      'Ambiguous anchor404 plus failed proof clears protected metadata',
    );

    assert.equal(
      await dialog.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      `Preserved draft ${status}`,
    );

    assert.equal(
      await dialog.getByRole('button', { name: 'Save tag', exact: true }).isDisabled(),
      true,
    );

    assert.equal(writes, 3);

    // Chip backgrounds animate independently of the authority alert. Wait for
    // the final neutral publication, rather than sampling a transition frame.
    await page.waitForFunction(
      (neutral) => {
        const chips = [
          ...document.querySelectorAll<HTMLElement>('.task-tag-editor .MuiChip-root'),
        ].filter((node) => node.textContent.includes('Tag0999'));

        return chips.length === 1 && getComputedStyle(chips[0]).backgroundColor === neutral;
      },
      neutralChipColor,
      { timeout: 5000 },
    );

    const retiredColors = await page.evaluate(() => {
      const chips = [
        ...document.querySelectorAll<HTMLElement>('.task-tag-editor .MuiChip-root'),
      ].filter((node) => node.textContent.includes('Tag0999'));

      return {
        count: chips.length,
        colors: chips.map((node) => getComputedStyle(node).backgroundColor),
      };
    });

    assert.equal(
      retiredColors.count === 1 &&
        retiredColors.colors.every((color) => !color.includes('171, 205, 239')),
      true,
      'Failed same-workspace authority proof retires cached selected-chip colors, not only discovery rows',
    );

    assert.deepEqual(
      retiredColors.colors,
      [neutralChipColor],
      'Retired authority publishes the neutral theme color, not another cached catalog color',
    );

    mode = 'ready';

    if (status === 403) {
      mode = 'catalog-denied';

      const deniedRetry = page.waitForResponse(
        (response) =>
          response.status() === 403 && new URL(response.url()).pathname.endsWith('/tags'),
      );

      await dialog.getByRole('button', { name: 'Retry tags', exact: true }).click();
      await deniedRetry;
      await page.waitForLoadState('networkidle');

      assert.equal(await list.locator('[data-tag-id]').count(), 0);

      mode = 'ready';
    }

    if (status === 429) {
      const now = await page.evaluate(() => Date.now());
      await page.clock.setSystemTime(now + 2000);
    }

    await dialog.getByRole('button', { name: 'Retry tags', exact: true }).click();
    await list.getByRole('button', { name: 'Tag0002', exact: true }).waitFor();

    assert.equal(
      await dialog.getByRole('button', { name: 'Save tag', exact: true }).isDisabled(),
      true,
      'Retry discovery cannot silently turn a retired edit into create',
    );
  }

  await list.getByRole('button', { name: 'Tag0002', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('AcknowledgedRename');
  await page.waitForLoadState('networkidle');

  const patchEntered = new Promise<void>((resolve) => {
    enteredPatchResponse = resolve;
  });

  holdNextPatchResponse = true;
  await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
  await withDeadline(patchEntered, 'accepted held tag response');
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Newer unsaved draft');

  const acceptedPatch = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.status() === 200,
  );

  releasePatchResponse!();
  await acceptedPatch;
  await dialog.getByText('0 of 0 matching tags retained', { exact: true }).waitFor();

  assert.equal(
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
    'Newer unsaved draft',
    'An acknowledged receipt refreshes discovery without overwriting newer draft text',
  );

  assert.equal(
    writes,
    4,
    'Held receipt plus newer intent dispatches exactly one PATCH, never a replay',
  );

  await dialog.getByRole('button', { name: 'Done', exact: true }).click();

  const tagInput = page.getByRole('combobox', { name: 'Tags', exact: true });

  await tagInput.fill('x'.repeat(2000));
  await tagInput.press('Enter');
  await page.getByRole('alert').filter({ hasText: '2,000 characters' }).waitFor();

  assert.equal(
    await page.evaluate(() => window.tagFixture.tags()),
    'Tag0999, unknown',
    'Oversized additions preserve the valid raw selection',
  );

  await tagInput.fill('');
  await tagInput.press('Escape');
  await page.getByRole('button', { name: 'Tag: All tags', exact: true }).click();

  const filterDialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Choose tag', exact: true }) });

  await filterDialog
    .getByRole('textbox', { name: 'Search tag destinations', exact: true })
    .fill('Tag0999');
  await filterDialog.getByRole('button', { name: 'Tag0999', exact: true }).click();
  await page.getByRole('button', { name: 'Tag: Tag0999', exact: true }).waitFor();

  await page.reload();
  await page.waitForFunction(
    () =>
      document
        .querySelector<HTMLElement>('.board-color-fixture .kt-tags span')
        ?.style.getPropertyValue('--tag-bg') === '#123456',
  );

  const missingDraftRead = page.waitForResponse(
    (response) =>
      response.url().endsWith('/tags/selection') &&
      response.request().postDataJSON().tags.includes('NewDraftColor') &&
      response.status() === 200,
  );

  await tagInput.fill('NewDraftColor');
  await tagInput.press('Enter');
  await tagInput.press('Escape');

  const newChip = page
    .locator('.task-tag-editor .MuiChip-root')
    .filter({ hasText: 'NewDraftColor' });

  await newChip.waitFor();
  await missingDraftRead;

  assert.equal(
    await newChip.evaluate((node) => getComputedStyle(node).backgroundColor),
    neutralChipColor,
  );

  await page.getByRole('button', { name: 'Save tagged task', exact: true }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLElement>('.created-color-fixture .kt-tags span')].some(
      (node) =>
        node.textContent === 'NewDraftColor' &&
        node.style.getPropertyValue('--tag-bg') === '#22A06B',
    ),
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLElement>('.task-tag-editor .MuiChip-root')].some(
      (node) =>
        node.textContent.includes('NewDraftColor') &&
        getComputedStyle(node).backgroundColor === 'rgb(34, 160, 107)',
    ),
  );

  assert.equal(
    await newChip.evaluate((node) => getComputedStyle(node).backgroundColor),
    'rgb(34, 160, 107)',
    'Task acknowledgement refreshes the pre-save cached null in the still-mounted editor',
  );

  await page.getByRole('button', { name: 'Move newly saved card', exact: true }).click();

  const savedChip = page
    .locator('.created-color-fixture .kt-tags span')
    .filter({ hasText: 'NewDraftColor' });

  assert.equal(
    await savedChip.evaluate((node) => node.style.getPropertyValue('--tag-bg')),
    '#22A06B',
    'The saved card keeps the server color through its first move',
  );

  assert.equal(taskCreates, 1, 'Color hydration/remount never repeats the task write');
  assert.equal(writes, 4, 'Implicit tag creation does not issue separate catalog mutations');

  const selectedChips = page.locator('.task-tag-editor .MuiChip-root');
  const beforeDraftEdit = requests.length;

  await tagInput.fill('Second draft tag');
  await tagInput.press('Enter');
  await tagInput.press('Escape');
  await expect(selectedChips).toHaveText(['Tag0999', 'unknown', 'NewDraftColor', 'Second draft tag']);

  await newChip.locator('.MuiChip-deleteIcon').click();

  await expect(selectedChips).toHaveText(['Tag0999', 'unknown', 'Second draft tag']);
  await expect(savedChip).toBeVisible();
  assert.deepEqual(
    requests.slice(beforeDraftEdit).filter(({ method, path }) =>
      method !== 'GET' && !path.endsWith('/tags/selection'),
    ),
    [],
    'Editing draft tags never writes to the workspace catalog or saved task',
  );
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);

  async function withDeadline(promise: Promise<void>, label: string) {
    let timer;

    try {
      await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
});
