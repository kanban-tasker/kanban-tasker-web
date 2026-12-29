import assert from 'node:assert/strict';
import { expect, test, type Locator, type Page, type Route } from '../../support/playwright';

test.beforeEach(async ({ context, vite, origin }) => {
  // Actual component, isolated in-memory service; never uses a customer session or API.
  const html = await vite.transformIndexHtml(
    '/list-harness',
    '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/tests/fixtures/listMutations.tsx"></script></body></html>',
  );

  await context.route('**/*', (route: Route) => {
    if (!route.request().url().startsWith(`${origin}/`)) return route.abort();

    if (new URL(route.request().url()).pathname === '/list-harness')
      return route.fulfill({ body: html, contentType: 'text/html' });

    return route.continue();
  });
});

async function startHeldSave(page: Page, submit: Locator) {
  await page.evaluate(() => {
    window.listMutationsFixture.holdSave = true;
  });
  await submit.click();
  await page.waitForFunction(() => typeof window.listMutationsFixture.releaseSave === 'function');
}

async function releaseSave(page: Page) {
  await page.evaluate(() => {
    window.listMutationsFixture.holdSave = false;
    window.listMutationsFixture.releaseSave();
  });
}

test('quick add ignores composing and repeated Enter', async ({ page, origin }) => {
  await page.goto(`${origin}/list-harness`);
  const input = page.getByRole('textbox', { name: 'New item', exact: true });

  await input.fill('One entry');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await input.dispatchEvent('keydown', { key: 'Enter', repeat: true });
  await expect(input).toHaveValue('One entry');
  await input.press('Enter');
  await expect(page.getByText('One entry', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
});

test('a slow quick add preserves the next item title', async ({ page, origin }) => {
  await page.goto(`${origin}/list-harness`);
  const input = page.getByRole('textbox', { name: 'New item', exact: true });
  const add = page.getByRole('button', { name: 'Add item', exact: true });

  await input.fill('First entry');
  await startHeldSave(page, add);
  await input.fill('Next entry');
  await expect(add).toBeDisabled();
  await input.press('Enter');
  await releaseSave(page);

  await expect(page.getByText('First entry', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('Next entry');
  await expect(page.getByText('Next entry', { exact: true })).toHaveCount(0);
  await add.click();
  await expect(page.getByText('Next entry', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
});

for (const target of ['another item', 'the same item']) {
  test(`a slow list item save preserves newer edits to ${target}`, async ({ page, origin }) => {
    await page.goto(`${origin}/list-harness`);
    if (target === 'another item') {
      await page.getByRole('textbox', { name: 'New item', exact: true }).fill('Second');
      await page.getByRole('button', { name: 'Add item', exact: true }).click();
      await expect(page.getByText('Second', { exact: true })).toBeVisible();
    }

    const drawer = page.locator('.list-item-drawer');
    const title = drawer.getByRole('textbox', { name: 'Title' });
    const save = drawer.getByRole('button', { name: 'Save', exact: true });

    await page.getByText('Original', { exact: true }).click();
    await title.fill('Submitted edit');
    await startHeldSave(page, save);

    if (target === 'another item') {
      await drawer.getByRole('button', { name: 'Close list item' }).click();
      await page.getByText('Second', { exact: true }).click();
      await expect(title).toHaveValue('Second');
    }
    await title.fill('Newer edit');
    await expect(save).toBeDisabled();
    await releaseSave(page);

    await expect(save).toBeEnabled();
    await expect(title).toHaveValue('Newer edit');
    await save.click();
    await expect(drawer).toBeHidden();
    await expect(page.getByText('Newer edit', { exact: true })).toBeVisible();
    if (target === 'another item')
      await expect(page.getByText('Submitted edit', { exact: true })).toBeVisible();
  });
}

for (const { width, mode } of [1280, 390].flatMap((width) =>
  ['light', 'dark'].map((mode) => ({ width, mode })),
)) {
  test(`list mutations preserve counts, copy ownership, focus and refresh recovery (${width} / ${mode})`, async ({
    page,
    origin,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });

    page.setDefaultTimeout(10000);

    const errors: string[] = [];

    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error(error.message);
    });
    await page.goto(`${origin}/list-harness?theme=${mode}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'New list', exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });

    const count = () => page.locator('.lists-selector .MuiChip-label');

    await page.getByText('Original', { exact: true }).waitFor();
    const collectionSearch = page.getByRole('textbox', { name: 'Search lists' });
    await collectionSearch.fill('Fixture');
    await page.getByRole('button', { name: 'Clear collection search' }).click();
    await expect(collectionSearch).toBeFocused();
    await expect(collectionSearch).toHaveValue('');
    await expect(page.locator('.lists-selector [aria-current="true"]')).toBeVisible();

    for (const scale of [1, 2]) {
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = `${value * 100}%`;
      }, scale);

      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        true,
        `${width}px/${scale * 100}%: no page overflow`,
      );

      const alignment = await page
        .locator('.list-item-row')
        .filter({ hasText: 'Original' })
        .evaluate((row) => {
          const checkbox = row
            .querySelector<HTMLElement>('input[type="checkbox"]')!
            .getBoundingClientRect();
          const title = row
            .querySelector<HTMLElement>('.list-item-main > .MuiTypography-root')!
            .getBoundingClientRect();

          return Math.abs(checkbox.y + checkbox.height / 2 - title.y - title.height / 2);
        });

      assert.ok(
        alignment <= 1,
        `${width}px/${mode}/${scale * 100}%: plain item title aligns with checkbox`,
      );
    }

    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.getByRole('textbox', { name: 'New item', exact: true }).fill('Added');

    if (mode === 'dark')
      await page.getByRole('textbox', { name: 'New item', exact: true }).press('Enter');
    else await page.getByRole('button', { name: 'Add item', exact: true }).click();

    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('.lists-selector .MuiChip-label')?.textContent === '2',
    );

    assert.equal(await count().innerText(), '2');
    assert.equal(await page.evaluate(() => window.listMutationsFixture.parentOpen), 2);

    // A search must not reduce the unfiltered collection badge.
    await page.getByRole('textbox', { name: 'Search list items' }).fill('Added');
    await page
      .locator('.list-item-row')
      .filter({ hasText: 'Original' })
      .waitFor({ state: 'hidden' });

    assert.equal(await count().innerText(), '2');

    const selectorBounds = await page.locator('.lists-selector').boundingBox();

    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = true;
      window.listMutationsFixture.listLoads = [];
    });
    await page.locator('.list-item-row').filter({ hasText: 'Added' }).getByRole('checkbox').click();
    await page.waitForFunction(() => window.listMutationsFixture.listLoads.length === 1);

    assert.equal(
      await page.getByText(/Loading lists/).count(),
      0,
      'Aggregate refresh must not insert a loading row',
    );

    assert.equal(await page.locator('.lists-selector').getAttribute('aria-busy'), 'true');

    assert.equal(
      (await page.locator('.lists-selector').boundingBox())!.y,
      selectorBounds!.y,
      'Collection rows stay stationary during checkbox refresh',
    );

    assert.equal(
      await count().innerText(),
      '2',
      'Retain the last authoritative count until the refresh completes',
    );

    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = false;
      window.listMutationsFixture.listLoads[0].resolve();
      window.listMutationsFixture.listLoads = [];
    });
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('.lists-selector .MuiChip-label')?.textContent === '1',
    );
    await page.getByRole('button', { name: 'Show completed', exact: true }).click();
    await page
      .locator('.list-item-row')
      .filter({ hasText: 'Added' })
      .getByRole('checkbox')
      .uncheck();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('.lists-selector .MuiChip-label')?.textContent === '2',
    );
    await page
      .locator('.list-item-row')
      .filter({ hasText: 'Added' })
      .getByTitle('Archive item')
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('.lists-selector .MuiChip-label')?.textContent === '1',
    );
    await page.getByRole('textbox', { name: 'Search list items' }).fill('');

    const copy = page.getByTitle('Copy to board task');

    // Failed old API requests cannot leak errors or clear the new scope's busy state.
    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = true;
    });
    await page.getByRole('button', { name: 'Refresh list', exact: true }).click();
    await page.waitForFunction(() => window.listMutationsFixture.listLoads.length === 1);
    await page.evaluate(() => window.listMutationsFixture.replaceApi());
    await page.waitForFunction(() => window.listMutationsFixture.listLoads.length === 2);
    await page.evaluate(() =>
      window.listMutationsFixture.listLoads[0].reject(new Error('Old scope failure.')),
    );
    await page.waitForTimeout(100);

    assert.equal(await copy.count(), 0, 'Old API scope rows are hidden while replacement loads');
    assert.equal(await page.getByText('Old scope failure.', { exact: true }).count(), 0);

    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = false;
      window.listMutationsFixture.listLoads[1].resolve();
    });
    await page.waitForFunction(() => {
      const button = document.querySelector<HTMLElement>('[title="Copy to board task"]');

      return button && !(button as HTMLButtonElement).disabled;
    });
    await page.evaluate(() => {
      window.listMutationsFixture.holdCopy = true;
    });
    await copy.click();
    // An in-flight click cannot send the same command twice, even before React repaints.
    await page.evaluate(() =>
      document.querySelector<HTMLElement>('[title="Copy to board task"]')!.click(),
    );

    assert.equal(await page.evaluate(() => window.listMutationsFixture.copies), 1);
    assert.equal(await copy.isDisabled(), true);

    await page.evaluate(() => {
      window.listMutationsFixture.releaseCopy();
      window.listMutationsFixture.holdCopy = false;
    });
    await page.getByRole('status').filter({ hasText: 'Copied' }).waitFor();
    await page
      .getByRole('region', { name: 'Board snapshot' })
      .getByText('Original', { exact: true })
      .waitFor();

    assert.equal(await page.locator('.list-item-row').count(), 1, 'copy retains source');

    // A failed refresh is not a failed mutation and must never replay it.
    await page.evaluate(() => {
      window.listMutationsFixture.failRefresh = true;
    });
    await copy.click();
    await page.getByText(/copied.*refresh/i).waitFor();

    assert.equal(await page.evaluate(() => window.listMutationsFixture.copies), 2);

    await page.evaluate(() => {
      window.listMutationsFixture.failCopy = true;
      window.listMutationsFixture.failRefresh = false;
    });
    await copy.click();
    await page.getByText('Copy denied.', { exact: true }).waitFor();

    assert.equal(
      await page.getByRole('status').filter({ hasText: 'Copied' }).count(),
      0,
      'no stale success after denied copy',
    );

    // Drawer copy feedback remains visible in the modal, including keyboard access.
    await page.evaluate(() => {
      window.listMutationsFixture.failCopy = false;
    });
    await page.locator('.list-item-main').focus();
    await page.keyboard.press('Space');

    const drawer = page.locator('.list-item-drawer');
    await expect(drawer.getByRole('combobox', { name: 'Repeats' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Close list item' })).toBeVisible();

    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('.list-item-drawer input') === document.activeElement,
    );

    for (let tab = 0; tab < 14; tab++) {
      await page.keyboard.press('Tab');

      assert.equal(
        await page.evaluate(() =>
          Boolean(document.activeElement?.closest<HTMLElement>('.MuiDrawer-root')),
        ),
        true,
        'drawer focus stays trapped',
      );
    }

    await drawer.getByRole('button', { name: 'Copy to board', exact: true }).click();
    await drawer
      .getByRole('status')
      .filter({ hasText: 'Copied to Fixture board / Open' })
      .waitFor();
    await page.evaluate(() => {
      window.listMutationsFixture.failCopy = true;
    });
    await drawer.getByRole('button', { name: 'Copy to board', exact: true }).click();
    await drawer.getByRole('alert').getByText('Copy denied.', { exact: true }).waitFor();

    assert.equal(
      await page.getByText('Copy denied.', { exact: true }).count(),
      1,
      'one error announcement',
    );

    await page.evaluate(() => {
      window.listMutationsFixture.failCopy = false;
    });
    await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.classList.contains('list-item-main'));
    // Late old-workspace results cannot refresh the new workspace or show success there.
    await page.evaluate(() => {
      window.listMutationsFixture.failCopy = false;
      window.listMutationsFixture.holdCopy = true;
    });
    await copy.click();
    await page.evaluate(() => window.listMutationsFixture.switchWorkspace());
    await page.getByText('Original', { exact: true }).last().waitFor();
    await page.evaluate(() => window.listMutationsFixture.releaseCopy());
    await page.waitForTimeout(100);

    assert.equal(await page.getByRole('status').filter({ hasText: 'Copied' }).count(), 0);

    // Leaving Lists for Boards during the POST must still revalidate parent tasks.
    const visibleBefore = await page
      .getByRole('region', { name: 'Board snapshot' })
      .locator('div')
      .count();

    await copy.click();
    await page.evaluate(() => window.listMutationsFixture.leave());
    await page.evaluate(() => window.listMutationsFixture.releaseCopy());
    await page.waitForFunction(
      (before) =>
        document.querySelector<HTMLElement>('[aria-label="Board snapshot"]')!.childElementCount >
        before,
      visibleBefore,
    );
    // Nested reload during archive must not enable Add until the outer refresh completes.
    await page.evaluate(() => {
      window.listMutationsFixture.holdCopy = false;
      window.listMutationsFixture.returnToLists();
    });
    await page.getByTitle('Edit list').click();
    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = true;
      window.listMutationsFixture.listLoads = [];
    });
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.waitForFunction(() => window.listMutationsFixture.listLoads.length === 1);
    await page.evaluate(() => window.listMutationsFixture.listLoads[0].resolve());
    await page.waitForFunction(() => window.listMutationsFixture.listLoads.length === 2);
    await page.getByRole('textbox', { name: 'New item', exact: true }).fill('Do not submit');

    assert.equal(
      await page.getByRole('button', { name: 'Add item', exact: true }).isDisabled(),
      true,
    );

    await page.evaluate(() => {
      window.listMutationsFixture.holdListLoads = false;
      window.listMutationsFixture.listLoads[1].resolve();
    });
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('button')).some(
        (button) => button.textContent === 'Add item' && !(button as HTMLButtonElement).disabled,
      ),
    );

    assert.deepEqual(errors, []);

    console.log(
      `${width}px/${mode}: list counts/filter/complete/archive, board copy/feedback, duplicate guard, failure, keyboard/200% text and workspace isolation passed.`,
    );
  });
}
