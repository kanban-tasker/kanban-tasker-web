import { test, expect, type Locator } from '../../support/playwright';
import { appSessionHtml, installAppSession } from '../../support/appSession';

async function expectInsideViewport(control: Locator, width: number, height: number) {
  await expect(control).toBeVisible();
  await expect.poll(async () => {
    const box = await control.boundingBox();
    return Boolean(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  }).toBe(true);
}

for (const viewport of [{ width: 390, height: 844 }, { width: 390, height: 600 }, { width: 844, height: 390 }]) {
  test(`mobile navigation keeps actions reachable at ${viewport.width}x${viewport.height}`, async ({ browser, origin, vite }) => {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, colorScheme: 'dark' });
    const html = await vite.transformIndexHtml('/', appSessionHtml);

    try {
      const unexpected = await installAppSession(context, origin, html);
      const page = await context.newPage();
      await page.goto(`${origin}/home`);
      const rail = page.locator('#app-navigation-rail');
      const expand = rail.getByRole('button', { name: 'Expand navigation' });
      const signOut = rail.getByRole('button', { name: 'Sign out' });
      const theme = rail.locator('.rail-theme-toggle');

      await expectInsideViewport(expand, viewport.width, viewport.height);
      await expectInsideViewport(signOut, viewport.width, viewport.height);
      await expectInsideViewport(theme, viewport.width, viewport.height);
      await expect(rail.locator('.rail-navigation')).toHaveCSS('scrollbar-width', 'none');
      const center = async (control: Locator) => {
        const box = await control.boundingBox();
        if (!box) throw new Error('Navigation control has no visible bounds.');
        return box.x + box.width / 2;
      };
      for (const control of [rail.getByRole('button', { name: 'Home', exact: true }), theme, signOut]) {
        await expect.poll(async () => Math.abs(await center(control) - await center(expand))).toBeLessThan(1);
      }
      await expect(theme).toHaveAccessibleName('Switch to dark theme');
      await theme.click();
      await expect(theme).toHaveAccessibleName('Switch to light theme');
      await expectInsideViewport(signOut, viewport.width, viewport.height);

      // Keyboard focus must reveal lower navigation without moving the footer.
      await expect(rail.getByRole('button', { name: 'Switch or manage workspace' })).toBeEnabled();
      await expand.focus();
      const account = rail.locator('[data-page="account"]');
      for (let index = 0; index < 10; index++) await page.keyboard.press('Tab');
      await expect(account).toBeFocused();
      await expectInsideViewport(account, viewport.width, viewport.height);
      await expect.poll(async () => Math.abs(await center(account) - await center(expand))).toBeLessThan(1);
      await expectInsideViewport(signOut, viewport.width, viewport.height);

      await expand.click();
      const drawer = page.locator('#app-navigation-drawer');
      await expect(drawer.locator('.rail-navigation')).toHaveCSS('scrollbar-width', 'thin');
      await expectInsideViewport(drawer.getByRole('button', { name: 'Close navigation' }), viewport.width, viewport.height);
      await expectInsideViewport(drawer.getByRole('button', { name: 'Sign out' }), viewport.width, viewport.height);
      await drawer.getByRole('button', { name: 'Home', exact: true }).click();
      await expect(drawer).toBeHidden();
      await expect(expand).toBeFocused();
      await expectInsideViewport(signOut, viewport.width, viewport.height);
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('navigation follows viewport height changes without clipping logout', async ({ browser, origin, vite }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const html = await vite.transformIndexHtml('/', appSessionHtml);

  try {
    const unexpected = await installAppSession(context, origin, html);
    const page = await context.newPage();
    await page.goto(`${origin}/home`);
    const rail = page.locator('#app-navigation-rail');

    for (const height of [844, 600, 390, 700]) {
      await page.setViewportSize({ width: 390, height });
      await expectInsideViewport(rail.getByRole('button', { name: 'Sign out' }), 390, height);
      await expectInsideViewport(rail.getByRole('button', { name: 'Expand navigation' }), 390, height);
      await expect.poll(() => rail.evaluate(element => Math.round(element.getBoundingClientRect().height))).toBe(height);
    }
    expect(unexpected).toEqual([]);
  } finally {
    await context.close();
  }
});

test('desktop navigation keeps its existing collapsed and expanded layout', async ({ browser, origin, vite }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const html = await vite.transformIndexHtml('/', appSessionHtml);

  try {
    const unexpected = await installAppSession(context, origin, html);
    const page = await context.newPage();
    await page.goto(`${origin}/home`);
    const rail = page.locator('#app-navigation');
    await expectInsideViewport(rail.getByRole('button', { name: 'Sign out' }), 1440, 900);
    await expectInsideViewport(rail.getByRole('button', { name: 'Account', exact: true }), 1440, 900);
    await expect(rail).toHaveCSS('width', '60px');

    await rail.getByRole('button', { name: 'Expand navigation' }).click();
    await expect(rail).toHaveCSS('width', '232px');
    await expectInsideViewport(rail.getByRole('button', { name: 'Sign out' }), 1440, 900);
    await expectInsideViewport(rail.getByRole('button', { name: 'Account', exact: true }), 1440, 900);
    expect(unexpected).toEqual([]);
  } finally {
    await context.close();
  }
});
