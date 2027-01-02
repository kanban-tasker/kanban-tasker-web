import { appSessionHtml, installAppSession } from '../../support/appSession';
import { expect, test } from '../../support/playwright';

test('Account opens the web source without sharing session details when Billing is off', async ({ context, page, vite, origin }) => {
  const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
    '/api/v1/billing/overview': route => route.fulfill({ json: {
      billingEnabled: false,
      status: { subscriptionStatus: 'disabled' },
      entitlements: { features: { workspace_access: true } },
      plans: [],
    } }),
  }, 'oidc');

  await page.goto(origin + '/account');
  await page.getByRole('link', { name: 'Updates' }).press('Enter');
  const updates = page.getByRole('region', { name: 'Updates' });
  await expect(updates).toContainText('open source');
  await expect(updates.getByRole('button', { name: 'Send feedback' })).toBeVisible();
  await expect(page.locator('#account-billing')).toHaveCount(0);

  const repository = 'https://github.com/kanban-tasker/kanban-tasker-web';
  const source = updates.getByRole('link', { name: 'View source on GitHub' });
  await expect(source).toHaveAttribute('href', repository);
  await context.route(repository, route => route.fulfill({ contentType: 'text/html', body: '<title>Repository</title>' }));
  const opened = context.waitForEvent('page', { timeout: 10_000 });
  await source.press('Enter');
  const tab = await opened;
  await expect(tab).toHaveTitle('Repository');
  expect(await tab.evaluate(() => ({ opener: window.opener, referrer: document.referrer })))
    .toEqual({ opener: null, referrer: '' });
  await expect(page).toHaveURL(origin + '/account');
  expect(unexpected).toEqual([]);
});
