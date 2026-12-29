import { appSessionHtml, installAppSession } from '../../support/appSession';
import { test, expect } from '../../support/playwright';
import { deferred } from '../../support/transport';

const unavailable = {
  code: 'billing_access_refresh_required',
  detail: 'Workspace access is refreshing.',
};

const checkoutReturn = '/account?checkout=success&provider=stripe&kind=subscription&session_id=cs_test_fixture';

for (const scenario of ['before recovery', 'after recovery', 'during checkout verification', 'without verified access', 'on return', 'when checkout storage is full', 'after leaving account'] as const) {
  test(`Stripe checkout reconciles workspace access ${scenario}`, async ({ context, origin, page, vite }) => {
    const startup = deferred<void>();
    if (scenario === 'when checkout storage is full') {
      await context.addInitScript(() => {
        const save = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'kanban.pendingStripeCheckout') throw new DOMException('Quota exceeded', 'QuotaExceededError');
          return save.call(this, key, value);
        };
      });
    }
    const alreadyLoading = scenario === 'before recovery' || scenario === 'after recovery';
    let initialReads = 0;
    const checkout = deferred<void>();
    const workspaceRequests: string[] = [];
    const documentRequests: string[] = [];
    const accessGranted = scenario !== 'without verified access';
    let forcedReads = 0;
    let confirmations = 0;
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    const unexpected = await installAppSession(context, origin, html, {
      '/api/v1/paging/capabilities': route => route.fulfill({ json: {
        version: 1, defaultPageSize: 50, maxPageSize: 100,
        collections: ['workspaces', 'boards', 'tasks', 'task-effective-columns',
          'task-effective-column-move', 'task-before-anchors', 'effective-board-columns',
          'tags', 'tag-catalog-anchors'],
      } }),
      '/api/v1/billing/overview': async route => {
        if (!new URL(route.request().url()).searchParams.has('refresh')) {
          initialReads++;
          if (alreadyLoading) await startup.promise;
          await route.fulfill({ status: 503, json: unavailable });
          return;
        }
        forcedReads++;
        if (scenario === 'during checkout verification' && forcedReads === 1) {
          await route.fulfill({ status: 503, headers: { 'Retry-After': '1' }, json: unavailable });
          return;
        }
        await route.fulfill({ json: {
          status: { subscriptionStatus: 'active', planCode: 'personal_monthly' },
          entitlements: { features: { workspace_access: accessGranted } },
          plans: [],
        } });
      },
      '/api/v1/billing/checkout/finalize': async route => {
        confirmations++;
        await checkout.promise;
        await route.fulfill({ json: { provider: 'stripe', checkoutMode: 'subscription', fulfilled: true } });
      },
    });
    page.on('request', request => {
      if (request.resourceType() === 'document')
        documentRequests.push(request.url());
      if (new URL(request.url()).pathname === '/api/v1/workspaces')
        workspaceRequests.push(request.url());
    });

    // Wait for the final startup failure, including when checkout already succeeded.
    // A delayed retry must not overwrite the newer confirmed entitlement.
    let startupFailures = 0;
    const startupResponse = alreadyLoading ? page.waitForResponse(response => {
      const url = new URL(response.url());
      if (url.pathname !== '/api/v1/billing/overview' || url.searchParams.has('refresh') || response.status() !== 503)
        return false;
      startupFailures++;
      return startupFailures === 2;
    }) : null;
    if (alreadyLoading) {
      // A regular overview can already be in progress before a return arrives.
      await page.goto(origin + '/account');
      await expect.poll(() => initialReads).toBe(1);
      await page.evaluate(path => {
        window.history.pushState(null, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, checkoutReturn);
    } else {
      await page.goto(origin + checkoutReturn);
    }
    await expect(page.getByText(/confirming.*stripe|stripe.*confirming/i)).toBeVisible();
    if (!alreadyLoading) {
      expect(initialReads).toBe(0);
      expect(forcedReads).toBe(0);
    }
    if (scenario === 'before recovery') {
      startup.resolve();
      await startupResponse;
      await expect(page.getByText(unavailable.detail).first()).toBeVisible();
    }
    expect(workspaceRequests).toEqual([]);

    if (scenario === 'after leaving account') {
      await page.getByRole('button', { name: 'Boards', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Create your first board' })).toBeVisible();
      checkout.resolve();
      expect(forcedReads).toBe(1);
      expect(workspaceRequests).toHaveLength(1);
      expect(unexpected).toEqual([]);
      return;
    }
    checkout.resolve();
    await expect(page.getByText(accessGranted
      ? 'Subscription confirmed. Your workspace access is ready.'
      : /subscription confirmed/i)).toBeVisible();
    startup.resolve();
    if (startupResponse) await (await startupResponse).finished();
    await page.getByRole('button', { name: 'Boards', exact: true }).click();

    await expect(page).toHaveURL(origin + '/boards');
    if (accessGranted) {
      await expect(page.getByRole('heading', { name: 'Create your first board' })).toBeVisible();
      expect(workspaceRequests).toHaveLength(1);
    } else {
      await expect(page.getByRole('heading', { name: /subscribe to use your cloud workspace/i })).toBeVisible();
      expect(workspaceRequests).toEqual([]);
    }
    expect(documentRequests).toEqual([origin + (alreadyLoading ? '/account' : checkoutReturn)]);
    if (!alreadyLoading) expect(initialReads).toBe(0);
    expect(confirmations).toBe(1);
    expect(forcedReads).toBe(scenario === 'during checkout verification' ? 2 : 1);
    expect(unexpected).toEqual([]);
  });
}
