import assert from 'node:assert/strict';
import { test } from '../../support/playwright';

test('subscription dates reflect verified access without inviting duplicate checkout', async ({ context, page, vite, origin }) => {
  test.setTimeout(90_000);
  const html = await vite.transformIndexHtml('/account',
    '<!doctype html><html><body><div id="root"></div>' +
    '<script type="module" src="/tests/fixtures/accountPresentation.tsx"></script></body></html>');
  const external: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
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

  const current = page.locator('.billing-current-access');
  const subscribe = page.getByRole('button', { name: 'Subscribe to Personal' });
  const manage = page.getByRole('button', { name: 'Manage billing' });
  const refresh = page.getByRole('button', { name: 'Refresh billing' });
  const notice = page.getByText('Cloud access remains active until', { exact: false });
  for (const state of ['stale-cancel', 'stale-renewal', 'trial-free', 'past-due-free', 'unpaid-free', 'store-free', 'paid', 'trial', 'canceling']) {
    await page.goto(origin + '/account?billingState=' + state);
    await current.waitFor();
    const active = ['paid', 'trial', 'canceling'].includes(state);
    const delinquent = state === 'past-due-free' || state === 'unpaid-free';
    const store = state === 'store-free';
    const text = await current.innerText();
    assert.equal(text.includes('Cancels on '), state === 'canceling', state);
    assert.equal(text.includes('Renews '), state === 'paid' || state === 'trial', state);
    assert.equal(await notice.count(), state === 'canceling' ? 1 : 0, state);
    assert.equal(await subscribe.count(), 0, state);
    assert.equal(await manage.count(), active || delinquent ? 1 : 0, state);
    assert.equal(await page.getByRole('link', { name: 'Manage in Google Play' }).count(), store ? 1 : 0, state);
    if (!active && !delinquent) {
      assert.ok(text.includes('Refresh billing'), state);
      assert.ok(await refresh.isEnabled(), state);
    }
    if (state === 'stale-cancel') {
      assert.ok(text.includes('Free Cloud'));
      const before = await page.evaluate(() => window.accountFixture.reads);
      await refresh.click();
      await current.getByText('No subscription', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.accountFixture.reads), before + 1);
      assert.ok(await subscribe.isEnabled());
      assert.equal(await manage.count(), 0);
      assert.equal(await notice.count(), 0);
    }
    assert.deepEqual(await page.evaluate(() => window.accountFixture.mutations), []);
  }
  for (const [store, state, expected] of [
    ['apple', 'paid', 'Access through '],
    ['apple', 'trial', 'Access through '],
    ['apple', 'canceling', 'Access ends '],
    ['apple', 'past-due', 'Billing period ends '],
    ['apple', 'blocked-cancel', 'Billing period ends '],
    ['apple', 'stale-renewal', 'Refresh billing'],
    ['apple', 'stale-cancel', 'Refresh billing'],
    ['google_play', 'paid', 'Renews '],
    ['google_play', 'canceling', 'Cancels on '],
  ] as const) {
    await page.goto(origin + '/account?billingState=' + state + '&store=' + store);
    await current.waitFor();
    const text = await current.innerText();
    const scenario = store + '/' + state;
    assert.ok(text.includes(expected), scenario + ': ' + text);
    assert.equal(text.includes('2099'), !state.startsWith('stale-'), scenario);
    if (store === 'apple') {
      assert.ok(text.includes('Managed by Apple App Store'), scenario);
      assert.doesNotMatch(text, /Renews |Cancels on /, scenario);
    }
    assert.equal(await notice.count(), state === 'canceling' ? 1 : 0, scenario);
    assert.equal(await subscribe.count(), 0, scenario);
    assert.equal(await manage.count(), 0, scenario);
    assert.equal(await page.getByRole('link', { name: 'Manage in Google Play' }).count(), store === 'google_play' ? 1 : 0, scenario);
    assert.deepEqual(await page.evaluate(() => window.accountFixture.mutations), []);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});
