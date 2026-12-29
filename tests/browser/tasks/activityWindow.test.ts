import assert from 'node:assert/strict';

import { test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`activity window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/activityWindow.tsx"></script></body></html>',
    );

    const entry = (id: number, taskId = 61, body = `Update ${id}`) => ({
      id,
      taskId,
      body,
      authorDisplayName: 'Fixture',
      createdAt: '2026-10-03T00:00:00Z',
    });

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((origin) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };
    }, origin);

    let mode = 'ready';
    let version = 1;
    let release!: (value?: void) => void;
    let markHeld: (() => void) | undefined;
    let missing = false;
    const removed = new Set();

    const saved: Map<
      number,
      { id: number; taskId: number; body: string; authorDisplayName: string; createdAt: string }
    > = new Map();

    const reads: {
      workspace: number;
      task: number;
      cursor: string | null;
      anchor: number | undefined;
      before: number | undefined;
    }[] = [];

    const writes: { workspace: number; task: number; method: string; body: unknown }[] = [];
    const errors: string[] = [];
    const revision = () => `v${version}`;

    const ids = (workspace: number, task: number) =>
      workspace === 7 || task === 62
        ? [2000]
        : [...saved.keys()]
            .filter((id) => id > 1000)
            .reverse()
            .concat(Array.from({ length: 1000 }, (_, index) => 1000 - index))
            .filter((id) => !removed.has(id));

    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== origin) return route.abort();

      if (request.resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname.endsWith('/paging/capabilities'))
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'task-activity',
              'task-activity-anchors',
              'task-activity-before-anchors',
              'boards',
              'configured-columns',
              'lists',
            ],
          },
        });

      const workspace = Number(url.pathname.split('/')[4]);
      const task = Number(url.pathname.split('/')[6]);

      if (url.pathname.endsWith('/metadata'))
        return route.fulfill({ json: { id: 22, name: 'Board', workspaceId: workspace } });

      if (url.pathname.endsWith('/selection'))
        return route.fulfill({
          json: {
            selected: { id: 1, boardId: 22, columnName: 'Open' },
            collectionVersion: revision(),
          },
        });

      if (url.pathname.endsWith('/lists'))
        return route.fulfill({
          json: { items: [], totalCount: 0, collectionVersion: revision(), nextCursor: null },
        });

      assert.ok(url.pathname.includes('/activity'), url.pathname);

      if (request.method() !== 'GET') {
        const body = request.postData() ? request.postDataJSON() : null;

        writes.push({ workspace, task, method: request.method(), body });

        if (mode === 'held-write') {
          markHeld?.();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        if (request.method() === 'DELETE') removed.add(Number(url.pathname.split('/').at(-1)));
        else {
          const id =
            request.method() === 'POST'
              ? 1001 + saved.size
              : Number(url.pathname.split('/').at(-1));

          saved.set(id, entry(id, task, body.body));
          version++;

          if (mode === 'ack-failure') mode = 'transient';

          return route.fulfill({ json: saved.get(id) });
        }

        version++;

        if (mode === 'ack-failure') mode = 'transient';

        return route.fulfill({ json: {} });
      }

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorActivityId')) || undefined;
      const before = Number(url.searchParams.get('beforeActivityId')) || undefined;

      assert.equal(url.searchParams.get('pageSize'), '50');
      assert.ok(!anchor || !before);

      reads.push({ workspace, task, cursor, anchor, before });

      if (mode === 'held') {
        markHeld?.();
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (mode === 'denied')
        return route.fulfill({ status: 403, json: { detail: 'Activity authority removed.' } });

      if (mode === 'transient')
        return route.fulfill({
          status: 503,
          json: { detail: 'Activity temporarily unavailable.' },
        });

      if (mode === 'cooldown')
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          json: { detail: 'Wait before retry.' },
        });

      if (mode === 'ambiguous' && (anchor || before)) {
        missing = true;

        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });
      }

      if (mode === 'ambiguous' && missing)
        return route.fulfill({ status: 503, json: { detail: 'Authority proof unavailable.' } });

      if (mode === 'stale-once') {
        mode = 'ready';
        version++;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (cursor && cursor.split(':')[1] !== revision())
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      const all = ids(workspace, task);

      if (anchor && !all.includes(anchor))
        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });

      const start = cursor
        ? Number(cursor.split(':')[0])
        : before
          ? Math.max(0, all.indexOf(before) - 50)
          : anchor
            ? all.indexOf(anchor)
            : 0;

      const end = before ? all.indexOf(before) : start + 50;
      const page = all.slice(start, end);

      return route.fulfill({
        json: {
          items: page.map((id) => saved.get(id) ?? entry(id, task)),
          collectionVersion: revision(),
          totalCount: cursor ? null : all.length,
          isAnchoredWindow: Boolean(anchor || before),
          nextCursor: before
            ? start > 0
              ? `${Math.max(0, start - 50)}:${revision()}`
              : null
            : start + page.length < all.length
              ? `${start + page.length}:${revision()}`
              : null,
        },
      });
    });

    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));

    const rows = page.locator('[data-activity-id]');
    const panel = page.getByRole('group', { name: 'Saved activity', exact: true });

    const idle = () =>
      page.waitForFunction(() => {
        const state = window.activityWindow?.page;
        const post = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
          (button) => button.textContent === 'Post update',
        );

        return state && !state.loading && (state.error || (state.loaded && post && !post.disabled));
      });

    const first = async () => Number(await rows.first().getAttribute('data-activity-id'));
    const last = async () => Number(await rows.last().getAttribute('data-activity-id'));

    const refresh = async () => {
      await page.evaluate(() => window.activityWindow.refresh());
      await idle();
    };

    const replaceOwner = async (
      method: 'setTaskId' | 'setWorkspace' | 'replaceOwner',
      value?: number,
    ) => {
      await page.evaluate(
        ({ method, value }) => {
          window.activityRetiredWindow = window.activityWindow.capture();
          window.activityExpectedOwner = {
            ...window.activityWindow.owner,
            ...(method === 'setTaskId'
              ? { taskId: value }
              : method === 'setWorkspace'
                ? { workspace: value }
                : { epoch: window.activityWindow.owner.epoch + 1 }),
          };

          if (method === 'replaceOwner') window.activityWindow.replaceOwner();
          else window.activityWindow[method](value!);
        },
        { method, value },
      );
      await page.waitForFunction(() => {
        const current = window.activityWindow;
        const expected = window.activityExpectedOwner;

        return (
          current.capture() &&
          current.capture() !== window.activityRetiredWindow &&
          current.owner.taskId === expected.taskId &&
          current.owner.workspace === expected.workspace &&
          current.owner.epoch === expected.epoch &&
          current.page?.loaded &&
          !current.page.loading &&
          !current.page.error &&
          current.page.items.every((item) => item.taskId === expected.taskId)
        );
      });
      await idle();

      const expected = await page.evaluate(() => window.activityExpectedOwner);

      assert.equal(reads.at(-1)!.workspace, expected.workspace);
      assert.equal(reads.at(-1)!.task, expected.taskId);
    };

    const move = async (direction: string) => {
      const previous = direction === 'forward' ? await last() : await first();

      await panel.evaluate((node, direction) => {
        node.scrollTop = direction === 'forward' ? node.scrollHeight : 0;
      }, direction);
      await page
        .getByRole('button', {
          name: direction === 'forward' ? 'Load older activity' : 'Load newer activity',
          exact: true,
        })
        .press('Enter');
      await page.waitForFunction(
        ({ direction, previous }) => {
          const state = window.activityWindow.page;

          return (
            state!.loaded &&
            !state!.loading &&
            (direction === 'forward' ? state!.items.at(-1)?.id : state!.items[0]?.id) !== previous
          );
        },
        { direction, previous },
      );

      assert.ok((await rows.count()) <= 300);
    };

    const held = async (action: () => void | Promise<unknown>, label: string) => {
      let resolve!: (value?: void) => void;
      const observed = new Promise((done) => {
        resolve = done;
      });

      markHeld = resolve;
      action();

      let timer!: NodeJS.Timeout;

      try {
        await Promise.race([
          observed,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Held request was not reached: ${label}`)),
              8000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await idle();
    await panel.scrollIntoViewIfNeeded();

    assert.equal(await first(), 1000);
    assert.equal(await rows.count(), 50);

    assert.equal(
      await panel.evaluate(
        (node) => node.clientHeight <= 320 && getComputedStyle(node).overflowY === 'auto',
      ),
      true,
    );

    const draft = page.getByRole('textbox', { name: 'Activity update', exact: true });

    await draft.fill('Independent unsaved update');

    const cold = reads.length;

    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    assert.equal(reads.length, cold, 'No automatic full drain.');

    for (let index = 0; index < 24 && (await last()) !== 1; index++) await move('forward');

    assert.equal(await last(), 1);
    assert.equal(await rows.count(), 300);
    assert.equal(await draft.inputValue(), 'Independent unsaved update');

    for (let index = 0; index < 24 && (await first()) !== 1000; index++) await move('backward');

    assert.equal(await first(), 1000);
    assert.ok(reads.some((read) => read.before));

    // The latest real input must veto an old held-read scroll restoration.
    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });

    const remintTail = await last();

    mode = 'held';

    const heldRead = page.evaluate(() => window.activityWindow.more());
    let bookmark!: { id: number; offset: number };

    try {
      await held(() => heldRead, 'continuation');

      assert.equal(
        reads.at(-1)!.cursor,
        null,
        'Reverse eviction must remint rather than reuse a disconnected cursor.',
      );

      assert.equal(
        reads.at(-1)!.anchor,
        remintTail,
        'Continuation remints from the exact retained tail real ID.',
      );

      await panel.evaluate((node) => {
        node.scrollTop = 700;
        node.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
      });
      bookmark = await rows.evaluateAll((elements) => {
        const viewport = elements[0]
          .closest<HTMLElement>('.task-activity-scroll')!
          .getBoundingClientRect();
        const row = elements.find((node) => node.getBoundingClientRect().bottom > viewport.top);

        return { id: Number(row!.dataset.activityId), offset: row!.getBoundingClientRect().top };
      });
      mode = 'ready';
      release();
      await heldRead;
      await idle();

      const offset = await page
        .locator(`[data-activity-id="${bookmark.id}"]`)
        .evaluate((node) => node.getBoundingClientRect().top);

      assert.ok(
        Math.abs(offset - bookmark.offset) <= 2,
        'Held input retains the current real row/pixel.',
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          fixture: 'activity-forward-remint',
          width,
          remintTail,
          bookmark,
          reads,
          rendered: await panel
            .evaluate((node) => {
              const viewport = node.getBoundingClientRect();
              const elements = [...node.querySelectorAll<HTMLElement>('[data-activity-id]')];
              const visible = elements.find(
                (row) => row.getBoundingClientRect().bottom > viewport.top,
              );

              return {
                scrollTop: node.scrollTop,
                viewportTop: viewport.top,
                ids: elements.map((row) => Number(row.dataset.activityId)),
                visible: visible
                  ? {
                      id: Number(visible.dataset.activityId),
                      top: visible.getBoundingClientRect().top,
                    }
                  : null,
              };
            })
            .catch(() => null),
        }),
      );

      throw error;
    } finally {
      mode = 'ready';
      release?.();
      await heldRead.catch(() => {});
    }

    mode = 'transient';
    await refresh();

    assert.ok((await rows.count()) > 0);
    assert.equal(await draft.inputValue(), 'Independent unsaved update');

    mode = 'ready';
    await refresh();
    mode = 'stale-once';
    await refresh();

    assert.equal(await page.evaluate(() => window.activityWindow.page!.error), null);

    // A successful deep canonical refresh retires known ACK previews without
    // requiring the new head row to appear in this retained older window.
    for (let index = 0; index < 7; index++) await move('forward');

    assert.equal(await page.evaluate(() => window.activityWindow.page!.hasPrevious), true);

    await draft.fill('Deep acknowledged update');
    mode = 'held-write';

    const deepCount = writes.length;
    const deepPost = page.getByRole('button', { name: 'Post update', exact: true }).press('Enter');

    await held(() => deepPost, 'deep post response');
    await draft.fill('Newer deep independent text');
    mode = 'ready';
    release();
    await deepPost;
    await idle();

    const deepSavedId = [...saved.keys()].at(-1);

    assert.equal(writes.length, deepCount + 1);
    assert.equal(await page.locator(`[data-activity-id="${deepSavedId}"]`).count(), 0);
    assert.equal(await page.evaluate(() => window.activityWindow.receipts.length), 0);
    assert.equal(await page.evaluate(() => window.activityWindow.page!.totalCount), 1001);
    assert.equal(await draft.inputValue(), 'Newer deep independent text');

    for (let index = 0; index < 24 && (await first()) !== deepSavedId; index++)
      await move('backward');

    assert.equal(await first(), deepSavedId);

    // Known POST receipt is retained if its following catalog read fails; no replay.
    mode = 'ack-failure';

    const writeCount = writes.length;

    await draft.fill('Known acknowledged update');
    await page.getByRole('button', { name: 'Post update', exact: true }).press('Enter');
    await page
      .getByRole('group', { name: 'Recently saved activity', exact: true })
      .getByText('Known acknowledged update')
      .waitFor();
    await idle();

    assert.equal(writes.length, writeCount + 1);
    assert.equal(await draft.inputValue(), '');

    assert.equal(
      await page.getByRole('button', { name: 'Post update', exact: true }).isDisabled(),
      true,
    );

    assert.deepEqual(
      await page.evaluate(async () => {
        const current = window.activityWindow;
        const entry = current.page!.items[0];

        return Promise.all(
          [
            current.save(61, 'Refused new update'),
            current.save(61, 'Refused edit', entry.id),
            current.remove(entry),
          ].map((pending) =>
            pending.then(
              () => false,
              () => true,
            ),
          ),
        );
      }),
      [true, true, true],
    );

    assert.equal(
      writes.length,
      writeCount + 1,
      'Failed follow-up read cannot admit POST, PATCH or DELETE.',
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry activity', exact: true }).press('Enter');
    await idle();

    assert.equal(writes.length, writeCount + 1);

    assert.equal(
      await page.getByRole('button', { name: 'Post update', exact: true }).isEnabled(),
      true,
    );

    assert.equal(await page.evaluate(() => window.activityWindow.receipts.length), 0);

    // An acknowledged earlier edit cannot clear newer text typed during its response.
    await draft.fill('Earlier submitted text');
    mode = 'held-write';

    const post = page.getByRole('button', { name: 'Post update', exact: true }).press('Enter');

    await held(() => post, 'post response');

    const heldWrites = writes.length;

    assert.deepEqual(
      await page.evaluate(async () => {
        const current = window.activityWindow;
        const entry = current.page!.items[0];

        return Promise.all(
          [
            current.save(61, 'Concurrent refused update'),
            current.save(61, 'Concurrent refused edit', entry.id),
            current.remove(entry),
          ].map((pending) =>
            pending.then(
              () => false,
              () => true,
            ),
          ),
        );
      }),
      [true, true, true],
    );

    assert.equal(writes.length, heldWrites, 'One owner admits at most one in-flight mutation.');

    await draft.fill('Newer independent text');
    mode = 'ready';
    release();
    await post;
    await idle();

    assert.equal(await draft.inputValue(), 'Newer independent text');

    // Known delete retires only its retained row and restores a real surviving neighbor.
    mode = 'held-write';

    const deleted = await first();
    const deleteCount = writes.length;

    const deletion = rows
      .first()
      .getByRole('button', { name: 'Delete', exact: true })
      .press('Enter');

    await held(() => deletion, 'delete response');

    const neighbor = await rows.nth(1).evaluate((node) => ({
      id: Number(node.dataset.activityId),
      offset: node.getBoundingClientRect().top,
    }));

    mode = 'ready';
    release();
    await deletion;
    await idle();

    assert.equal(writes.length, deleteCount + 1);
    assert.equal(await page.locator(`[data-activity-id="${deleted}"]`).count(), 0);

    const neighborOffset = await page
      .locator(`[data-activity-id="${neighbor.id}"]`)
      .evaluate((node) => node.getBoundingClientRect().top);

    if (Math.abs(neighborOffset - neighbor.offset) > 2)
      console.error(
        JSON.stringify({
          fixture: 'activity-delete-neighbor',
          width,
          deleted,
          neighbor,
          neighborOffset,
          state: await page.evaluate(() => ({
            restoration: window.activityWindow.restoration,
            first: window.activityWindow.page!.items[0]?.id,
            loading: window.activityWindow.page!.loading,
            error: window.activityWindow.page!.error,
            panel: document
              .querySelector<HTMLElement>('.task-activity-scroll')
              ?.getBoundingClientRect()
              .toJSON(),
            scrollTop: document.querySelector<HTMLElement>('.task-activity-scroll')?.scrollTop,
          })),
        }),
      );

    assert.ok(
      Math.abs(neighborOffset - neighbor.offset) <= 2,
      'Delete ACK preserves the surviving real-row pixel.',
    );

    assert.equal(await draft.inputValue(), 'Newer independent text');

    // The same receipt restoration also works away from the retained origin.
    await panel.evaluate((node) => {
      node.scrollTop = 700;
    });

    const middle = await rows.evaluateAll((elements) => {
      const viewport = elements[0]
        .closest<HTMLElement>('.task-activity-scroll')!
        .getBoundingClientRect();
      const index = elements.findIndex(
        (node) => node.getBoundingClientRect().bottom > Math.max(0, viewport.top),
      );

      return { deleted: Number(elements[index].dataset.activityId) };
    });

    mode = 'held-write';

    const middleCount = writes.length;

    const middleDeletion = page
      .locator(`[data-activity-id="${middle.deleted}"]`)
      .getByRole('button', { name: 'Delete', exact: true })
      .press('Enter');

    await held(() => middleDeletion, 'mid-window delete response');

    const middleNeighbor = await rows.evaluateAll((elements, deleted) => {
      const viewport = elements[0]
        .closest<HTMLElement>('.task-activity-scroll')!
        .getBoundingClientRect();

      const row = elements.find(
        (node) =>
          Number(node.dataset.activityId) !== deleted &&
          node.getBoundingClientRect().bottom > Math.max(0, viewport.top) &&
          node.getBoundingClientRect().top < Math.min(innerHeight, viewport.bottom),
      );

      return { id: Number(row!.dataset.activityId), offset: row!.getBoundingClientRect().top };
    }, middle.deleted);

    mode = 'ready';
    release();
    await middleDeletion;
    await idle();

    assert.equal(writes.length, middleCount + 1);
    assert.equal(await page.locator(`[data-activity-id="${middle.deleted}"]`).count(), 0);

    const afterMiddleOffset = await page
      .locator(`[data-activity-id="${middleNeighbor.id}"]`)
      .evaluate((node) => node.getBoundingClientRect().top);

    if (Math.abs(afterMiddleOffset - middleNeighbor.offset) > 2)
      console.error(
        JSON.stringify({
          fixture: 'activity-middle-delete-neighbor',
          width,
          middle,
          middleNeighbor,
          afterMiddleOffset,
          state: await page.evaluate(() => ({
            restoration: window.activityWindow.restoration,
            panel: document
              .querySelector<HTMLElement>('.task-activity-scroll')
              ?.getBoundingClientRect()
              .toJSON(),
            inner: document.querySelector<HTMLElement>('.task-activity-scroll')?.scrollTop,
            outer: document.querySelector<HTMLElement>('.task-editor-scroll')?.scrollTop,
          })),
        }),
      );

    assert.ok(
      Math.abs(afterMiddleOffset - middleNeighbor.offset) <= 2,
      'Mid-window delete preserves its real surviving neighbor.',
    );

    // New outer-scroller wheel/key intent supersedes the bookmark captured before a held read.
    for (const input of ['wheel', 'keydown']) {
      mode = 'held';

      const outerRead = page.evaluate(() => window.activityWindow.refresh());

      await held(() => outerRead, `outer ${input} read`);

      const latest = await panel.evaluate((node, input) => {
        const outer = node.closest<HTMLElement>('.task-editor-scroll');
        const oldTop = outer!.scrollTop;

        outer!.scrollTop = Math.max(0, oldTop - 60);

        if (input === 'wheel')
          outer!.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true }));
        else outer!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));

        const viewport = node.getBoundingClientRect();
        const row = [...node.querySelectorAll<HTMLElement>('[data-activity-id]')].find(
          (element) => element.getBoundingClientRect().bottom > viewport.top,
        );

        return {
          id: Number(row!.dataset.activityId),
          offset: row!.getBoundingClientRect().top,
          movement: oldTop - outer!.scrollTop,
        };
      }, input);

      assert.ok(latest.movement > 0, 'The owning editor actually scrolls before the response.');

      mode = 'ready';
      release();
      await outerRead;
      await idle();

      assert.ok(
        Math.abs(
          (await page
            .locator(`[data-activity-id="${latest.id}"]`)
            .evaluate((node) => node.getBoundingClientRect().top)) - latest.offset,
        ) <= 2,
        `New outer ${input} position is not replaced by the held read's old bookmark.`,
      );
    }

    // Denial clears rows and scalar receipts without discarding raw editor text.
    mode = 'denied';
    await refresh();

    assert.equal(await rows.count(), 0);

    assert.equal(
      await page.getByRole('group', { name: 'Recently saved activity', exact: true }).count(),
      0,
    );

    assert.equal(await draft.inputValue(), 'Newer independent text');

    assert.equal(
      await page.getByRole('button', { name: 'Post update', exact: true }).isDisabled(),
      true,
    );

    mode = 'ready';
    await refresh();

    // A held original route's mutation cannot dispatch after a same-account task replacement.
    await page.evaluate(() => {
      window.holdActivityHeaders = true;
      window.activityHeadersHeld = false;
    });

    const beforeWrite = writes.length;
    const oldWrite = page.evaluate(() =>
      window.activityWindow.save(61, 'Retired route').catch(() => null),
    );

    await page.waitForFunction(() => window.activityHeadersHeld);
    await replaceOwner('setTaskId', 62);
    await page.evaluate(() => {
      window.holdActivityHeaders = false;
      window.releaseActivityHeaders();
    });
    await oldWrite;

    assert.equal(writes.length, beforeWrite);
    assert.equal(await first(), 2000);
    assert.equal(await draft.inputValue(), '');

    await replaceOwner('setTaskId', 61);

    for (const mutation of ['PATCH', 'DELETE']) {
      await page.evaluate(() => {
        window.holdActivityHeaders = true;
        window.activityHeadersHeld = false;
      });

      const count = writes.length;

      const pending = page.evaluate(async (method) => {
        const entry = window.activityWindow.page!.items[0];

        await (
          method === 'PATCH'
            ? window.activityWindow.save(entry.taskId, 'Retired edit', entry.id)
            : window.activityWindow.remove(entry)
        ).catch(() => null);
      }, mutation);

      try {
        await page.waitForFunction(() => window.activityHeadersHeld);
      } catch (error) {
        console.error(
          JSON.stringify({
            fixture: 'activity-held-mutation-admission',
            width,
            mutation,
            state: await page.evaluate(() => ({
              page: {
                ...window.activityWindow.page,
                items: window.activityWindow.page!.items.map((item) => item.id),
              },
              buttons: [...document.querySelectorAll<HTMLButtonElement>('button')]
                .filter((button) => /Post update|Retry|Refresh|Load/.test(button.textContent))
                .map((button) => ({ text: button.textContent, disabled: button.disabled })),
            })),
            reads: reads.slice(-10),
            writes: writes.slice(-4),
          }),
        );

        throw error;
      }

      if (mutation === 'PATCH') await replaceOwner('replaceOwner');
      else await replaceOwner('setWorkspace', 7);

      await page.evaluate(() => {
        window.holdActivityHeaders = false;
        window.releaseActivityHeaders();
      });
      await pending;

      assert.equal(
        writes.length,
        count,
        `${mutation} cannot dispatch under a replaced account/workspace owner.`,
      );
    }

    await replaceOwner('setWorkspace', 6);

    // A late original workspace read cannot replace the accepted new workspace.
    mode = 'held';

    const oldRead = page.evaluate(() => window.activityWindow.refresh());

    await held(() => oldRead, 'workspace read');
    mode = 'ready';
    await replaceOwner('setWorkspace', 7);

    assert.equal(await first(), 2000);

    release();
    await oldRead;

    assert.equal(await first(), 2000);

    await replaceOwner('setWorkspace', 6);

    // Date-only control holds the original one-second cooldown; timers remain real.
    await page.clock.setFixedTime(new Date('2026-10-03T12:00:00Z'));
    mode = 'cooldown';
    await refresh();

    const cooldownReads = reads.length;

    await page.evaluate(() => window.activityWindow.refresh());

    assert.equal(reads.length, cooldownReads);

    assert.equal(
      await page.getByRole('button', { name: 'Waiting before retry', exact: true }).isDisabled(),
      true,
    );

    mode = 'ready';
    await page.clock.setFixedTime(new Date('2026-10-03T12:00:01.100Z'));
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].some(
        (button) => button.textContent === 'Retry activity' && !button.disabled,
      ),
    );
    await page.getByRole('button', { name: 'Retry activity', exact: true }).press('Enter');
    await idle();
    mode = 'ambiguous';
    missing = false;
    await moveToSuffix();
    mode = 'ready';
    await refresh();

    assert.deepEqual(errors, []);

    console.log(
      `${width}: actual 1,000-row reversible activity, 300 bound, pixel/draft, receipt/owner, denial and cooldown passed.`,
    );

    async function moveToSuffix() {
      mode = 'ready';

      for (let index = 0; index < 7; index++) await move('forward');

      mode = 'ambiguous';
      missing = false;
      await refresh();

      assert.equal(await rows.count(), 0, 'Failed ambiguous anchor authority proof retires rows.');
    }
  });
}

declare global {
  interface Window {
    holdActivityHeaders: boolean;
    activityHeadersHeld: boolean;
  }
}

declare global {
  interface Window {
    activityRetiredWindow:
      | import('../../../src/features/shared/BoundedBoardWindow').BoundedBoardWindow<
          import('../../../src/models/kanban').TaskActivityEntryDto
        >
      | null;
    activityExpectedOwner:
      | { taskId: number | undefined; workspace: number; epoch: number }
      | { workspace: number | undefined; taskId: number; epoch: number }
      | { epoch: number; taskId: number; workspace: number };
  }
}
