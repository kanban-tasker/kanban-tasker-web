import assert from 'node:assert/strict';
import { test } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`card checklist window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/cardChecklistWindow.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const reads: { cursor: string | null; anchor: number; before: number }[] = [];
    const errors: string[] = [];
    let mode = 'ready';

    await context.route('**/*', async (route) => {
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
              'task-step-counts',
              'task-step-anchors',
              'task-step-before-anchors',
            ],
          },
        });

      assert.equal(url.pathname, '/api/v1/workspaces/6/tasks/61/steps');
      assert.equal(route.request().method(), 'GET');

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorStepId'));
      const before = Number(url.searchParams.get('beforeStepId'));

      reads.push({ cursor, anchor, before });

      if (mode === 'denied')
        return route.fulfill({ status: 403, json: { message: 'Access removed' } });

      if (mode === 'failed')
        return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });

      const start = cursor
        ? Number(cursor)
        : anchor
          ? anchor - 1
          : before
            ? Math.max(0, before - 51)
            : 0;

      const end = before ? before - 1 : Math.min(1000, start + 50);

      const items = Array.from({ length: end - start }, (_, at) => ({
        id: start + at + 1,
        taskId: 61,
        title: `Step ${start + at + 1}`,
        position: start + at,
        isComplete: (start + at + 1) % 2 === 0,
      }));

      return route.fulfill({
        json: {
          items,
          collectionVersion: 'v1',
          totalCount: cursor ? null : 1000,
          stepCounts: cursor ? null : { completedCount: 500 },
          isAnchoredWindow: Boolean(anchor || before),
          nextCursor: before ? (start ? String(start) : null) : end < 1000 ? String(end) : null,
        },
      });
    });

    page.on('pageerror', (error) => errors.push(error.message));

    const count = () => page.locator('.kt-card-step').count();

    const settled = async () => {
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLInputElement>('.kt-card-step input')?.disabled &&
          ![...document.querySelectorAll<HTMLElement>('button')].some((button) =>
            button.textContent.includes('Loading steps'),
          ),
      );
    };

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.getByText('Step 50', { exact: true }).waitFor();

    for (let at = 0; at < 19; at++) {
      await page.getByRole('button', { name: 'Load more steps', exact: true }).click();
      await page.getByText(`Step ${(at + 2) * 50}`, { exact: true }).waitFor();

      assert.ok((await count()) <= 300);
    }

    assert.equal(await count(), 300);
    assert.equal(await page.getByText('Step 1', { exact: true }).count(), 0);

    assert.equal(
      await page.getByRole('button', { name: 'Load more steps', exact: true }).count(),
      0,
    );

    // This is a held app callback, not a claim that a provider/API write executed.
    await page.evaluate(() => {
      window.holdCardWrite = true;
      window.releaseCardWrite = undefined;
    });
    await page
      .locator('.kt-card-step')
      .filter({ hasText: /^Step 1000$/ })
      .locator('input')
      .click();
    await page.waitForFunction(() => typeof window.releaseCardWrite === 'function');

    const deepReadBaseline = reads.length;

    assert.equal(await page.getByRole('button', { name: 'Previous steps' }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Start of steps' }).isDisabled(), true);

    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button')]
        .find((button) => button.textContent === 'Previous steps')
        ?.click(),
    );

    assert.equal(reads.length, deepReadBaseline);

    await page.evaluate(() => {
      window.holdCardWrite = false;
      window.releaseCardWrite!();
    });
    await settled();

    assert.equal(await count(), 300);
    assert.equal(await page.getByText('Step 1000', { exact: true }).count(), 1);
    assert.equal(await page.getByText('Step 701', { exact: true }).count(), 1);
    assert.ok(reads.slice(deepReadBaseline).some((read) => read.anchor === 701));

    await page.getByRole('button', { name: 'Previous steps' }).click();
    await page.getByText('Step 651', { exact: true }).waitFor();

    assert.ok(reads.some((read) => read.before === 701));
    assert.ok((await count()) <= 300);

    await page.getByRole('button', { name: 'Start of steps' }).click();
    await page.getByText('Step 1', { exact: true }).waitFor();
    await page.evaluate(() => {
      window.holdCardWrite = true;
      window.releaseCardWrite = undefined;
    });
    await page.locator('.kt-card-step input').first().click();
    await page.waitForFunction(() => typeof window.releaseCardWrite === 'function');

    assert.equal(
      await page.getByRole('button', { name: 'Load more steps', exact: true }).isDisabled(),
      true,
    );

    const baseline = reads.length;

    await page.evaluate(() =>
      document.querySelector<HTMLElement>('.kt-card-step-more + button')?.click(),
    );

    assert.equal(reads.length, baseline);

    await page.evaluate(() => {
      window.holdCardWrite = false;
      window.releaseCardWrite!();
    });
    await settled();

    assert.equal(await page.evaluate(() => window.cardWrites), 2);

    await page.evaluate(() => {
      window.cardWriteFailure = { status: 403, message: 'Write access removed' };
    });

    const deniedWriteBaseline = reads.length;

    await page.locator('.kt-card-step input').first().click();
    await page.getByRole('alert').waitFor();

    assert.equal(await count(), 0);
    assert.equal(reads.length, deniedWriteBaseline);

    await page.evaluate(() => {
      window.cardWriteFailure = undefined;
      window.replaceCardOwner();
    });
    await page.getByText('Step 50', { exact: true }).waitFor();

    await page.evaluate(() => {
      window.holdCardWrite = true;
      window.releaseCardWrite = undefined;
      window.cardWriteFailure = { status: 403, message: 'Retired owner denial' };
    });
    await page.locator('.kt-card-step input').first().click();
    await page.waitForFunction(() => typeof window.releaseCardWrite === 'function');
    await page.evaluate(() => {
      window.cardWriteFailure = undefined;
      window.replaceCardOwner();
    });
    await page.waitForFunction(
      () =>
        document.querySelectorAll<HTMLElement>('.kt-card-step').length === 50 &&
        !document.querySelector<HTMLInputElement>('.kt-card-step input')?.disabled,
    );

    const replacementBaseline = reads.length;

    await page.evaluate(() => {
      window.holdCardWrite = false;
      window.releaseCardWrite!();
    });
    await page.waitForFunction(() => window.cardWriteCompletions === 4);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );

    assert.equal(reads.length, replacementBaseline);
    assert.equal(await count(), 50);
    assert.equal(await page.getByRole('alert').count(), 0);

    mode = 'failed';
    await page.getByRole('button', { name: 'Load more steps', exact: true }).click();
    await page.getByRole('alert').waitFor();

    assert.equal(await count(), 50);

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await page.getByRole('alert').waitFor({ state: 'hidden' });
    mode = 'denied';
    await page.getByRole('button', { name: 'Load more steps', exact: true }).click();
    await page.getByRole('alert').waitFor();

    assert.equal(await count(), 0);

    mode = 'ready';
    await page.evaluate(() => window.replaceCardOwner());
    await page.getByText('Step 50', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Show less', exact: true }).click();

    assert.equal(await count(), 1);

    await page.getByRole('button', { name: '+999 more', exact: true }).click();
    await page.getByText('Step 50', { exact: true }).waitFor();

    assert.deepEqual(errors, []);

    console.log(
      `Card checklist ${width}px: reversible 1000-row traversal, <=300 retention, deep held callback, denied/stale-owner outcomes, retry and collapse pass.`,
    );
  });
}

declare global {
  interface Window {
    holdCardWrite: boolean;
    cardWriteFailure: { status: number; message: string } | undefined;
  }
}
