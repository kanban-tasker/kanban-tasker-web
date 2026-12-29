import { expect, test } from '../../support/playwright';
import { appSessionHtml, emptyCollection, installAppSession } from '../../support/appSession';

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`Kora prompts, drafts and keyboard dialogs (${viewport.width})`, async ({ page, context, origin, vite }, testInfo) => {
    const mobile = viewport.width === 390;
    const html = await vite.transformIndexHtml('/', appSessionHtml);
    const chats = Array.from({ length: 12 }, (_, index) => ({
      id: 12 - index,
      workspaceId: 6,
      title: `Saved plan ${12 - index}`,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    }));
    const unexpected = await installAppSession(context, origin, html, {
      '/api/v1/paging/capabilities': route => route.fulfill({ json: {
        version: 1,
        defaultPageSize: 50,
        maxPageSize: 100,
        collections: ['workspaces', 'boards', 'tasks', 'tags', 'lists', 'configured-columns',
          'effective-board-columns', 'agenda-summary', 'agenda-tasks', 'agenda-task-anchors',
          'agenda-task-before-anchors', 'ai-conversations', 'ai-conversation-anchors', 'ai-conversation-before-anchors'],
      } }),
      '/api/v1/workspaces/6/ai/conversations': route => {
        expect(route.request().method()).toBe('GET');
        return route.fulfill({ json: { ...emptyCollection, items: chats, totalCount: chats.length } });
      },
    });

    await page.setViewportSize(viewport);
    await page.goto(`${origin}/ai`);
    if (!mobile) await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme-switching', 'true');
    const prompts = page.getByRole('group', { name: 'Send a prompt' });
    const draft = page.getByRole('textbox', { name: 'Ask Kora' });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await expect(prompts.getByRole('button')).toHaveCount(4);
    await expect(prompts).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('prompts.png') });

    if (mobile) {
      for (const width of [320, 641, 844, 920]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 600 });
        await expect(send).toBeInViewport({ ratio: 1 });
        await expect(draft).toBeInViewport({ ratio: 1 });
        await expect(prompts).toBeInViewport({ ratio: 1 });
        if (width === 844) await page.screenshot({ path: testInfo.outputPath('landscape.png') });

        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        await expect(page.getByRole('heading', { name: 'Kora', exact: true })).toBeInViewport({ ratio: 1 });
        await expect(send).toBeInViewport({ ratio: 1 });
        await expect(draft).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: 'Context: All boards' })).toBeVisible();
        await expect.poll(() => page.locator('.ai-topbar').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      }
      await page.setViewportSize(viewport);
    }

    await draft.fill('Unsent draft');
    await draft.press('Shift+Enter');
    await expect(draft).toHaveValue('Unsent draft\n');
    const help = page.getByRole('button', { name: 'What can Kora do?' });
    await help.press('Enter');
    await expect(page.getByRole('dialog', { name: 'What can Kora do?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toBeFocused();

    const openChats = page.getByRole('button', { name: 'Chats', exact: true });
    if (mobile) await openChats.press('Enter');
    const remove = page.getByRole('button', { name: 'Delete Saved plan 12' });
    await expect(remove).toBeInViewport({ ratio: 1 });
    if (mobile) {
      await expect(page.getByRole('button', { name: /^Saved plan 7 / })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('saved-chats.png') });
    }
    await remove.press('Enter');
    const confirm = page.getByRole('dialog', { name: 'Delete chat?' });
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(remove).toBeFocused();

    if (mobile) {
      await page.keyboard.press('Escape');
      await expect(openChats).toBeFocused();
    }
    await expect(draft).toHaveValue('Unsent draft\n');
    expect(unexpected).toEqual([]);
  });
}
