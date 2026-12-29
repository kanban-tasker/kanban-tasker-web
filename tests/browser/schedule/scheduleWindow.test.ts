import assert from 'node:assert/strict';
import { expect, test, type Route } from '../../support/playwright';

test.use({ timezoneId: 'America/New_York' });

for (const width of [390, 1280]) {
  test(`schedule window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/scheduleWindow.tsx"></script></body></html>',
    );

    const projectionId = '00000000-0000-4000-8000-000000000001';
    const cpuRate = Number(process.env.SCHEDULE_WINDOW_CPU_RATE ?? 1);

    assert.ok(Number.isInteger(cpuRate) && cpuRate >= 1 && cpuRate <= 4);

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
      window.addEventListener(
        'wheel',
        (event) => {
          window.schedulerWheelAt = Date.now();
          window.schedulerWheelTrusted = event.isTrusted;
        },
        { capture: true },
      );
    }, origin);

    const reads: { cursor: string | null; anchor: number; before: number }[] = [];
    const errors: string[] = [];
    let mode = 'ready';
    let release!: (value?: void) => void;
    let held: boolean;
    let originalRange;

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
              'schedule',
              'schedule-occurrence-ordinals',
              'schedule-occurrence-anchors',
              'schedule-occurrence-before-anchors',
              'boards',
              'configured-columns',
            ],
          },
        });

      if (url.pathname === '/api/v1/workspaces/1/boards')
        return route.fulfill({
          json: {
            items: [{ id: 7, workspaceId: 1, name: 'Fixture board' }],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
          },
        });

      if (url.pathname.endsWith('/tasks/61/metadata'))
        return route.fulfill({
          json: {
            id: 61,
            workspaceId: 1,
            boardId: 7,
            title: 'Canonical scheduled task',
            category: 'Open',
            description: '',
            tags: '',
          },
        });

      assert.equal(url.pathname, '/api/v1/agenda/schedule');
      assert.equal(url.searchParams.get('pageSize'), '50');

      const range = [url.searchParams.get('from'), url.searchParams.get('to')];

      assert.match(range[0]!, /-0[45]:00$/);

      originalRange ??= range;

      assert.deepEqual(range, originalRange);

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorOccurrenceOrdinal'));
      const before = Number(url.searchParams.get('beforeOccurrenceOrdinal'));

      if (cursor || anchor || before) {
        assert.equal(url.searchParams.get('projectionId'), projectionId);
        assert.equal(url.searchParams.get('collectionVersion'), 'v1');
      }

      const capturedMode = mode;

      reads.push({ cursor, anchor, before });

      if (capturedMode === 'held') {
        mode = 'ready';
        held = true;
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (capturedMode === 'denied')
        return route.fulfill({ status: 403, json: { message: 'Access removed' } });

      if (capturedMode === 'failed')
        return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });

      if (capturedMode === 'stale')
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      const start = cursor
        ? Number(cursor)
        : anchor
          ? anchor - 1
          : before
            ? Math.max(0, before - 51)
            : 0;

      const end = before ? before - 1 : Math.min(1000, start + 50);

      const items = Array.from({ length: end - start }, (_, at) => {
        const ordinal = start + at + 1;
        const begins = new Date(Date.parse(range[0]!) + (120 + ordinal) * 60_000).toISOString();

        return {
          id: `occurrence-${1001 - ordinal}`,
          projectionOrdinal: ordinal,
          taskId: 61,
          workspaceId: 1,
          boardId: 7,
          title: `Scheduled ordinal ${ordinal}`,
          sourceType: 'Task',
          descriptionPreview: '',
          workspaceName: 'Fixture',
          boardName: 'Fixture board',
          columnName: 'Open',
          tags: '',
          priority: 'None',
          colorKey: 'None',
          kind: 'Due',
          startsAt: begins,
          endsAt: begins,
          isAllDay: false,
          isCompleted: false,
          isArchived: false,
          isOverdue: false,
          isRecurring: ordinal % 7 === 0,
          recurrenceKind: 'Weekly',
          recurrenceInterval: 1,
        };
      });

      const payload = {
        items,
        projectionId,
        collectionVersion: 'v1',
        totalCount: cursor ? null : 1000,
        isAnchoredWindow: Boolean(anchor || before),
        nextCursor: before ? (start ? String(start) : null) : end < 1000 ? String(end) : null,
      };

      return route.fulfill({ json: payload });
    });

    if (cpuRate > 1) {
      const session = await context.newCDPSession(page);

      await session.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
    }

    page.on('pageerror', (error) => errors.push(error.message));

    const retained = () =>
      page.locator('[data-schedule-retained-count]').getAttribute('data-schedule-retained-count');

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.getByText('Scheduled ordinal 50', { exact: true }).waitFor({ state: 'attached' });

    assert.equal(reads.length, 1, 'idle visible content does not drain the projection');

    for (let at = 0; at < 19; at++) {
      await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
      await page
        .getByText(`Scheduled ordinal ${(at + 2) * 50}`, { exact: true })
        .waitFor({ state: 'attached' });

      assert.ok(Number(await retained()) <= 300);
      assert.ok((await page.locator('.schedule-event').count()) <= 300);
    }

    assert.equal(await retained(), '300');

    await page.getByText('Showing 300 of 1000 scheduled entries', { exact: true }).waitFor();

    assert.equal(await page.getByText('Scheduled ordinal 1', { exact: true }).count(), 0);

    await page.getByRole('button', { name: 'Previous scheduled entries', exact: true }).click();
    await page.getByText('Scheduled ordinal 651', { exact: true }).waitFor({ state: 'attached' });

    assert.ok(reads.some((read) => read.before === 701));

    await page.locator('.scheduler-time-scroll').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });

    const startButton = page.getByRole('button', {
      name: 'Start of scheduled entries',
      exact: true,
    });

    await startButton.scrollIntoViewIfNeeded();

    assert.ok((await startButton.isVisible()) && (await startButton.isEnabled()));

    await page.locator('.scheduler-time-scroll').hover();

    const beginningReadBaseline = reads.length;
    const browserTime = await page.evaluate(() => Date.now());

    await page.clock.install({ time: new Date(browserTime) });
    await page.clock.pauseAt(new Date(browserTime + 1));

    try {
      // Hold the product's gesture clock still rather than racing browser/host
      // IPC against 160ms. The ordinary Playwright click is covered below.
      await page.evaluate(() => {
        window.schedulerWheelAt = -1;
      });
      await page.mouse.wheel(0, -120);
      await page.waitForFunction(() => window.schedulerWheelAt >= 0);

      assert.equal(await page.evaluate(() => window.schedulerWheelTrusted), true);
      await expect(startButton).toBeVisible();
      await expect(startButton).toBeEnabled();

      const beginningResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return (
          response.request().method() === 'GET' &&
          url.pathname === '/api/v1/agenda/schedule' &&
          !url.searchParams.has('cursor') &&
          !url.searchParams.has('anchorOrdinal') &&
          !url.searchParams.has('beforeOrdinal')
        );
      });

      await startButton.dispatchEvent('click');

      const response = await beginningResponse;

      assert.equal(response.status(), 200);

      await response.finished();

      // Paint while the preceding wheel is still inside its suppression window.
      await page.clock.runFor(64);

      assert.ok(
        await page.evaluate(() => Date.now() - window.schedulerWheelAt < 160),
        'Beginning must restore before the preceding wheel suppression expires',
      );

      assert.equal(await retained(), '50');

      assert.ok(
        await page.locator('[data-schedule-ordinal="1"]').evaluate((element) => {
          const row = element.getBoundingClientRect();
          const viewport = element
            .closest<HTMLElement>('.scheduler-time-scroll')!
            .getBoundingClientRect();

          return row.bottom > viewport.top && row.top < viewport.bottom;
        }),
        'Beginning reveals the first actual entry before the earlier gesture expires',
      );
    } finally {
      await page.clock.resume();
    }

    await page.getByText('Scheduled ordinal 1', { exact: true }).waitFor({ state: 'attached' });

    assert.equal(
      reads.length - beginningReadBaseline,
      1,
      'The intercepted transport observes exactly one actual Beginning GET',
    );

    assert.equal(await retained(), '50');

    assert.ok(
      await page.locator('[data-schedule-ordinal="1"]').evaluate((element) => {
        const row = element.getBoundingClientRect();
        const viewport = element
          .closest<HTMLElement>('.scheduler-time-scroll')!
          .getBoundingClientRect();

        return row.bottom > viewport.top && row.top < viewport.bottom;
      }),
      'Beginning must make the first actual scheduled entry visible, not merely retained',
    );

    for (let last = 100; last <= 350; last += 50) {
      await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
      await page
        .getByText(`Scheduled ordinal ${last}`, { exact: true })
        .waitFor({ state: 'attached' });
    }

    mode = 'held';
    held = false;

    // Ordinary Playwright actionability remains independently exercised here.
    const ordinaryBeginningReadBaseline = reads.length;

    await page.getByRole('button', { name: 'Start of scheduled entries', exact: true }).click();
    await waitUntil(() => held);

    const newerBeginningPosition = await page
      .locator('.scheduler-time-scroll')
      .evaluate((element) => {
        element.scrollTop = 150;
        element.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true }));

        return element.scrollTop;
      });

    assert.ok(newerBeginningPosition > 0);

    await page.waitForTimeout(180);
    release();
    await page.getByText('Scheduled ordinal 50', { exact: true }).waitFor({ state: 'attached' });

    assert.equal(
      reads.length - ordinaryBeginningReadBaseline,
      1,
      'Ordinary Playwright Start admits exactly one Beginning GET',
    );

    await page
      .getByRole('button', { name: 'Start of scheduled entries', exact: true })
      .waitFor({ state: 'hidden' });

    assert.equal(
      await page.locator('.scheduler-time-scroll').evaluate((element) => element.scrollTop),
      newerBeginningPosition,
      'new input after Beginning admission cancels its deferred viewport correction',
    );

    mode = 'held';
    held = false;
    await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
    await waitUntil(() => held);

    const position = await page.evaluate(() => {
      const element = document.querySelector<HTMLElement>('.scheduler-time-scroll');

      element!.scrollTop = 150;
      element!.dispatchEvent(new WheelEvent('wheel', { deltaY: 30, bubbles: true }));

      return element!.scrollTop;
    });

    assert.ok(position > 0, 'the newer scroll observation must move the actual scheduler viewport');

    await page.waitForTimeout(180);
    release();
    await page.getByText('Scheduled ordinal 100', { exact: true }).waitFor({ state: 'attached' });

    assert.equal(
      await page.locator('.scheduler-time-scroll').evaluate((element) => element.scrollTop),
      position,
      'settling an older read does not rewind newer scroll input',
    );

    mode = 'failed';
    await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
    await page.getByText('Schedule could not load', { exact: false }).waitFor();

    assert.equal(await retained(), '100');

    mode = 'ready';
    await page.getByRole('button', { name: 'Check schedule again', exact: true }).click();
    await page.getByText('Schedule could not load', { exact: false }).waitFor({ state: 'hidden' });

    for (const last of [150, 200, 250, 300, 350]) {
      await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
      await page
        .getByText(`Scheduled ordinal ${last}`, { exact: true })
        .waitFor({ state: 'attached' });
    }

    await page.getByText('Scheduled ordinal 51', { exact: true }).waitFor({ state: 'attached' });
    mode = 'stale';

    const staleBaseline = reads.length;

    await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
    await page.getByText('Schedule could not load', { exact: false }).waitFor();

    assert.equal(
      reads.length - staleBaseline,
      1,
      'retired projection ordinals never dispatch into a new projection',
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Check schedule again', exact: true }).click();
    await page.getByText('Schedule could not load', { exact: false }).waitFor({ state: 'hidden' });

    assert.equal(await retained(), '50');

    mode = 'held';
    held = false;
    await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
    await waitUntil(() => held);
    await page.evaluate(() => window.replaceScheduleOwner());
    await page.getByText('Scheduled ordinal 50', { exact: true }).waitFor({ state: 'attached' });
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[data-schedule-retained-count]')?.dataset
          .scheduleRetainedCount === '50' &&
        !document.querySelector<HTMLElement>('.scheduler-refresh-progress'),
    );
    release();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    assert.equal(await retained(), '50');
    assert.equal(await page.getByText('Scheduled ordinal 100', { exact: true }).count(), 0);

    mode = 'denied';
    await page.getByRole('button', { name: 'Next scheduled entries', exact: true }).click();
    await page.getByText('Schedule could not load', { exact: false }).waitFor();

    assert.equal(await retained(), '0');
    assert.equal(await page.locator('.schedule-event').count(), 0);
    assert.deepEqual(errors, []);

    console.log(
      `Scheduler ${width}px: actual 1000 ordinal rows, <=300 retention, reverse/start, newer scroll, retry/retired projection, owner and denial pass.`,
    );

    async function waitUntil(predicate: () => boolean | Promise<boolean>) {
      await expect
        .poll(predicate, {
          timeout: 8000,
          intervals: [25],
          message: 'bounded held-request admission deadline',
        })
        .toBe(true);
    }
  });
}

declare global {
  interface Window {
    schedulerWheelAt: number;
    schedulerWheelTrusted: boolean;
  }
}
