import { expect, test } from '../../support/playwright';
import { appSessionHtml, installAppSession } from '../../support/appSession';

const handle = 'a'.repeat(43);

for (const flow of ['web', 'mcp', 'expired'] as const) {
  test(`Apple authorization uses only the current entry point for ${flow} sign-in`, async ({ page, context, origin }) => {
    const unexpected = await installAppSession(context, origin, appSessionHtml, {
      '/api/v1/auth/browser/session': route => route.fulfill({ status: 401, json: {} }),
      '/api/v1/auth/browser/session/exchange-code': route => route.fulfill({ json: {
        csrfToken: 'fixture-csrf',
        csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        user: { id: 1, email: 'fixture@example.test', identities: [] },
      } }),
    });
    const authorize = `${origin}/api/v1/auth/apple/authorize`;
    await page.route(`${authorize}?*`, route => route.fulfill({ contentType: 'text/html', body: '<title>Apple fixture</title>' }));
    await page.goto(flow === 'web' ? `${origin}/` : `${origin}/mcp/connect?kanban_request=${handle}`);
    const apple = page.getByRole('button', { name: 'Continue with Apple', exact: true });
    await expect(apple).toBeVisible();
    if (flow === 'expired') {
      await page.evaluate(handle => sessionStorage.setItem('kanban-tasker:mcp-continuation:v1',
        JSON.stringify({ handle, expiresAt: Date.now() - 1 })), handle);
    }
    const request = page.waitForRequest(`${authorize}?*`);
    await apple.click();
    const navigation = await request;
    const callback = encodeURIComponent(`${origin}/auth/callback`);
    expect(navigation.url()).toBe(`${authorize}?returnUrl=${callback}&clientKind=web${flow === 'mcp' ? '&entryPoint=mcp' : ''}`);
    expect(JSON.stringify(navigation.headers())).not.toContain(handle);
    const exchange = page.waitForRequest('**/api/v1/auth/browser/session/exchange-code');
    await page.goto(`${origin}/auth/callback?code=fixture-apple-code`);
    const posted = await exchange;
    expect(posted.headers()['x-kanban-platform']).toBe(flow === 'mcp' ? 'mcp' : 'web');
    expect(posted.postDataJSON()).toEqual({ code: 'fixture-apple-code' });
    expect(unexpected).toEqual([]);
  });
}

test('signed-in continuation reviews consent without loading or provisioning a workspace', async ({ page, context, origin }) => {
  const unexpected = await installAppSession(context, origin, appSessionHtml, {
    '/api/v1/account/deletion/capabilities': route => route.fulfill({ json: { version: 1, durableDeletion: true } }),
    '/api/v1/account/deletion/operations/current': route => route.fulfill({ status: 404, json: { code: 'account_deletion_operation_not_found' } }),
  });
  const productReads: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/') && !path.startsWith('/api/v1/auth/')
      && path !== '/api/v1/account/deletion/capabilities' && path !== '/api/v1/account/deletion/operations/current') productReads.push(path);
  });

  const bootstrap = page.waitForRequest('**/api/v1/auth/browser/session');
  await page.goto(`${origin}/mcp/connect?kanban_request=${handle}`);
  expect((await bootstrap).headers()['x-kanban-platform']).toBeUndefined();

  const review = page.getByRole('link', { name: 'Review connection' });
  await expect(review).toHaveAttribute('href', `${origin}/connect/authorize?kanban_request=${handle}`);
  await expect(page).toHaveURL(`${origin}/mcp/connect`);
  await expect(page.getByText('Signed in as fixture@example.test.')).toBeVisible();
  expect(productReads).toEqual([]);
  expect(unexpected).toEqual([]);

  await page.reload();
  await expect(review).toBeVisible();

  await page.getByRole('button', { name: 'Return to Kanban' }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('kanban-tasker:mcp-continuation:v1'))).toBeNull();
  expect(unexpected).toEqual([]);
});

test('an interrupted deletion takes precedence over MCP consent and retains Apple recovery', async ({ page, context, origin }) => {
  const pending = { operationId: 'fixture-deletion', state: 'pending', deleted: false,
    failureCode: null, retryAfterSeconds: 0, statusReceipt: null };
  const needsApple = { ...pending, state: 'reauthorization_required' };
  let acknowledgments = 0;
  let releaseDiscovery!: () => void;
  const waitForDiscovery = new Promise<void>(resolve => { releaseDiscovery = resolve; });
  const unexpected = await installAppSession(context, origin, appSessionHtml, {
    '/api/v1/account/deletion/capabilities': route => route.fulfill({ json: { version: 1, durableDeletion: true } }),
    '/api/v1/account/deletion/operations/current': async route => {
      await waitForDiscovery;
      await route.fulfill({ json: pending });
    },
    '/api/v1/account/deletion/operations/acknowledge': route => {
      acknowledgments++;
      return route.fulfill({ json: needsApple });
    },
    '/api/v1/account/deletion/operations/status': route => route.fulfill({ json: needsApple }),
  });
  try {
    await page.goto(`${origin}/mcp/connect?kanban_request=${handle}`);
    await expect(page.getByText('Checking your account…')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Review connection' })).toHaveCount(0);
  } finally {
    releaseDiscovery();
  }
  const recovery = page.getByRole('dialog', { name: 'Account deletion' });
  await expect(recovery.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
  await expect(page.getByRole('main', { name: 'Account deletion pending', includeHidden: true })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Review connection', includeHidden: true })).toHaveCount(0);
  expect(acknowledgments).toBe(1);
  expect(unexpected).toEqual([]);
});

test('consent stays closed after a deletion check fails and can be retried', async ({ page, context, origin }) => {
  let checks = 0;
  const unexpected = await installAppSession(context, origin, appSessionHtml, {
    '/api/v1/account/deletion/capabilities': route => route.fulfill({ json: { version: 1, durableDeletion: true } }),
    '/api/v1/account/deletion/operations/current': route => ++checks === 1
      ? route.fulfill({ status: 503, json: { code: 'temporarily_unavailable' } })
      : route.fulfill({ status: 404, json: { code: 'account_deletion_operation_not_found' } }),
  });
  await page.goto(`${origin}/mcp/connect?kanban_request=${handle}`);
  await expect(page.getByRole('alert')).toContainText('check your account status');
  await expect(page.getByRole('link', { name: 'Review connection' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'Review connection' })).toHaveAttribute('href', `${origin}/connect/authorize?kanban_request=${handle}`);
  expect(checks).toBe(2);
  expect(unexpected).toEqual([]);
});

test('ordinary sign-in return stays ordinary without an explicit MCP request', async ({ page, context, origin }) => {
  const unexpected = await installAppSession(context, origin, appSessionHtml);

  const bootstrap = page.waitForRequest('**/api/v1/auth/browser/session');
  await page.goto(`${origin}/`);
  expect((await bootstrap).headers()['x-kanban-platform']).toBeUndefined();

  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Review connection' })).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('an arbitrary return URL cannot create a consent continuation', async ({ page, context, origin }) => {
  await installAppSession(context, origin, appSessionHtml);

  await page.goto(`${origin}/mcp/connect?kanban_request=${handle}&returnUrl=https://attacker.example`);

  await expect(page.getByRole('alert')).toContainText('Start a new connection');
  await expect(page.getByRole('link', { name: 'Review connection' })).toHaveCount(0);
  await expect(page).toHaveURL(`${origin}/mcp/connect`);
});

for (const path of ['/', '/auth/callback?code=synthetic-provider-code']) {
  test(`retains the opaque request across the existing provider return ${path}`, async ({ page, context, origin }) => {
    await installAppSession(context, origin, appSessionHtml);
    await context.addInitScript(handle => {
      sessionStorage.setItem('kanban-tasker:mcp-continuation:v1', JSON.stringify({
        handle, expiresAt: Date.now() + 600_000,
      }));
    }, handle);

    await page.goto(origin + path);

    await expect(page.getByRole('link', { name: 'Review connection' }))
      .toHaveAttribute('href', `${origin}/connect/authorize?kanban_request=${handle}`);
  });
}

for (const path of ['/', '/auth/callback?code=synthetic-provider-code']) {
  test(`expired provider return ${path} remains in connection UI across reload until cancelled`, async ({ page, context, origin }) => {
    const unexpected = await installAppSession(context, origin, appSessionHtml);
    await context.addInitScript(handle => {
      if (sessionStorage.getItem('fixture-expired-seeded')) return;
      sessionStorage.setItem('fixture-expired-seeded', 'true');
      sessionStorage.setItem('kanban-tasker:mcp-continuation:v1', JSON.stringify({ handle, expiresAt: Date.now() - 1 }));
    }, handle);
    const productReads: string[] = [];
    page.on('request', request => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/') && !pathname.startsWith('/api/v1/auth/') && pathname !== '/api/v1/account/deletion/capabilities') productReads.push(pathname);
    });

    await page.goto(origin + path);
    await expect(page.getByRole('heading', { name: 'Connection unavailable' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Review connection' })).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('kanban-tasker:mcp-continuation:v1'))).toBeNull();
    expect(productReads).toEqual([]);

    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Start a new connection');
    expect(productReads).toEqual([]);

    await page.getByRole('button', { name: 'Return to Kanban' }).click();
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('kanban-tasker:mcp-continuation-expired:v1'))).toBeNull();
    expect(unexpected).toEqual([]);
  });
}

for (const theme of ['light', 'dark']) {
  for (const width of [320, 1280]) {
    test(`connection page supports ${theme} at ${width}px with keyboard navigation`, async ({ page, context, origin }, testInfo) => {
      await installAppSession(context, origin, appSessionHtml);
      await context.addInitScript(theme => localStorage.setItem('kanban-tasker:theme', theme), theme);
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${origin}/mcp/connect?kanban_request=${handle}`);

      const review = page.getByRole('link', { name: 'Review connection' });
      await expect(review).toBeVisible();
      await expect(page.locator('.mcp-connect-card')).toHaveCSS('background-color', theme === 'dark' ? 'rgb(40, 40, 40)' : 'rgb(255, 255, 255)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.keyboard.press('Tab');
      await expect(review).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Return to Kanban' })).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath(`mcp-connect-${theme}-${width}.png`), fullPage: true });
    });
  }
}
