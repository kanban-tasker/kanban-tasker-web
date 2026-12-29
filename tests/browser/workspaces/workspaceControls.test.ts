import { expect, test } from '../../support/playwright';
import { appSessionHtml, installAppSession } from '../../support/appSession';

for (const width of [320, 1280]) {
  test(`workspace search and empty list creation support the keyboard at ${width}px`, async ({ context, origin, page, vite }) => {
    await page.setViewportSize({ width, height: 800 });
    const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
      '/api/v1/paging/capabilities': route => route.fulfill({ json: {
        version: 1, defaultPageSize: 50, maxPageSize: 100,
        collections: ['workspaces', 'boards', 'tasks', 'tags', 'lists', 'list-append', 'agenda-summary', 'agenda-tasks'],
      } }),
    });
    const writes: string[] = [];
    await page.route(`${origin}/api/v1/workspaces**`, route => {
      if (route.request().method() !== 'POST') return route.fallback();
      writes.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 409, json: { detail: 'Name already in use.' } });
    });
    await page.goto(`${origin}/home`);
    const rail = page.locator(width > 900 ? '#app-navigation' : '#app-navigation-rail');
    await rail.getByRole('button', { name: 'Workspaces', exact: true }).click();
    const search = page.getByRole('textbox', { name: 'Search workspace names and descriptions' });
    await search.fill('Fixture');
    await page.getByRole('button', { name: 'Clear workspace search' }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');
    await search.fill('Fixture');
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Fixture workspace' })).toBeVisible();

    const dialog = page.getByRole('dialog');
    for (const [action, label, submit, path] of [
      ['New workspace', 'Workspace name', 'Create', '/api/v1/workspaces'],
      ['New list', 'Name', 'Save', '/api/v1/workspaces/6/lists'],
    ]) {
      if (action === 'New list') {
        await rail.getByRole('button', { name: 'Lists', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Create your first list' })).toBeVisible();
        await expect(page.getByRole('button', { name: action, exact: true })).toHaveCount(1);
      }
      await page.getByRole('button', { name: action, exact: true }).click();
      const name = dialog.getByRole('textbox', { name: label, exact: true });
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute('aria-required', 'true');
      await name.fill('  ');
      await name.press('Enter');
      const save = dialog.getByRole('button', { name: submit, exact: true });
      await expect(save).toBeDisabled();
      await name.fill('Sample');
      await expect(save).toBeEnabled();
      const description = dialog.getByRole('textbox', { name: 'Description' });
      await description.fill('Notes');
      await description.press('Enter');
      await expect(description).toHaveValue('Notes\n');
      await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(writes).toEqual([]);
      await name.press('Enter');
      await expect(dialog.getByRole('alert')).toBeVisible();
      expect(writes.splice(0)).toEqual([path]);
      await expect(name).toHaveValue('Sample');
      await name.press('Escape');
      await expect(dialog).toBeHidden();
    }
    expect(unexpected).toEqual([]);
  });
}
