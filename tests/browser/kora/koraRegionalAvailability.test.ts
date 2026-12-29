import { expect, test } from '../../support/playwright';

for (const width of [390, 1280]) {
  for (const plan of ['free', 'personal']) {
    test(`regional Kora availability preserves drafts and hides purchase prompts (${plan}/${width})`, async ({ context, page, vite, origin }) => {
      const html = await vite.transformIndexHtml('/region-fixture',
        '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/koraPaging.tsx"></script></body></html>');
      await page.setViewportSize({ width, height: 900 });
      await context.addInitScript(value => { window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value }; }, origin);
      let reason: string | null = 'ai_region_unsupported';
      let policyVersion = 'synthetic-test';
      let availabilityReads = 0;
      let writes = 0;
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (request.method() !== 'GET') writes++;
        if (url.pathname === '/api/v1/ai/availability') {
          availabilityReads++;
          expect(request.headers()['authorization']).toBeUndefined();
          return route.fulfill({ json: { available: reason === null, reason, policyVersion } });
        }
        if (url.pathname.endsWith('/paging/capabilities')) return route.fulfill({ status: 404, json: {} });
        if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: [] });
        if (url.pathname.endsWith('/boards')) return route.fulfill({ json: [] });
        throw new Error(`Unexpected isolated request ${url.pathname}`);
      });
      await page.goto(`${origin}/region-fixture?plan=${plan}`);
      const draft = page.getByRole('textbox', { name: 'Ask Kora' });
      await expect(page.getByText("Kora isn't available in your current region.", { exact: false })).toBeVisible();
      if (width === 390) {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.locator('.ai-page').scrollIntoViewIfNeeded();
        await expect(page.getByRole('button', { name: 'Estimate cost' })).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport({ ratio: 1 });
        await expect(draft).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: test.info().outputPath('credits.png') });
        await page.setViewportSize({ width, height: 900 });
      }
      await expect(page.locator('.ai-credit-pack-actions')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0);
      if (plan === 'free') await expect(page.getByRole('button', { name: 'Delete history', exact: true })).toBeVisible();
      await draft.fill('Keep my unsent draft');
      for (const state of ['ai_region_unverified', 'ai_region_check_unavailable', null]) {
        reason = state;
        const before = availabilityReads;
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => availabilityReads).toBeGreaterThan(before);
        await expect(draft).toHaveValue('Keep my unsent draft');
        if (state === 'ai_region_unverified') await expect(page.getByText("Kora couldn't verify your current region.", { exact: false })).toBeVisible();
        if (state === 'ai_region_check_unavailable') await expect(page.getByText("Kora's regional availability check is temporarily unavailable.", { exact: false })).toBeVisible();
        if (state !== null) {
          await expect(page.locator('.ai-credit-pack-actions')).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Buy credits', exact: true })).toHaveCount(0);
        }
      }
      await expect(page.getByText("Kora's regional availability check is temporarily unavailable.", { exact: false })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Context:/ })).toBeEnabled();
      // A malformed positive result must block new work without clearing the draft.
      policyVersion = ' \t ';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      const unavailable = page.getByText("Kora's regional availability check is temporarily unavailable.", { exact: false });
      await expect(unavailable).toBeVisible();
      await expect(draft).toHaveValue('Keep my unsent draft');
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
      policyVersion = 'operator-managed-v1';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(unavailable).toHaveCount(0);
      await expect(draft).toHaveValue('Keep my unsent draft');
      expect(writes).toBe(0);
    });
  }
}
