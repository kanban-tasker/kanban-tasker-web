import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`checklist window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/checklistWindow.tsx"></script></body></html>',
    );

    const step = (id: number, workspace = 6) => ({
      id,
      taskId: 61,
      title: `Step ${id}${workspace === 7 ? ' other owner' : ''}`,
      position: id - 1,
      isComplete: id % 2 === 0,
    });

    const deadline = async (promise: Promise<unknown>, label: string) => {
      let timer!: NodeJS.Timeout;

      try {
        return await Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 8000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((origin) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };
    }, origin);

    let mode = 'ready';
    let version = 1;
    let held!: (value?: void) => void;
    let release!: (value?: void) => void;
    let proofMissing = false;
    const changedSteps = new Map();
    const removed = new Set();

    const reads: {
      workspace: number;
      cursor: string | null;
      anchor: number | undefined;
      before: number | undefined;
    }[] = [];

    const writes = [];
    const errors: string[] = [];
    const revision = () => `v${version}`;

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname.endsWith('/paging/capabilities'))
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'task-steps',
              'task-step-field-mutations-v1',
              'task-step-counts',
              'task-step-anchors',
              'task-step-before-anchors',
              'boards',
              'configured-columns',
            ],
          },
        });

      const workspace = Number(url.pathname.split('/')[4]);

      if (url.pathname.endsWith('/metadata'))
        return route.fulfill({ json: { id: 22, name: 'Board', workspaceId: workspace } });

      if (url.pathname.endsWith('/selection'))
        return route.fulfill({
          json: { selected: { id: 1, boardId: 22, name: 'Open' }, collectionVersion: revision() },
        });

      if (route.request().method() !== 'GET') {
        writes.push({
          path: url.pathname,
          method: route.request().method(),
          body: route.request().postDataJSON(),
        });

        if (mode === 'edit-rejected')
          return route.fulfill({
            status: 409,
            json: { detail: 'Step edit rejected. Your draft remains.' },
          });

        if (mode === 'held-delete') {
          held?.();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        if (route.request().method() === 'DELETE')
          removed.add(Number(url.pathname.split('/').at(-1)));
        else {
          assert.equal(route.request().method(), 'PATCH');
          const id = Number(url.pathname.split('/').at(-2));
          const current = changedSteps.get(id) ?? step(id, workspace);
          const body = route.request().postDataJSON();
          const completion = url.pathname.endsWith('/completion');
          if (!completion && body.expectedTitle !== current.title)
            return route.fulfill({ status: 409, json: { code: 'step_title_changed' } });
          const saved = completion ? { ...current, isComplete: body.isComplete }
            : { ...current, title: body.title };
          changedSteps.set(saved.id, saved);
        }

        version++;

        if (mode === 'ack-failure') mode = 'transient';

        return route.fulfill({
          json: route.request().method() === 'DELETE' ? {} : changedSteps.get(Number(url.pathname.split('/').at(-2))),
        });
      }

      if (/\/steps\/\d+$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').at(-1));
        return route.fulfill({ json: changedSteps.get(id) ?? step(id, workspace) });
      }
      assert.ok(url.pathname.endsWith('/steps'), url.pathname);
      assert.equal(url.searchParams.get('pageSize'), '50');

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorStepId')) || undefined;
      const before = Number(url.searchParams.get('beforeStepId')) || undefined;

      assert.ok(!anchor || !before);

      reads.push({ workspace, cursor, anchor, before });

      if (mode === 'held' || mode === 'held-owner') {
        held?.();
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (mode === 'denied')
        return route.fulfill({ status: 403, json: { detail: 'Checklist authority removed.' } });

      if (mode === 'transient')
        return route.fulfill({
          status: 503,
          json: { detail: 'Checklist temporarily unavailable.' },
        });

      if (mode === 'cooldown')
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          json: { detail: 'Wait before retry.' },
        });

      if (mode === 'ambiguous' && (anchor || before)) {
        proofMissing = true;

        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });
      }

      if (mode === 'ambiguous' && proofMissing)
        return route.fulfill({ status: 503, json: { detail: 'Authority proof unavailable.' } });

      if (mode === 'stale-once') {
        mode = 'ready';
        version++;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (mode === 'stale' || (cursor && cursor.split(':')[1] !== revision()))
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      const all =
        workspace === 7
          ? [2000]
          : Array.from({ length: 1000 }, (_, index) => index + 1).filter((id) => !removed.has(id));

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
      const ids = all.slice(start, end);

      return route.fulfill({
        json: {
          items: ids.map((id) => changedSteps.get(id) ?? step(id, workspace)),
          collectionVersion: revision(),
          totalCount: cursor ? null : all.length,
          stepCounts: cursor
            ? null
            : {
                completedCount: all.filter((id) => (changedSteps.get(id) ?? step(id)).isComplete)
                  .length,
              },
          isAnchoredWindow: Boolean(anchor || before),
          nextCursor: before
            ? start > 0
              ? `${Math.max(0, start - 50)}:${revision()}`
              : null
            : start + ids.length < all.length
              ? `${start + ids.length}:${revision()}`
              : null,
        },
      });
    });

    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));

    const rows = page.locator('[data-step-id]');
    const panel = page.getByRole('group', { name: 'Checklist steps', exact: true });

    const idle = () =>
      page.waitForFunction(() => {
        const state = window.checklistWindow.state;

        return state && !state.loading && (state.loaded || state.error);
      });

    const refresh = async () => {
      await page.evaluate(() => window.checklistWindow.refresh());
      await idle();
    };

    const first = async () => Number(await rows.first().getAttribute('data-step-id'));
    const last = async () => Number(await rows.last().getAttribute('data-step-id'));

    const move = async (direction: string) => {
      const previous = direction === 'forward' ? await last() : await first();

      await panel.evaluate((node, direction) => {
        node.scrollTop = direction === 'forward' ? node.scrollHeight : 0;
      }, direction);
      await page
        .getByRole('button', {
          name: direction === 'forward' ? 'More steps' : 'Earlier steps',
          exact: true,
        })
        .click();

      try {
        await page.waitForFunction(
          ({ direction, previous }) => {
            const state = window.checklistWindow.state;

            return (
              state?.loaded &&
              !state.loading &&
              (direction === 'forward' ? state.items.at(-1)?.id : state.items[0]?.id) !== previous
            );
          },
          { direction, previous },
        );
      } catch (error) {
        console.error(
          'Checklist continuation diagnostic',
          JSON.stringify({
            width,
            direction,
            previous,
            mode,
            reads: reads.slice(-12),
            errors,
            actual: await page.evaluate(() => {
              const state = window.checklistWindow.state;
              const panel = document.querySelector<HTMLElement>('[aria-label="Checklist steps"]');

              return {
                loading: state!.loading,
                loaded: state!.loaded,
                error: state!.error,
                first: state!.items[0]?.id,
                last: state!.items.at(-1)?.id,
                count: state!.items.length,
                hasMore: state!.hasMore,
                hasPrevious: state!.hasPrevious,
                scrollTop: panel?.scrollTop,
                visibleText: panel?.textContent?.slice(-500),
                rowIds: [...document.querySelectorAll<HTMLElement>('[data-step-id]')].map((row) =>
                  row.getAttribute('data-step-id'),
                ),
              };
            }),
          }),
        );

        throw error;
      }

      assert.ok((await rows.count()) <= 300);
    };

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await idle();
    await panel.scrollIntoViewIfNeeded();

    assert.equal(await first(), 1);
    assert.equal(await rows.count(), 50);

    assert.equal(
      await panel.evaluate(
        (node) => node.clientHeight <= 320 && getComputedStyle(node).overflowY === 'auto',
      ),
      true,
    );

    await page
      .getByRole('textbox', { name: 'New step', exact: true })
      .fill('Independent pending draft');
    await page
      .locator('.task-editor-steps')
      .getByRole('button', { name: 'Add', exact: true })
      .click();

    const budget = reads.length;

    for (let turn = 0; turn < 30 && (await last()) !== 1000; turn++) await move('forward');

    assert.equal(await last(), 1000);
    assert.ok((await rows.count()) <= 300);
    assert.ok(reads.length - budget <= 30, 'One bounded page per forward intent');

    for (let turn = 0; turn < 30 && (await first()) !== 1; turn++) await move('backward');

    assert.equal(await first(), 1);

    assert.equal(
      await page
        .locator('.task-editor-step-row input')
        .evaluateAll(
          (inputs) =>
            inputs.filter(
              (input) => (input as HTMLInputElement).value === 'Independent pending draft',
            ).length,
        ),
      1,
    );

    await page.locator('.task-editor-steps').getByText('500/1001', { exact: true }).waitFor();

    // Natural gestures use the same finite viewport, without a reset/start command.
    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 700, bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        !window.checklistWindow.state!.loading &&
        window.checklistWindow.state!.items.at(-1)!.id > 300,
    );
    await panel.focus();
    await panel.evaluate((node) => {
      node.scrollTop = 0;
    });
    await panel.press('PageUp');
    await page.waitForFunction(
      () =>
        !window.checklistWindow.state!.loading && window.checklistWindow.state!.items[0].id === 1,
    );

    // Latest actual upward input wins while a forward page is held.
    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    mode = 'held';

    const entered = new Promise((resolve) => {
      held = resolve;
    });

    await page.getByRole('button', { name: 'More steps', exact: true }).click();
    await deadline(entered, 'held forward page');
    await panel.evaluate((node) => {
      node.scrollTop = 7;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: -700, bubbles: true }));
    });

    const latest = await rows.first().boundingBox();

    mode = 'ready';
    release();
    await idle();

    const afterHeld = await rows.first().boundingBox();

    assert.equal(await first(), 1);

    assert.ok(
      Math.abs(afterHeld!.y - latest!.y) <= 2,
      `Held upward pixel: before=${latest!.y}, after=${afterHeld!.y}, scroll=${await panel.evaluate((node) => node.scrollTop)}`,
    );

    // Edited scalar survives eviction and re-entry; failed write is never replayed by paging.
    const edit = page.getByRole('textbox', { name: 'Step 1 title', exact: true });

    mode = 'edit-rejected';
    await edit.fill('Independent saved-row edit');
    await page.getByRole('textbox', { name: 'New step', exact: true }).focus();
    await page.getByText('Step edit rejected. Your draft remains.', { exact: true }).waitFor();

    assert.equal(writes.length, 1);

    mode = 'ready';

    for (let turn = 0; turn < 8 && (await first()) === 1; turn++) await move('forward');

    assert.ok((await first()) > 1, 'Dirty scalar is independent of evicted discovery rows');
    assert.equal(writes.length, 1, 'Paging does not retry a dirty scalar');

    await page.locator('.task-editor-save-action').click();
    await page.getByText(/Finish saving your checklist edits/).waitFor();

    assert.equal(writes.length, 1, 'Save cannot overlook evicted dirty identities');

    for (let turn = 0; turn < 8 && (await first()) !== 1; turn++) await move('backward');

    assert.equal(await first(), 1);
    assert.equal(await edit.inputValue(), 'Independent saved-row edit');

    await page.getByRole('button', { name: 'Retry unsaved steps', exact: true }).click();
    await idle();

    assert.equal(writes.length, 2);

    mode = 'transient';
    await refresh();

    assert.equal(await edit.inputValue(), 'Independent saved-row edit');
    assert.equal(writes.length, 2);

    mode = 'ready';
    await refresh();
    await page
      .getByRole('button', { name: 'Delete step: Independent pending draft', exact: true })
      .click();

    const beforeAck = writes.length;

    mode = 'ack-failure';
    await page
      .getByRole('checkbox', { name: 'Complete step: Independent saved-row edit', exact: true })
      .check();
    await page.getByText('Checklist temporarily unavailable.', { exact: true }).waitFor();

    assert.equal(writes.length, beforeAck + 1);

    assert.equal(
      await page
        .getByRole('checkbox', { name: 'Complete step: Independent saved-row edit', exact: true })
        .isChecked(),
      true,
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await idle();

    assert.equal(writes.length, beforeAck + 1, 'Read Retry never replays accepted mutation');

    mode = 'ack-failure';
    await page
      .getByRole('button', { name: 'Delete step: Independent saved-row edit', exact: true })
      .click();
    await page.getByText('Checklist temporarily unavailable.', { exact: true }).waitFor();

    assert.equal(await first(), 2);
    assert.equal(await page.evaluate(() => window.checklistWindow.state!.totalCount), 999);

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await idle();

    assert.equal(writes.length, beforeAck + 2);

    // A held deletion must use the latest real neighbor and accepted DOM, not
    // the pre-write offset or the old rendered list with the same first ID.
    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((node) => {
      const row = node.querySelector<HTMLElement>('[data-step-id="10"]');

      node.scrollTop += row!.getBoundingClientRect().top - node.getBoundingClientRect().top;
    });
    mode = 'held-delete';

    const deleteEntered = new Promise((resolve) => {
      held = resolve;
    });
    const afterDeleteVersion = `v${version + 1}`;

    await page.getByRole('button', { name: 'Delete step: Step 10', exact: true }).click();
    await deadline(deleteEntered, 'held delete');
    await panel.evaluate((node) => {
      node.scrollTop += 12;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
    });

    const latestNeighbor = await page.locator('[data-step-id="11"]').boundingBox();

    mode = 'ready';
    release();
    await page.waitForFunction(
      (version) =>
        window.checklistWindow.state!.collectionVersion === version &&
        !window.checklistWindow.state!.loading,
      afterDeleteVersion,
    );
    await page.locator('[data-step-id="10"]').waitFor({ state: 'detached' });

    const acceptedNeighbor = await page.locator('[data-step-id="11"]').boundingBox();

    assert.ok(
      Math.abs(acceptedNeighbor!.y - latestNeighbor!.y) <= 2,
      `Held-delete latest neighbor before=${latestNeighbor!.y}, after=${acceptedNeighbor!.y}`,
    );

    assert.equal(
      writes.length,
      beforeAck + 3,
      'A held ACK is never replayed during its read proof',
    );

    mode = 'stale-once';

    const before409 = reads.length;

    await refresh();

    assert.ok(reads.length - before409 <= 7);
    assert.equal(await page.evaluate(() => window.checklistWindow.state!.error), null);

    mode = 'stale';

    const staleBudget = reads.length;

    await refresh();

    assert.equal(reads.length - staleBudget, 2);
    assert.ok((await rows.count()) > 0);

    assert.equal(
      await page.getByRole('checkbox', { name: 'Complete step: Step 2', exact: true }).isEnabled(),
      false,
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Refresh steps', exact: true }).click();
    await idle();

    // Hold only Date's wall clock, not timers/animation. CI may take longer
    // than Retry-After to query the button; expiration is a separate intent.
    const cooldownClock = Date.now();

    await page.clock.setFixedTime(cooldownClock);
    mode = 'cooldown';
    await refresh();

    const during = reads.length;

    await panel.evaluate((node) =>
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 1000, bubbles: true })),
    );

    assert.equal(reads.length, during);

    assert.equal(
      await page.getByRole('button', { name: 'Waiting before retry', exact: true }).isEnabled(),
      false,
    );

    mode = 'ready';
    await page.clock.setFixedTime(cooldownClock + 1100);
    await page.getByRole('button', { name: 'Retry steps', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await idle();
    await page.clock.setSystemTime(Date.now());

    for (let turn = 0; turn < 8 && (await first()) < 200; turn++) await move('forward');

    mode = 'ambiguous';
    await panel.evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.getByRole('button', { name: 'Earlier steps', exact: true }).click();
    await page
      .getByText('Checklist access could not be confirmed. Retry steps.', { exact: true })
      .waitFor();

    assert.equal(await rows.count(), 0);
    assert.equal(await page.evaluate(() => window.checklistWindow.state!.stepCounts), null);

    mode = 'ready';
    proofMissing = false;
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await idle();
    mode = 'denied';
    await refresh();

    assert.equal(await rows.count(), 0);

    mode = 'ready';
    await refresh();

    mode = 'held-owner';

    const enteredOwner = new Promise((resolve) => {
      held = resolve;
    });

    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.getByRole('button', { name: 'More steps', exact: true }).click();
    await deadline(enteredOwner, 'held old owner');
    mode = 'ready';
    await page.evaluate(() => window.checklistWindow.setWorkspace(7));
    await page.waitForFunction(() => window.checklistWindow.state?.items[0]?.id === 2000);
    release();
    await idle();

    assert.equal(await rows.count(), 1);
    assert.equal(await first(), 2000);
    assert.deepEqual(errors, []);

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    console.log(
      `${width}: actual checklist1000 forward/reverse300 bound, gesture/latest-input, draft, ACK/no-replay,409/403/404/429/503 and owner fences passed.`,
    );
  });
}
