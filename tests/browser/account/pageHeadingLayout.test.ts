import { test, expect } from '../../support/playwright';
import { appSessionHtml, emptyCollection, installAppSession } from '../../support/appSession';

for (const viewport of [{ width: 1920, height: 900 }, { width: 900, height: 600 }, { width: 390, height: 600 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`page headings share the logo's top band (${theme}/${viewport.width})`, async ({ browser, origin, vite }) => {
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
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
        await page.goto(`${origin}/home`);
        const rail = page.locator(viewport.width > 900 ? '#app-navigation' : '#app-navigation-rail');
        if (theme === 'dark') await rail.getByRole('button', { name: 'Switch to dark theme' }).click();

        for (const [navigation, title] of [
          ['Home', 'Today'], ['Workspaces', 'Workspaces'], ['Lists', 'Lists'],
          ['Overview', 'My Plate'], ['Calendar', 'Task Calendar'], ['Scheduler', 'Scheduler'],
          ['AI Assistant', 'Kora'], ['Account', 'Account'],
        ]) {
          await rail.getByRole('button', { name: navigation, exact: true }).click();
          const heading = page.getByRole('heading', { name: title, exact: true, level: 1 });
          await expect(heading).toBeVisible();
          await expect.poll(async () => (await heading.boundingBox())?.y).toBe(12);
          const logo = await rail.locator('.rail-logo').boundingBox();
          const bounds = await heading.boundingBox();
          expect(Math.abs(bounds!.y - logo!.y)).toBeLessThanOrEqual(2);

          const workspace = await page.locator('.workspace').boundingBox();
          const gutter = viewport.width > 900 ? 20 : 14;
          const centeredAccount = navigation === 'Account' && workspace!.width - gutter * 2 > 1200;
          const expectedLeft = workspace!.x + (centeredAccount ? (workspace!.width - 1200) / 2 : gutter);
          expect(bounds!.x).toBeCloseTo(expectedLeft, 0);

          if (navigation === 'Lists' || navigation === 'AI Assistant') {
            const panel = page.locator(navigation === 'Lists' ? '.lists-rail-panel' : '.ai-chat-panel');
            if (navigation === 'Lists' || viewport.width <= 900) {
              expect((await panel.boundingBox())!.x).toBeCloseTo(bounds!.x, 0);
            } else {
              expect((await page.locator('.ai-side-panel').boundingBox())!.x).toBeCloseTo(bounds!.x, 0);
            }
          }

          if (navigation === 'Workspaces') {
            const frame = page.locator('.workspaces-page');
            const inner = await page.locator('.workspaces-page-inner').boundingBox();
            const outer = await frame.boundingBox();
            expect(inner!.x - outer!.x).toBe(gutter);
            expect(inner!.width).toBeGreaterThan(outer!.width - 80);
            await expect(page.getByRole('heading', { name: 'Fixture workspace', exact: true })).toBeVisible();
            const card = await page.locator('.workspace-management-card').boundingBox();
            expect(card!.width).toBeLessThan(650);
            await expect.poll(() => frame.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
          }
        }
        expect(unexpected).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
}
