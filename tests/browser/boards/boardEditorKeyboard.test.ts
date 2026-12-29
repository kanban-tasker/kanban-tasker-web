import { expect, test } from '../../support/playwright';
import { appSessionHtml, emptyCollection, installAppSession } from '../../support/appSession';

test('board search and keyboard creation keep focus and preserve a failed draft', async ({ context, origin, page, vite }) => {
  const writes: string[] = [];
  const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
    '/api/v1/workspaces/6/boards': async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: emptyCollection });
      writes.push(route.request().method());
      return route.fulfill({ status: 409, json: { title: 'An active board already uses that name.' } });
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/boards`);
  await page.getByRole('button', { name: 'Switch board' }).click();
  const drawer = page.locator('#board-navigation');
  await expect(drawer.getByText('No boards yet')).toBeVisible();
  const search = drawer.getByRole('textbox', { name: 'Search boards' });
  await search.fill('Missing');
  await expect(drawer.getByText('No matching boards')).toBeVisible();
  await drawer.getByRole('button', { name: 'Clear board search' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await drawer.getByRole('button', { name: 'New board' }).click();

  const dialog = page.getByRole('dialog', { name: 'New board' });
  const name = dialog.getByRole('textbox', { name: 'Name' });
  const description = dialog.getByRole('textbox', { name: 'Description' });
  await expect(name).toBeFocused();
  await name.press('Enter');
  await name.fill('Studio');
  await description.fill('First line');
  await description.press('Enter');
  await expect(description).toHaveValue('First line\n');
  expect(writes).toEqual([]);
  await name.press('Enter');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(name).toHaveValue('Studio');
  await expect(description).toHaveValue('First line\n');
  expect(writes).toEqual(['POST']);
  expect(unexpected).toEqual([]);
});
