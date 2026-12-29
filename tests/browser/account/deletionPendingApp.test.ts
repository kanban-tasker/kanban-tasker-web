import { test, expect } from '../../support/playwright';
import { appSessionHtml, installAppSession } from '../../support/appSession';

for (const initialPath of ['/home', '/account']) {
  test(`pending deletion takes precedence over billing errors on ${initialPath}`, async ({ context, page, vite, origin }) => {
    const operation = {
      operationId: 'fixture-deletion', state: 'pending', deleted: false,
      failureCode: null, retryAfterSeconds: 30, statusReceipt: null,
    };
    let pending = true;
    let statusReads = 0;
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    const unexpected = await installAppSession(context, origin, html, {
      '/api/v1/ai/availability': route => route.fulfill({ json: { available: false, reason: 'Fixture', policyVersion: 'fixture' } }),
      '/api/v1/notifications/push/config': route => route.fulfill({ json: { enabled: false } }),
      '/api/v1/notifications/preferences': route => route.fulfill({ json: { dueRemindersPushEnabled: false } }),
      '/api/v1/notifications/push/endpoints': route => route.fulfill({ json: [] }),
      '/api/v1/account/deletion/capabilities': route => route.fulfill({ json: { version: 1, durableDeletion: true } }),
      '/api/v1/account/deletion/operations/current': route => pending
        ? route.fulfill({ json: operation }) : route.fulfill({ status: 404, json: {} }),
      '/api/v1/account/deletion/operations/acknowledge': route => route.fulfill({ json: operation }),
      '/api/v1/account/deletion/operations/status': route => {
        statusReads++;
        return route.fulfill({ json: operation });
      },
      '/api/v1/billing/overview': route => pending
        ? route.fulfill({ status: 409, json: { code: 'account_deletion_in_progress', detail: 'Account deletion pending' } })
        : route.fulfill({ status: 503, json: { code: 'billing_unavailable', detail: 'Fixture dependency unavailable' } }),
    });
    await page.goto(origin + initialPath);
    await expect(page.getByRole('dialog', { name: /Deleting account|Account deletion/ })).toBeVisible();
    await expect(page.getByText('Deleting your account and cloud data.', { exact: false })).toBeVisible();
    await expect(page.getByText('Billing unavailable', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Subscribe', exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('dialog')).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Checking automatically…' })).toBeVisible();
    expect(statusReads).toBeLessThanOrEqual(1);
    expect(unexpected).toEqual([]);

    // A review state remains checkable after an operator repairs the same operation.
    operation.state = 'reconciliation_required';
    operation.retryAfterSeconds = 0;
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByText('This deletion needs support review.', { exact: false })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Kanban Tasker', exact: true })).toHaveCount(0);
    const beforeReviewCheck = statusReads;
    await page.getByRole('button', { name: 'Check status', exact: true }).click();
    await expect.poll(() => statusReads).toBeGreaterThan(beforeReviewCheck);
    await expect(page.getByRole('button', { name: 'Check status', exact: true })).toBeEnabled();

    // A different account with a real outage must still see the normal billing error.
    pending = false;
    await page.evaluate(() => localStorage.clear());
    await page.goto(origin + '/home');
    await expect(page.getByRole('dialog', { name: /Deleting account|Account deletion/ })).toHaveCount(0);
    await expect(page.getByText('Billing unavailable', { exact: true })).toBeVisible();
  });
}
