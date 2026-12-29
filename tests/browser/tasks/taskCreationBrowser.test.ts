import assert from 'node:assert/strict';
import { expect, test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`task creation browser (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    // Actual Home and shared creation hook, with in-memory services and no customer session.

    const html = await vite.transformIndexHtml(
      '/creation-fixture',
      '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/tests/fixtures/taskCreation.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 900 });

    await context.route('**/*', (route: Route) => {
      if (!route.request().url().startsWith(`${origin}/`)) return route.abort();

      if (new URL(route.request().url()).pathname === '/creation-fixture')
        return route.fulfill({ body: html, contentType: 'text/html' });

      return route.continue();
    });

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/creation-fixture`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const add = page.getByRole('button', { name: 'Add task', exact: true });

    await add.click();
    await page.waitForFunction(() => window.taskCreationFixture.drafts.length === 1);

    assert.equal(
      await page.evaluate(() => window.taskCreationFixture.drafts[0].boardId),
      7,
      'never uses stale startup board',
    );

    assert.equal(
      await page.evaluate(() => window.taskCreationFixture.drafts[0].category),
      'Current column',
    );

    assert.equal(
      await page.evaluate(
        () => window.taskCreationFixture.reads.filter((read) => read[0] === 'boards').length,
      ),
      1,
      'one bounded board page',
    );

    await page.evaluate(() => {
      window.taskCreationFixture.hold = true;
    });
    await add.click();
    await page.waitForFunction(() => window.taskCreationFixture.pending.length === 1);

    assert.equal(await add.getAttribute('aria-disabled'), 'true');

    assert.equal(
      await add.getAttribute('disabled'),
      null,
      'Pending creation stays natively focusable',
    );

    await add.focus();

    assert.equal(await add.evaluate((element) => element === document.activeElement), true);

    await page.evaluate(() => document.querySelector<HTMLElement>('.home-page button')!.click());

    assert.equal(
      await page.evaluate(() => window.taskCreationFixture.pending.length),
      1,
      'duplicate click is guarded synchronously',
    );

    await page.evaluate(() => window.taskCreationFixture.pending.shift()!());
    await page.waitForFunction(() => window.taskCreationFixture.drafts.length === 2);

    await page.evaluate(() => {
      window.taskCreationFixture.hold = false;
      window.taskCreationFixture.empty = true;
    });
    await add.click();
    await page.getByText(/Create a board before adding a task/).waitFor();

    assert.equal(
      await page.evaluate(() => window.taskCreationFixture.drafts.length),
      2,
      'empty discovery cannot fall back to stale board',
    );

    await page.evaluate(() => {
      window.taskCreationFixture.empty = false;
      window.taskCreationFixture.fail = true;
    });
    await add.click();
    await page.getByText(/Destination unavailable/).waitFor();

    assert.equal(
      await page.evaluate(() => window.taskCreationFixture.drafts.length),
      2,
      'dependency failure cannot open a draft',
    );

    await page.evaluate(() => {
      window.taskCreationFixture.fail = false;
    });
    await add.click();
    await page.waitForFunction(() => window.taskCreationFixture.drafts.length === 3);
    await expect(page.getByText(/Destination unavailable/)).toHaveCount(0);

    assert.deepEqual(errors, []);

    console.log(
      `Task creation ${width}px: current destination, duplicate guard, focus, bounded reads and recovery passed.`,
    );
  });
}
