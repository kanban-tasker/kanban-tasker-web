import { expect, test } from '../../support/playwright';

test('blocked Free account hides AI upsells but retains Personal subscription choice', async ({ context, page, vite, origin }) => {
  const html = await vite.transformIndexHtml('/account-region',
    '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/accountPresentation.tsx"></script></body></html>');

  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    return route.continue();
  });

  for (const reason of ['ai_region_unsupported', 'ai_region_unverified', 'ai_region_check_unavailable']) {
    await page.goto(`${origin}/account-region?region=${reason}`);
    const packs = page.locator('.billing-credit-packs');
    await expect(packs.getByRole('alert')).toContainText('Kora');
    await expect(packs.getByRole('button')).toHaveCount(0);
    await expect(packs.getByText(/Upgrade to Personal/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Subscribe to Personal', exact: true })).toBeEnabled();
    expect(await page.evaluate(() => window.accountFixture.mutations)).toEqual([]);
  }

  await page.goto(`${origin}/account-region`);
  await expect(page.locator('.billing-credit-packs').getByText(/Upgrade to Personal/)).toBeVisible();

  const personal = `${origin}/account-region?billingState=paid&creditOffers=true`;
  await page.goto(`${personal}&region=ai_region_unsupported`);
  await expect(page.locator('.billing-credit-packs').getByRole('alert')).toContainText('current region');
  await expect(page.locator('.billing-credit-packs').getByRole('button')).toHaveCount(0);
  await page.goto(personal);
  await expect(page.locator('.billing-credit-packs').getByRole('button')).toHaveCount(1);
  await expect(page.locator('.billing-credit-packs').getByRole('button')).toBeEnabled();
  expect(await page.evaluate(() => window.accountFixture.mutations)).toEqual([]);
});
