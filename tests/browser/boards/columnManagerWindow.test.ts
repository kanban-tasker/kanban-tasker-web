import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`column manager window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/columns',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/columnManager.tsx"></script></body></html>',
    );

    const column = (id: number) => ({
      id,
      boardId: 22,
      columnName: `Column ${id}`,
      position: id,
      maxTaskLimit: 7,
      width: 390,
      colorHex: '#123456',
      isArchive: false,
      isCompleted: true,
      isFuture: true,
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

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    let mode = 'ready';
    let revision = 'v1';
    let held!: (value?: void) => void;
    let release!: (value?: void) => void;
    let proofMissing = false;
    let removedId: number;
    const reads: string[] = [];
    const writes: { path: string; body: { moves?: { columnId: number; direction: number }[] } }[] =
      [];
    const errors: string[] = [];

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
              'configured-columns',
              'configured-column-details',
              'column-mutations',
              'configured-column-by-id',
              ...(mode === 'unsupported' ? [] : ['configured-column-anchors']),
            ],
          },
        });

      const workspace = Number(url.pathname.split('/')[4]);

      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();

        writes.push({ path: url.pathname, body });

        assert.equal(body.collectionVersion, revision);

        if (mode === 'unknown')
          return route.fulfill({ status: 503, json: { detail: 'Write outcome unavailable.' } });

        if (url.pathname.endsWith('/remove')) removedId = Number(url.pathname.split('/').at(-2));

        revision = `v${Number(revision.slice(1)) + 1}`;

        return route.fulfill({
          json: {
            column: body.column ? { ...body.column, id: body.column.id || 1001 } : null,
            collectionVersion: revision,
          },
        });
      }

      reads.push(url.pathname + url.search);

      if (url.pathname.endsWith('/selection'))
        return route.fulfill({
          json: {
            selected: {
              id: Number(url.searchParams.get('columnId')),
              boardId: 22,
              details: column(Number(url.searchParams.get('columnId'))),
            },
            collectionVersion: mode === 'selection-mismatch' ? 'v999' : revision,
          },
        });

      assert.ok(url.pathname.endsWith('/configured-columns'), `Unexpected request ${url.pathname}`);
      assert.equal(url.searchParams.get('pageSize'), '50');

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorColumnId')) || undefined;
      const before = Number(url.searchParams.get('beforeColumnId')) || undefined;

      assert.ok(!anchor || !before, 'One exact real-ID direction');

      const query = url.searchParams.get('query') || '';

      const start = cursor
        ? Number(cursor.split(':')[1])
        : before
          ? Math.max(1, before - 50)
          : (anchor ?? 1);

      if (
        (mode === 'held' && start === 301) ||
        (mode === 'held-owner' && start === 51) ||
        (mode === 'held-query' && start === 51)
      ) {
        held?.();
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (mode === 'denied' && cursor)
        return route.fulfill({ status: 403, json: { detail: 'Workspace permission removed.' } });

      if (mode === 'rate' && cursor)
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          json: { detail: 'Too many requests.' },
        });

      if ((mode === 'transient' && cursor) || mode === 'ack-read-failed')
        return route.fulfill({ status: 503, json: { detail: 'Column read unavailable.' } });

      if (mode === 'ambiguous' && before) {
        proofMissing = true;

        return route.fulfill({
          status: 404,
          json: { code: 'paging_resource_not_found', detail: 'Collection or anchor unavailable.' },
        });
      }

      if (mode === 'ambiguous' && proofMissing)
        return route.fulfill({
          status: 503,
          json: { detail: 'Authority could not be confirmed.' },
        });

      if (mode === 'stale' || (cursor && cursor.split(':')[2] !== revision))
        return route.fulfill({
          status: 409,
          json: { code: 'paging_collection_changed', detail: 'Collection changed.' },
        });

      const end = before ? before - 1 : Math.min(1000, start + (mode === 'oversize' ? 50 : 49));

      const ids =
        workspace === 7
          ? [2000]
          : query
            ? [900]
            : Array.from(
                { length: Math.max(0, end - start + 1) },
                (_, index) => start + index,
              ).filter((id) => id !== removedId);

      return route.fulfill({
        json: {
          items: ids.map((id) => ({
            id,
            boardId: 22,
            details: column(id + (mode === 'wrong-details' ? 1 : 0)),
          })),
          totalCount: cursor ? null : workspace === 7 || query ? 1 : removedId ? 999 : 1000,
          collectionVersion: revision,
          isAnchoredWindow: Boolean(anchor || before),
          nextCursor:
            workspace === 7 || query
              ? null
              : before
                ? start > 1
                  ? `b:${Math.max(1, start - 50)}:${revision}`
                  : null
                : end < 1000
                  ? `f:${end + 1}:${revision}`
                  : null,
        },
      });
    });

    page.on('pageerror', (error) => errors.push(error.message));

    const rows = page.locator('[data-column-id]');
    const scroll = page.getByLabel('Managed columns', { exact: true });

    const settled = () =>
      page.waitForFunction(() =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].some(
          (button) =>
            (button.textContent === 'Refresh columns' && !button.disabled) ||
            (button.textContent === 'Retry columns' && !button.disabled),
        ),
      );

    const changed = (edge: string, id: number) =>
      page.waitForFunction(
        ({ edge, id }) => {
          const items = document.querySelectorAll<HTMLElement>('[data-column-id]');

          return (
            items.length &&
            Number(
              items[edge === 'first' ? 0 : items.length - 1].getAttribute('data-column-id'),
            ) !== id
          );
        },
        { edge, id },
      );

    const forward = async () => {
      const last = Number(await rows.last().getAttribute('data-column-id'));

      await scroll.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
      await changed('last', last);
      await settled();

      assert.ok((await rows.count()) <= 300);
    };

    const open = async (suffix = '') => {
      await page.goto(`${origin}/columns${suffix}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByText('50 of 1000 matching columns', { exact: true }).waitFor();
      await settled();
    };

    await open('?initial=900');

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Column 900',
      'Off-page editor is independently exact',
    );

    assert.equal(await page.locator('[data-column-id="900"]').count(), 0);

    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Keep off-page draft');

    let forwardCount = 0;

    while (Number(await rows.last().getAttribute('data-column-id')) < 1000) {
      assert.ok(++forwardCount <= 32, 'Finite forward read budget');

      await forward();
    }

    assert.equal(await rows.count(), 300);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Keep off-page draft',
    );

    let reverseCount = 0;

    while (Number(await rows.first().getAttribute('data-column-id')) > 1) {
      assert.ok(++reverseCount <= 32, 'Finite reverse read budget');

      const first = Number(await rows.first().getAttribute('data-column-id'));

      await scroll.evaluate((node) => {
        node.scrollTop = 0;
      });
      await page.getByRole('button', { name: 'Earlier columns', exact: true }).click();
      await changed('first', first);
      await settled();

      assert.ok((await rows.count()) <= 300);
    }

    assert.equal(await page.getByText('300 of 1000 matching columns', { exact: true }).count(), 1);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Keep off-page draft',
    );

    assert.equal(writes.length, 0);

    for (let index = 0; index < 8; index++) await forward();

    const position = await scroll.evaluate((node) => {
      const top = node.getBoundingClientRect().top;
      const row = [...node.querySelectorAll<HTMLElement>('[data-column-id]')].find(
        (item) => item.getBoundingClientRect().bottom > top,
      );

      return { id: Number(row!.dataset.columnId), offset: row!.getBoundingClientRect().top };
    });

    revision = 'v2';

    const recoveryReads = reads.length;

    await page.getByRole('button', { name: 'Refresh columns', exact: true }).click();
    await settled();

    assert.equal(
      reads.length - recoveryReads,
      6,
      'Deep refresh refills at most300 using six50-row reads',
    );

    assert.ok(
      Math.abs(
        (await page
          .locator(`[data-column-id="${position.id}"]`)
          .evaluate((node) => node.getBoundingClientRect().top)) - position.offset,
      ) < 2,
    );

    assert.equal(
      await page.getByRole('button', { name: 'Save column', exact: true }).isDisabled(),
      true,
      'Old exact draft revision cannot write',
    );

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Keep off-page draft',
    );

    revision = 'v3';

    const automaticReads = reads.length;

    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await settled();

    assert.equal(
      reads.length - automaticReads,
      7,
      'One issued-cursor409 plus six bounded matching-revision refill pages',
    );

    assert.equal(
      await page.getByRole('button', { name: 'Retry columns', exact: true }).count(),
      0,
      'Healthy revision recovery needs no manual restart',
    );

    mode = 'stale';

    const staleReads = reads.length;

    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await page.getByRole('button', { name: 'Retry columns', exact: true }).waitFor();

    assert.equal(
      reads.length - staleReads,
      2,
      'An always-changing collection gets only one automatic rebase',
    );

    assert.equal(await rows.count(), 300);
    assert.equal(writes.length, 0);

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    await open();
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 900, bubbles: true }));
    });
    await changed('last', 50);
    await settled();
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await scroll.focus();
    await page.keyboard.press('End');
    await changed('last', 100);
    await settled();

    assert.equal(
      await rows.last().getAttribute('data-column-id'),
      '150',
      'Actual wheel and keyboard continuations reach the next pages',
    );

    await open();

    for (let index = 0; index < 5; index++) await forward();

    mode = 'held';

    let enter!: (value?: void) => void;
    const entered = new Promise((resolve) => {
      enter = resolve;
    });

    held = enter;
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await deadline(entered, 'held continuation');

    const upward = await scroll.evaluate((node) => {
      node.scrollTop = 7;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: -900, bubbles: true }));

      const row = node.querySelector<HTMLElement>('[data-column-id="1"]');

      return row!.getBoundingClientRect().top;
    });

    mode = 'ready';
    release();
    await settled();

    assert.equal(await rows.first().getAttribute('data-column-id'), '1');

    assert.ok(
      Math.abs((await rows.first().evaluate((node) => node.getBoundingClientRect().top)) - upward) <
        2,
      'New upward input retains real ID/pixel during held read',
    );

    await open();
    mode = 'held-owner';

    const ownerEntered = new Promise((resolve) => {
      held = resolve;
    });

    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await deadline(ownerEntered, 'held old owner');
    mode = 'ready';
    await page.evaluate(() => window.selectColumnWorkspace(7));
    await page.getByText('1 of 1 matching columns', { exact: true }).waitFor();
    release();
    await settled();

    assert.deepEqual(
      await rows.evaluateAll((nodes) => nodes.map((node) => Number(node.dataset.columnId))),
      [2000],
    );

    await open();
    mode = 'held-query';

    const queryEntered = new Promise((resolve) => {
      held = resolve;
    });

    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await deadline(queryEntered, 'held old query');
    mode = 'ready';
    await page.getByRole('textbox', { name: 'Search columns', exact: true }).fill('Column 900');
    await page.getByText('1 of 1 matching columns', { exact: true }).waitFor();
    release();
    await settled();

    assert.deepEqual(
      await rows.evaluateAll((nodes) => nodes.map((node) => Number(node.dataset.columnId))),
      [900],
    );

    await open();
    await rows.first().getByRole('button', { name: 'Edit column', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Protected draft');
    mode = 'transient';
    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await page.getByText('Column read unavailable.', { exact: true }).waitFor();

    assert.equal(await rows.count(), 50);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Protected draft',
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();
    mode = 'denied';
    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await page.getByText('Workspace permission removed.', { exact: true }).waitFor();

    assert.equal(await rows.count(), 0);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Protected draft',
    );

    assert.equal(
      await page.getByRole('button', { name: 'Save column', exact: true }).isDisabled(),
      true,
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    assert.equal(await rows.count(), 50);

    // Hold Date only: real timers and rendering still run, while the assertion
    // remains inside the original one-second cooldown regardless of host load.
    const cooldownClock = Date.now();

    await page.clock.setFixedTime(cooldownClock);
    mode = 'rate';
    await page.getByRole('button', { name: 'Load more columns', exact: true }).click();
    await page
      .getByText('Too many requests. Wait for the cooldown, then retry.', { exact: true })
      .waitFor();

    const rateReads = reads.length;

    await scroll.evaluate((node) => {
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 900, bubbles: true }));
    });

    const retryDisabled = await page
      .getByRole('button', { name: 'Retry columns', exact: true })
      .isDisabled();

    if (!retryDisabled)
      console.error(
        JSON.stringify({
          fixture: 'column-manager-cooldown',
          width,
          now: await page.evaluate(() => Date.now()),
          expectedRetryAt: cooldownClock + 1000,
          cooldownClock,
          readsBefore: rateReads,
          readsAfter: reads.length,
        }),
      );

    assert.equal(retryDisabled, true);
    assert.equal(reads.length, rateReads);

    mode = 'ready';
    await page.clock.setFixedTime(cooldownClock + 1100);
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    assert.equal(reads.length, rateReads + 1, 'One explicit read after cooldown');

    await page.clock.setSystemTime(Date.now());

    for (let index = 0; index < 8; index++) await forward();

    mode = 'ambiguous';
    await scroll.evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.getByRole('button', { name: 'Earlier columns', exact: true }).click();
    await page
      .getByText('Column access could not be confirmed. Retry columns.', { exact: true })
      .waitFor();

    assert.equal(await rows.count(), 0, '404 plus failed authority proof retires protected rows');

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Protected draft',
    );

    mode = 'ready';
    proofMissing = false;
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    await rows.first().getByRole('button', { name: 'Move down', exact: true }).click();

    assert.equal(
      await page.getByRole('button', { name: 'Load more columns', exact: true }).isDisabled(),
      true,
    );

    await page.getByRole('button', { name: 'Save order', exact: true }).click();
    await page.waitForFunction(() => window.changes === 1);

    assert.deepEqual(writes[0].body.moves, [{ columnId: 1, direction: 1 }]);
    assert.equal(writes.length, 1);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Protected draft',
      'Order ACK cannot discard an independent unsaved editor',
    );

    assert.equal(
      await page.getByRole('button', { name: 'Save column', exact: true }).isDisabled(),
      true,
      'Order revision leaves older independent draft fenced',
    );

    await rows.first().getByRole('button', { name: 'Edit column', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Known saved');
    mode = 'ack-read-failed';
    await page.getByRole('button', { name: 'Save column', exact: true }).click();
    await page
      .getByText('Saved, but the column refresh failed. Retry columns before continuing.', {
        exact: true,
      })
      .waitFor();

    assert.equal(writes.length, 2);
    assert.equal(await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), '');

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    assert.equal(writes.length, 2);

    const directReads = reads.length;

    assert.equal(
      (await page.evaluate(() => window.readColumnWindow({ anchorColumnId: 0 }))).accepted,
      false,
    );

    assert.equal(
      (
        await page.evaluate(() =>
          window.readColumnWindow({ anchorColumnId: 900, beforeColumnId: 900 }),
        )
      ).accepted,
      false,
    );

    assert.equal(reads.length, directReads);

    assert.deepEqual(
      (await page.evaluate(() => window.readColumnWindow({ anchorColumnId: 900 }))).ids,
      Array.from({ length: 50 }, (_, index) => 900 + index),
    );

    assert.deepEqual(
      (await page.evaluate(() => window.readColumnWindow({ beforeColumnId: 900 }))).ids,
      Array.from({ length: 50 }, (_, index) => 850 + index),
    );

    mode = 'oversize';

    assert.equal(
      (await page.evaluate(() => window.readColumnWindow({ anchorColumnId: 900 }))).accepted,
      false,
    );

    mode = 'wrong-details';

    assert.equal(
      (await page.evaluate(() => window.readColumnWindow({ anchorColumnId: 900 }))).accepted,
      false,
    );

    mode = 'selection-mismatch';
    await open('?initial=900');
    await page
      .getByText('Columns changed. Refresh before opening this editor.', { exact: true })
      .waitFor();

    assert.equal(
      await page.getByRole('button', { name: 'Add column', exact: true }).isDisabled(),
      true,
      'Independent selection must match discovery revision',
    );

    assert.equal(writes.length, 2);

    mode = 'unsupported';
    await page.reload();
    await page
      .getByText('Reversible column management is not available on this server yet.', {
        exact: true,
      })
      .waitFor();

    assert.equal(await rows.count(), 0);

    assert.equal(
      await page.getByRole('button', { name: 'Add column', exact: true }).isDisabled(),
      true,
    );

    mode = 'ready';
    await open();
    await rows.nth(1).getByRole('button', { name: 'Edit column', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Keep neighbor editor');
    await scroll.evaluate((node) => {
      node.scrollTop = 0;
    });
    await rows
      .first()
      .getByRole('button', { name: 'Delete column and tasks', exact: true })
      .click();
    mode = 'ack-read-failed';
    await page
      .getByRole('alert')
      .filter({ hasText: 'Delete “Column 1”' })
      .getByRole('button', { name: 'Delete column and tasks', exact: true })
      .click();
    await page
      .getByText('Saved, but the column refresh failed. Retry columns before continuing.', {
        exact: true,
      })
      .waitFor();

    assert.equal(
      await page.locator('[data-column-id="1"]').count(),
      0,
      'Known removed visible row cannot remain a protected anchor',
    );

    assert.equal(await rows.first().getAttribute('data-column-id'), '2');
    assert.equal(await page.getByText('49 of 999 matching columns', { exact: true }).count(), 1);

    assert.equal(
      await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(),
      'Keep neighbor editor',
    );

    assert.equal(writes.length, 3);

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry columns', exact: true }).click();
    await settled();

    assert.equal(
      writes.length,
      3,
      'Known delete ACK is never replayed after a failed follow-up read',
    );

    assert.equal(await rows.first().getAttribute('data-column-id'), '2');

    assert.equal(
      await page.getByRole('button', { name: 'Save column', exact: true }).isDisabled(),
      true,
      'Independent raw draft remains version-fenced after delete',
    );

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    assert.deepEqual(errors, []);

    console.log(
      `Actual column manager ${width}px passed1000 forward/back<=300, ID/pixel held input, exact offpage drafts, revision/owner/query/auth/cooldown and acknowledged one-write recovery.`,
    );
  });
}
