import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test('catalog revision recovery restarts without discarding ordinary retry anchors @scale', async ({
  page,
  vite,
  origin,
}) => {
  test.setTimeout(45_000);

  const html = await vite.transformIndexHtml(
    '/',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/catalogWindowRecovery.tsx"></script></body></html>',
  );

  await page.setViewportSize({ width: 1000, height: 1000 });

  await page.route('**/*', (route: Route) =>
    new URL(route.request().url()).origin !== origin
      ? route.abort()
      : route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: html })
        : route.continue(),
  );
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });

  const state = async () => JSON.parse((await page.getByTestId('state').textContent())!);

  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector<HTMLElement>('[data-testid="state"]')!.textContent!)
        .count === 50,
  );

  for (let index = 0; index < 6; index++) {
    const last = await page.locator('[data-catalog-id]').last().getAttribute('data-catalog-id');

    await page.getByTestId('catalog').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.getByRole('button', { name: 'More boards', exact: true }).click();
    await page.waitForFunction(
      (previous) =>
        document
          .querySelector<HTMLElement>('[data-catalog-id]:last-child')
          ?.getAttribute('data-catalog-id') !== previous,
      last,
    );
  }

  assert.equal((await state()).previous, true);

  await page.getByRole('button', { name: 'Change revision' }).click();
  await page.getByTestId('catalog').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.getByRole('button', { name: 'More boards', exact: true }).click();
  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector<HTMLElement>('[data-testid="state"]')!.textContent!).stale,
  );
  await page.getByRole('button', { name: 'Refresh boards', exact: true }).click();
  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector<HTMLElement>('[data-testid="state"]')!.textContent!)
        .version === 'v2',
    undefined,
    { timeout: 10_000 },
  );

  assert.deepEqual(await state(), {
    count: 50,
    first: 1,
    loading: false,
    previous: false,
    stale: false,
    error: false,
    version: 'v2',
  });

  // A temporary error must retry the retained window, not force every retry to the beginning.
  for (let index = 0; index < 6; index++) {
    const last = await page.locator('[data-catalog-id]').last().getAttribute('data-catalog-id');

    await page.getByTestId('catalog').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.getByRole('button', { name: 'More boards', exact: true }).click();
    await page.waitForFunction(
      (previous) =>
        document
          .querySelector<HTMLElement>('[data-catalog-id]:last-child')
          ?.getAttribute('data-catalog-id') !== previous,
      last,
    );
  }

  const retainedFirst = (await state()).first;

  assert.ok(retainedFirst > 1);

  await page.getByRole('button', { name: 'Fail next read' }).click();
  await page.getByRole('button', { name: 'More boards', exact: true }).click();
  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector<HTMLElement>('[data-testid="state"]')!.textContent!).error,
  );
  await page.getByRole('button', { name: 'Refresh boards', exact: true }).click();
  await page.waitForFunction(() => {
    const value = JSON.parse(
      document.querySelector<HTMLElement>('[data-testid="state"]')!.textContent!,
    );

    return !value.loading && !value.error;
  });

  assert.equal((await state()).first, retainedFirst);
  assert.equal((await state()).previous, true);

  await page.locator('#self-scrolling').evaluate((element) => {
    element.scrollTop = 120;
  });
  await page.getByRole('button', { name: 'Read bookmark' }).click();

  assert.equal(await page.getByTestId('anchor').textContent(), '4');
});
