import assert from 'node:assert/strict';
import { test } from '../../support/playwright';

test('independent account uses operator plans and never grants a feature from the catalog', async ({ context, page, vite, origin }) => {
  test.setTimeout(90_000);
  const html = await vite.transformIndexHtml(
    '/account',
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
    '<body><div id="root"></div><script>window._env_={VITE_AUTH_MODE:"oidc"}</script>' +
    '<script type="module" src="/tests/fixtures/accountPresentation.tsx"></script></body></html>',
  );
  const external: string[] = [];
  const errors: string[] = [];
  await context.route('**/*', route => {
    const request = route.request();
    const host = new URL(request.url()).origin;
    if (host !== origin) {
      external.push(host);
      return route.abort();
    }
    return request.resourceType() === 'document'
      ? route.fulfill({ body: html, contentType: 'text/html' })
      : route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 850 });
  const section = page.getByRole('region', { name: 'Billing', exact: true });
  const mutations = () => page.evaluate(() => window.accountFixture.mutations);
  for (const state of ['free', 'paid', 'complimentary', 'disabled']) {
    await page.goto(origin + '/account?catalog=studio&billingState=' + state);
    await page.getByRole('heading', { name: 'Account', exact: true }).first().waitFor();
    if (state === 'disabled') {
      assert.equal(await section.count(), 0);
      assert.deepEqual(await mutations(), []);
      continue;
    }
    const cards = section.locator('.billing-plan-option');
    await cards.nth(2).waitFor();
    assert.equal(await cards.count(), 3);
    assert.match(await cards.nth(2).innerText(), /Studio/);
    const studio = await cards.nth(2).innerText();
    assert.match(studio, /44 tasks/);
    assert.match(studio, /Unlimited boards/);
    assert.match(studio, /0 lists/);
    assert.doesNotMatch(studio, /list items|workspaces|-1/);
    assert.match(await cards.nth(2).innerText(), /72\.00\/year/);
    assert.doesNotMatch(await section.innerText(), /Personal|Free Cloud|One-off product/);
    assert.match(await section.locator('.billing-plan-option.current').innerText(), state === 'free' ? /Preview/ : /Studio/);
    assert.deepEqual(await mutations(), []);
    if (state === 'free') {
      assert.equal(await section.getByRole('button', { name: 'Subscribe to Club' }).isDisabled(), true);
      await section.getByRole('button', { name: 'Subscribe to Studio' }).click();
      assert.deepEqual(await mutations(), ['checkout:studio_yearly']);
    } else {
      assert.equal(await section.getByRole('button', { name: /Subscribe to/ }).count(), 0);
      const metrics = section.locator('.billing-metric');
      assert.equal(await metrics.filter({ hasText: 'Board limit' }).locator('strong').innerText(), 'Unlimited');
      assert.equal(await metrics.filter({ hasText: 'Task limit' }).locator('strong').innerText(), 'Unavailable');
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});
