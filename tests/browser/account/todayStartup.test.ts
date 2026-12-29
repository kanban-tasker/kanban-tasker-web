import { test, expect } from '../../support/playwright';
import { appSessionHtml, emptyAgendaSummary, emptyCollection, installAppSession } from '../../support/appSession';
import { deferred } from '../../support/transport';

test('keyboard shortcuts move focus within Today and clearing My Plate keeps search ready', async ({
  context, page, vite, origin,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const html = await vite.transformIndexHtml('/', appSessionHtml);
  const unexpected = await installAppSession(context, origin, html, {
    '/api/v1/agenda/my-plate/tasks': async route => route.fulfill({ json: emptyCollection }),
  });

  await page.goto(`${origin}/`);
  await expect(page.getByText('You are all caught up. Nothing is due or overdue.')).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await skip.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();

  const summary = page.getByRole('navigation', { name: 'Agenda summary' });
  await summary.getByRole('link', { name: /List items/ }).press('Enter');
  const list = page.getByRole('region', { name: 'List items due today' });
  await expect(list).toBeFocused();
  await expect(list).toBeInViewport();
  await expect(page).toHaveURL(`${origin}/`);

  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'Search tasks' });
  await search.fill('follow up');
  await page.getByRole('button', { name: 'Clear task search' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  expect(unexpected).toEqual([]);
});

test('Today stays loading through billing, workspace discovery, summary and first task pages', async ({ browser, origin, vite }) => {
  const context = await browser.newContext();
  const billing = deferred<void>();
  const workspace = deferred<void>();
  const summary = deferred<void>();
  const tasks = deferred<void>();
  const html = await vite.transformIndexHtml('/', appSessionHtml);
  try {
    const unexpected = await installAppSession(context, origin, html, {
      '/api/v1/billing/overview': async route => {
        await billing.promise;
        await route.fulfill({ json: { status: { subscriptionStatus: 'disabled' }, entitlements: { features: { workspace_access: true } }, plans: [] } });
      },
      '/api/v1/workspaces': async route => {
        await workspace.promise;
        await route.fulfill({ json: { ...emptyCollection, items: [{ id: 6, name: 'Fixture workspace', role: 'Owner' }], totalCount: 1 } });
      },
      '/api/v1/agenda/today/summary': async route => {
        await summary.promise;
        await route.fulfill({ json: emptyAgendaSummary });
      },
      '/api/v1/agenda/today-due/tasks': async route => {
        await tasks.promise;
        await route.fulfill({ json: emptyCollection });
      },
    });
    const page = await context.newPage();
    await page.goto(`${origin}/home`);
    const loading = page.getByRole('status', { name: "Loading today's agenda" });
    const caughtUp = page.getByText('You are all caught up. Nothing is due or overdue.');

    await expect(loading).toBeVisible();
    await expect(caughtUp).toHaveCount(0);
    const workspaceRequest = page.waitForRequest('**/api/v1/workspaces?**');
    billing.resolve();
    await workspaceRequest;
    await expect(loading).toBeVisible();
    await expect(caughtUp).toHaveCount(0);

    const summaryRequest = page.waitForRequest('**/api/v1/agenda/today/summary?**');
    workspace.resolve();
    await summaryRequest;
    await expect(loading).toBeVisible();
    await expect(caughtUp).toHaveCount(0);

    const taskRequest = page.waitForRequest('**/api/v1/agenda/today-due/tasks?**');
    summary.resolve();
    await taskRequest;
    await expect(loading).toBeVisible();
    await expect(caughtUp).toHaveCount(0);

    tasks.resolve();
    await expect(loading).toHaveCount(0);
    await expect(caughtUp).toBeVisible();
    expect(unexpected).toEqual([]);
  } finally {
    billing.resolve();
    workspace.resolve();
    summary.resolve();
    tasks.resolve();
    await context.close();
  }
});

for (const recovery of ['selection', 'creation'] as const) {
  test(`Today recovers from discovery failure through workspace ${recovery}`, async ({ browser, origin, vite }) => {
    const context = await browser.newContext();
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    let fail = true;
    const workspace = { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false };

    try {
      const unexpected = await installAppSession(context, origin, html, {
        '/api/v1/workspaces': async route => {
          if (route.request().method() === 'POST') {
            await route.fulfill({ json: workspace });
          } else if (fail) {
            await route.fulfill({ status: 503, json: { title: 'Workspaces unavailable' } });
          } else {
            await route.fulfill({ json: { ...emptyCollection, items: [workspace], totalCount: 1 } });
          }
        },
      });
      const page = await context.newPage();
      await page.goto(`${origin}/home`);
      await expect(page.getByRole('button', { name: 'Retry workspaces' })).toBeVisible();
      fail = false;
      await page.getByRole('button', { name: 'Workspaces', exact: true }).click();

      if (recovery === 'selection') {
        await page.getByRole('button', { name: 'Make current' }).click();
      } else {
        await page.getByRole('button', { name: 'New workspace' }).click();
        await page.getByRole('textbox', { name: 'Workspace name' }).fill('Fixture workspace');
        await page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeHidden();
      }

      await page.getByRole('button', { name: 'Home', exact: true }).click();
      await expect(page.getByText('You are all caught up. Nothing is due or overdue.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry workspaces' })).toHaveCount(0);
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

for (const result of ['discovery failure', 'provisioning failure'] as const) {
  test(`Today reports ${result} and supports explicit recovery`, async ({ browser, origin, vite }) => {
    const context = await browser.newContext();
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    let fail = true;
    let ensureRequests = 0;
    try {
      const unexpected = await installAppSession(context, origin, html, {
        '/api/v1/workspaces': async route => {
          expect(route.request().method()).toBe('GET');
          if (fail && result === 'discovery failure') {
            await route.fulfill({ status: 503, json: { title: 'Workspaces temporarily unavailable' } });
          } else {
            await route.fulfill({ json: fail ? emptyCollection : {
              ...emptyCollection, items: [{ id: 6, name: 'Fixture workspace', role: 'Owner' }], totalCount: 1,
            } });
          }
        },
        '/api/v1/workspaces/default': async route => {
          expect(route.request().method()).toBe('POST');
          expect(route.request().postData()).toBeNull();
          ensureRequests++;
          await route.fulfill({ status: 503, json: { title: 'Workspaces temporarily unavailable' } });
        },
      });
      const page = await context.newPage();
      await page.goto(`${origin}/home`);

      await expect(page.getByRole('button', { name: 'Retry workspaces' })).toBeVisible();
      await expect(page.getByText('You are all caught up. Nothing is due or overdue.')).toHaveCount(0);
      await expect(page.getByRole('status', { name: "Loading today's agenda" })).toHaveCount(0);
      fail = false;
      await page.getByRole('button', { name: 'Retry workspaces' }).click();

      await expect(page.getByText('You are all caught up. Nothing is due or overdue.')).toBeVisible();
      await expect(page.getByRole('status', { name: "Loading today's agenda" })).toHaveCount(0);
      expect(ensureRequests).toBe(result === 'provisioning failure' ? 1 : 0);
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
