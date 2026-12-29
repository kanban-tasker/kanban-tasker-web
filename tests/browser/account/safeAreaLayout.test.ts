import { test, expect, type Locator } from '../../support/playwright';
import { appSessionHtml, emptyCollection, installAppSession } from '../../support/appSession';

type Insets = { top: number; right: number; bottom: number; left: number };

async function expectSafe(control: Locator, width: number, height: number, insets: Insets) {
  await expect(control).toBeVisible();
  await expect.poll(async () => {
    const box = await control.boundingBox();
    return Boolean(box && box.x >= insets.left && box.y >= insets.top
      && box.x + box.width <= width - insets.right + 1
      && box.y + box.height <= height - insets.bottom + 1);
  }).toBe(true);
}

for (const scenario of [
  { name: 'portrait', width: 390, height: 844, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { name: 'landscape', width: 844, height: 390, insets: { top: 0, right: 47, bottom: 21, left: 47 } },
]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`safe areas protect page content and navigation (${scenario.name}/${theme})`, async ({ browser, origin, vite }, testInfo) => {
      const { width, height, insets } = scenario;
      const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
      const html = await vite.transformIndexHtml('/', appSessionHtml);

      try {
        const unexpected = await installAppSession(context, origin, html, {
          '/api/v1/ai/availability': async route => route.fulfill({ json: { available: true, reason: null, policyVersion: 'synthetic-test' } }),
          '/api/v1/agenda/my-plate/tasks': async route => route.fulfill({ json: emptyCollection }),
          '/api/v1/notifications/push/config': async route => route.fulfill({ json: { enabled: false } }),
          '/api/v1/notifications/push/endpoints': async route => route.fulfill({ json: [] }),
          '/api/v1/notifications/preferences': async route => route.fulfill({ json: { dueRemindersPushEnabled: false } }),
        });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
        await page.goto(`${origin}/home`);
        await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
        const rail = page.locator('#app-navigation-rail');
        if (theme === 'dark') await rail.getByRole('button', { name: 'Switch to dark theme' }).click();

        // The rail paints the entire height; only its controls are inset.
        await expect.poll(async () => (await rail.boundingBox())?.y).toBe(0);
        await expect(rail).toHaveCSS('height', `${height}px`);
        await expect.poll(async () => (await rail.locator('.rail-logo').boundingBox())?.y).toBe(insets.top + 14);
        await expectSafe(rail.getByRole('button', { name: 'Sign out' }), width, height, insets);

        for (const [navigation, title] of [
          ['Home', 'Today'], ['Workspaces', 'Workspaces'], ['Lists', 'Lists'],
          ['Overview', 'My Plate'], ['Calendar', 'Task Calendar'], ['Scheduler', 'Scheduler'],
          ['AI Assistant', 'Kora'], ['Account', 'Account'],
        ]) {
          await rail.getByRole('button', { name: navigation, exact: true }).click();
          const heading = page.getByRole('heading', { name: title, exact: true, level: 1 });
          await expectSafe(heading, width, height, insets);
          await expect.poll(async () => (await heading.boundingBox())?.y).toBe(insets.top + 12);
          const content = page.locator('.workspace > .page-frame, .workspace > .workspaces-page, .workspace > .lists-page, .workspace > .ai-page');
          await expectSafe(content, width, height, insets);
        }

        await rail.getByRole('button', { name: 'Boards', exact: true }).click();
        await expectSafe(page.locator('.web-board'), width, height, insets);
        await page.getByRole('button', { name: 'Switch board' }).click();
        const boards = page.locator('#board-navigation');
        await expectSafe(boards.getByRole('button', { name: 'Close boards' }), width, height, insets);
        await expectSafe(boards.getByRole('button', { name: 'New board' }), width, height, insets);
        await boards.getByRole('button', { name: 'Close boards' }).click();

        await rail.getByRole('button', { name: 'Expand navigation' }).click();
        const drawer = page.locator('#app-navigation-drawer');
        await expectSafe(drawer.getByRole('button', { name: 'Close navigation' }), width, height, insets);
        await expectSafe(drawer.getByRole('button', { name: 'Sign out' }), width, height, insets);
        await drawer.getByRole('button', { name: 'Home', exact: true }).click();
        await expect(drawer).toBeHidden();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth
          && document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('safe-area.png') });
        expect(unexpected).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
}

test('workspace editor remains usable with safe areas and a reduced keyboard-sized viewport', async ({ browser, origin, vite }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const html = await vite.transformIndexHtml('/', appSessionHtml);
  const insets = { top: 59, right: 0, bottom: 34, left: 0 };

  try {
    const unexpected = await installAppSession(context, origin, html);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto(`${origin}/workspaces`);
    await page.getByRole('button', { name: 'New workspace', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const name = dialog.getByRole('textbox', { name: 'Workspace name' });
    await name.fill('Synthetic draft only');

    // This tests resize/reflow, not a claim to emulate the physical iOS keyboard.
    for (const height of [844, 390, 600]) {
      await page.setViewportSize({ width: 390, height });
      await expectSafe(dialog, 390, height, insets);
      await expectSafe(dialog.getByRole('button', { name: 'Cancel' }), 390, height, insets);
      await name.scrollIntoViewIfNeeded();
      await expectSafe(name, 390, height, insets);
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(unexpected).toEqual([]);
  } finally {
    await context.close();
  }
});

test('expanded wide landscape navigation retains its left safe area', async ({ browser, origin, vite }) => {
  const viewport = { width: 956, height: 440 };
  const insets = { top: 0, right: 47, bottom: 21, left: 47 };
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  try {
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    const unexpected = await installAppSession(context, origin, html);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto(`${origin}/home`);
    const rail = page.locator('#app-navigation');
    await rail.getByRole('button', { name: 'Expand navigation' }).click();
    await expect(page.locator('.shell')).toHaveClass(/rail-expanded/);
    await expectSafe(rail.getByRole('button', { name: 'Home', exact: true }), viewport.width, viewport.height, insets);
    await expectSafe(rail.getByRole('button', { name: 'Collapse navigation' }), viewport.width, viewport.height, insets);
    const signOut = rail.getByRole('button', { name: 'Sign out' });
    await signOut.scrollIntoViewIfNeeded();
    await expectSafe(signOut, viewport.width, viewport.height, insets);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    expect(unexpected).toEqual([]);
  } finally {
    await context.close();
  }
});

for (const viewport of [{ width: 390, height: 600 }, { width: 956, height: 440 }]) {
  test(`portaled list editor and fixed feedback honor safe areas (${viewport.width})`, async ({ browser, origin, vite }) => {
    const insets = viewport.width === 390
      ? { top: 59, right: 0, bottom: 34, left: 0 }
      : { top: 0, right: 47, bottom: 21, left: 47 };
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    try {
      const listHtml = await vite.transformIndexHtml('/', appSessionHtml.replace('/tests/fixtures/sessionStartup.tsx', '/tests/fixtures/listMutations.tsx'));
      const feedbackHtml = await vite.transformIndexHtml('/', appSessionHtml.replace('/tests/fixtures/sessionStartup.tsx', '/tests/fixtures/workflowPolish.tsx'));
      const unexpected: string[] = [];
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.startsWith('/api/')) {
          unexpected.push(url.href);
          return route.abort();
        }
        if (route.request().resourceType() === 'document') return route.fulfill({ body: url.pathname === '/lists' ? listHtml : feedbackHtml, contentType: 'text/html' });
        return route.continue();
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await page.goto(`${origin}/lists`);
      await page.getByRole('button', { name: 'Original', exact: true }).click();
      const editor = page.locator('.list-item-drawer-paper');
      await expectSafe(editor.getByRole('heading', { name: 'List item', exact: true }), viewport.width, viewport.height, insets);
      await expectSafe(editor.getByRole('button', { name: 'Save', exact: true }), viewport.width, viewport.height, insets);
      await expectSafe(editor.getByRole('button', { name: 'Cancel', exact: true }), viewport.width, viewport.height, insets);
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();

      for (const anchor of ['left', 'center', 'right']) {
        await page.goto(`${origin}/feedback?view=feedback&anchor=${anchor}`);
        await expectSafe(page.getByText('Workspace announcement', { exact: true }), viewport.width, viewport.height, insets);
        await expectSafe(page.getByRole('button', { name: 'Undo', exact: true }), viewport.width, viewport.height, insets);
      }
      await page.goto(`${origin}/feedback?view=tag-error`);
      await expectSafe(page.getByRole('alert'), viewport.width, viewport.height, insets);
      await expectSafe(page.getByRole('button', { name: 'Retry tag colors' }), viewport.width, viewport.height, insets);
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

for (const viewport of [{ width: 390, height: 600 }, { width: 844, height: 390 }]) {
  test(`task editor keeps close and save controls outside safe areas (${viewport.width})`, async ({ browser, origin, vite }) => {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    const html = await vite.transformIndexHtml('/', appSessionHtml.replace('/tests/fixtures/sessionStartup.tsx', '/tests/fixtures/workflowPolish.tsx'));
    const insets = viewport.width === 390
      ? { top: 59, right: 0, bottom: 34, left: 0 }
      : { top: 0, right: 47, bottom: 21, left: 47 };

    try {
      const unexpected: string[] = [];
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.startsWith('/api/')) {
          unexpected.push(url.href);
          return route.abort();
        }
        if (route.request().resourceType() === 'document') return route.fulfill({ body: html, contentType: 'text/html' });
        return route.continue();
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await page.goto(`${origin}/editor?view=editor&theme=dark`);
      await expectSafe(page.getByRole('button', { name: 'Close task editor' }), viewport.width, viewport.height, insets);
      await expectSafe(page.getByRole('button', { name: 'Save', exact: true }), viewport.width, viewport.height, insets);
      const title = page.getByRole('textbox', { name: 'Title', exact: true });
      await title.fill('Retained safe-area draft');
      await title.scrollIntoViewIfNeeded();
      await expectSafe(title, viewport.width, viewport.height, insets);
      await expect(title).toHaveValue('Retained safe-area draft');
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('signed-out landscape controls stay outside the screen cutouts', async ({ browser, origin, vite }) => {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const html = await vite.transformIndexHtml('/', appSessionHtml);
  const insets = { top: 0, right: 47, bottom: 21, left: 47 };

  try {
    const unexpected = await installAppSession(context, origin, html, {
      '/api/v1/auth/browser/session': async route => route.fulfill({ status: 401, json: {} }),
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto(`${origin}/home`);
    const theme = page.locator('.signin-theme-toggle');
    await expectSafe(theme, 844, 390, insets);
    const panel = page.locator('.signin-panel');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(insets.left);
    expect(box!.x + box!.width).toBeLessThanOrEqual(844 - insets.right);
    expect(unexpected).toEqual([]);
  } finally {
    await context.close();
  }
});
