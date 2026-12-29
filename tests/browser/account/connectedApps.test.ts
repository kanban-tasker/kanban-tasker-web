import { expect, test } from '../../support/playwright';

for (const theme of ['light', 'dark']) {
  test(`Account shows a compact management link only when available in ${theme}`, async ({ context, page, vite, origin }) => {
    const html = await vite.transformIndexHtml('/account',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/accountPresentation.tsx"></script></body></html>');
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
      return route.continue();
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`${origin}/account?theme=${theme}`);
    await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manage connected apps' })).toHaveCount(0);

    await page.goto(`${origin}/account?theme=${theme}&connectedApps=true`);

    const link = page.getByRole('link', { name: 'Manage connected apps' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /\/mcp\/connections$/);
    await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await link.focus();
    await expect(link).toBeFocused();
    expect(await page.evaluate(() => window.accountFixture.mutations)).toEqual([]);
  });
}
