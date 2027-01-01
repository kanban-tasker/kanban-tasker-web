import assert from 'node:assert/strict';
import { expect, test, type Route, type BrowserContext, type Page } from '../../support/playwright';
import type { ViteDevServer } from 'vite';

async function openDrawer({ context, page, vite, origin }: {
  context: BrowserContext;
  page: Page;
  vite: ViteDevServer;
  origin: string;
}, width: number, query = '') {
  const html = await vite.transformIndexHtml(
    '/',
    '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/taskChecklistSave.tsx"></script></body></html>',
  );

  await page.setViewportSize({ width, height: 900 });

  await context.route('**/*', (route: Route) =>
    new URL(route.request().url()).origin !== origin
      ? route.abort()
      : route.request().resourceType() === 'document'
        ? route.fulfill({ body: html, contentType: 'text/html' })
        : route.continue(),
  );

  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + query, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  return errors;
}

for (const width of [390, 1280]) {
  test(`Task drawer preserves acknowledged writes and never repeats an uncertain append (${width})`, async ({
    context,
    page,
    vite,
    origin,
  }) => {
    test.setTimeout(90_000);

    const errors = await openDrawer({ context, page, vite, origin }, width);

    const newStep = page.getByRole('textbox', { name: 'New step', exact: true });
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    const sections = page.getByRole('navigation', { name: 'Task sections' });
    await sections.getByRole('link', { name: 'Activity', exact: true }).press('Enter');
    await expect(page.getByRole('region', { name: 'Activity' })).toBeFocused();
    await expect(title).not.toBeInViewport();
    await expect(sections).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();

    await sections.getByRole('link', { name: 'Details', exact: true }).press('Enter');
    await expect(title).toBeInViewport({ ratio: 1 });
    await title.fill('  ');
    await page.locator('.task-editor-save-action').click();
    await expect(title).toBeFocused();
    await expect(title).toHaveAccessibleDescription('Enter a task title.');
    await title.fill('Checkpoint task');
    await expect(title).not.toHaveAttribute('aria-invalid', 'true');

    const add = page.locator('.task-editor-steps').getByRole('button', { name: 'Add', exact: true });

    await expect(newStep).toHaveAccessibleDescription(/New steps are saved with the task/);
    await newStep.fill('   ');
    await expect(add).toBeDisabled();
    await newStep.press('Enter');
    await expect(page.locator('.task-editor-step-row')).toHaveCount(0);

    await newStep.fill('  First complete  ');
    await newStep.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await newStep.dispatchEvent('keydown', { key: 'Enter', repeat: true });
    await newStep.press('Shift+Enter');
    await expect(newStep).toHaveValue('  First complete  ');
    await newStep.press('Enter');
    await expect(newStep).toBeFocused();
    await expect(newStep).toHaveValue('');
    await expect(add).toBeDisabled();

    await newStep.fill('Second pending');
    await add.click();
    await expect(newStep).toBeFocused();
    await expect(page.locator('.task-editor-step-row')).toHaveCount(2);
    assert.deepEqual(await page.evaluate(() => window.checklistSave.tasks), []);

    await page.getByRole('checkbox', { name: 'Complete step: First complete' }).check();

    assert.equal(
      await page.getByRole('checkbox', { name: 'Complete step: Second pending' }).isChecked(),
      false,
    );

    await page.locator('.task-editor-save-action').click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);

    assert.deepEqual(await page.evaluate(() => window.checklistSave.tasks), [0]);
    assert.equal(await page.evaluate(() => window.checklistSave.saved[0].isComplete), true);

    assert.equal(
      await page
        .locator('input')
        .evaluateAll(
          (inputs) =>
            inputs.filter((input) => (input as HTMLInputElement).value === 'Second pending').length,
        ),
      1,
    );

    await page.evaluate(() => {
      window.checklistSave.failSecond = false;
    });
    await page.locator('.task-editor-save-action').click();
    await page.waitForFunction(() => window.checklistSave.saved.length === 2);

    assert.deepEqual(await page.evaluate(() => window.checklistSave.tasks), [0, 7]);

    assert.deepEqual(await page.evaluate(() => window.checklistSave.appends), [
      'First complete',
      'Second pending',
      'Second pending',
    ]);

    await newStep.fill('After retry');
    await newStep.press('Enter');
    await expect(page.getByRole('checkbox', { name: 'Complete step: After retry' })).toHaveCount(1);
    await page.locator('.task-editor-save-action').click();
    await expect.poll(() => page.evaluate(() => window.checklistSave.saved.map(step => step.title)))
      .toEqual(['First complete', 'Second pending', 'After retry']);

    await page.reload();
    await page.evaluate(() => {
      window.checklistSave.unknown = true;
    });
    await newStep.fill('Unknown add');
    await newStep.press('Enter');
    await page.locator('.task-editor-save-action').click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);
    await page.getByText(/A step may already have been added/).waitFor();
    await page.locator('.task-editor-save-action').click();
    await page.getByText(/previous add has an unknown outcome/).waitFor();

    assert.equal(await page.evaluate(() => window.checklistSave.appends.length), 1);
    assert.equal(await page.evaluate(() => window.checklistSave.tasks.length), 1);
    assert.deepEqual(errors, []);
  });

  test(`Checklist page arriving before append receipt preserves each draft once (${width})`, async ({
    context, page, vite, origin,
  }) => {
    const errors = await openDrawer({ context, page, vite, origin }, width, '/?lost-completion&early-page');
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    const titles = ['Same name', 'Middle', 'Same name'];
    for (const title of titles) {
      await add.fill(title);
      await add.press('Enter');
    }
    const rows = page.locator('.task-editor-step-row');
    await rows.first().getByRole('checkbox').check();
    await page.locator('.task-editor-save-action').click();
    await expect(page.getByText('Lost completion response', { exact: true })).toBeVisible();

    const checkRows = async () => {
      await expect(rows).toHaveCount(titles.length);
      await expect(rows.first()).toHaveAttribute('data-step-id', '10');
      await expect(rows.first().getByRole('checkbox')).toBeChecked();
      await expect(rows.last().getByRole('checkbox')).not.toBeChecked();
      for (const [index, title] of titles.entries())
        await expect(rows.nth(index).getByRole('textbox')).toHaveValue(title);
    };
    await checkRows();
    const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
    await retry.click();
    await expect(retry).toHaveCount(0);
    await checkRows();
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.appends).toEqual(['Same name']);
    expect(result.completionReads).toEqual([[7, 3, 10]]);
    expect(result.retryMutations).toEqual([]);
    expect(errors).toEqual([]);
  });

  for (const snapshot of ['empty', 'partial', 'existing']) {
    test(`Stale checklist page preserves acknowledged appends (${snapshot}, ${width})`, async ({
      context, page, vite, origin,
    }) => {
      const query = '/?lost-completion&stale-page&' + snapshot;
      const errors = await openDrawer({ context, page, vite, origin }, width, query);
      const add = page.getByRole('textbox', { name: 'New step', exact: true });
      const titles = snapshot === 'partial' ? ['Same name', 'Middle', 'Same name', 'Last'] : ['Same name', 'Same name'];
      for (const title of titles) {
        await add.fill(title);
        await add.press('Enter');
      }
      const rows = page.locator('.task-editor-step-row');
      const index = titles.length - 2;
      await rows.nth(index).getByRole('checkbox').check();
      const save = page.locator('.task-editor-save-action');
      await save.click();
      await expect(page.getByText('Lost completion response', { exact: true })).toBeVisible();

      const checkRows = async (saved: number) => {
        await expect(rows).toHaveCount(titles.length);
        for (const [i, title] of titles.entries()) {
          const row = rows.nth(i);
          await expect(row.getByRole('textbox')).toHaveValue(title);
          await expect(row.getByRole('checkbox')).toBeChecked({ checked: i === index });
          if (i < saved) await expect(row).toHaveAttribute('data-step-id', String(10 + i));
          else await expect(row).not.toHaveAttribute('data-step-id');
        }
        await expect(page.locator('.task-editor-steps').getByText(`1/${titles.length}`, { exact: true })).toBeVisible();
      };
      await checkRows(index + 1);
      const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
      await retry.click();
      await expect(retry).toHaveCount(0);
      await checkRows(index + 1);

      // The next save appends only the remaining draft and publishes the full page.
      await save.click();
      await checkRows(titles.length);
      const result = await page.evaluate(() => window.checklistSave);
      expect(result.tasks).toEqual([snapshot === 'existing' ? 7 : 0, 7]);
      expect(result.appends).toEqual(titles);
      expect(result.updates).toHaveLength(1);
      expect(result.completionReads).toEqual([[7, 3, 10 + index]]);
      expect(result.retryMutations).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  for (const outcome of ['committed', 'uncommitted', 'change-workspace', 'throttled']) {
    test(`New task handles a lost completion (${outcome}, ${width})`, async ({
      context,
      page,
      vite,
      origin,
    }) => {
      test.setTimeout(90_000);

      const errors = await openDrawer({ context, page, vite, origin }, width, '/?lost-completion&' + outcome);

      const newStep = page.getByRole('textbox', { name: 'New step', exact: true });
      await newStep.fill('Keep receipt');
      await newStep.press('Enter');
      const checkbox = page.getByRole('checkbox', { name: 'Complete step: Keep receipt' });
      await checkbox.check();
      await page.locator('.task-editor-save-action').click();
      if (outcome === 'change-workspace') {
        await page.waitForFunction(() => window.checklistSave.failures === 1);
        await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
        await expect(checkbox).toHaveCount(0);
        await expect(page.getByText('Lost completion response', { exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Retry unsaved steps' })).toHaveCount(0);
        expect(errors).toEqual([]);
        return;
      }
      await expect(page.getByText('Lost completion response', { exact: true })).toBeVisible();
      const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
      await retry.click();
      const reads = [[7, 3, 10]];
      if (outcome === 'throttled') {
        await expect(page.getByText('Read throttled', { exact: true })).toBeVisible();
        await expect(checkbox).toBeChecked();
        await expect(retry).toBeEnabled();
        await retry.click();
        reads.push([7, 3, 10]);
      }

      const result = await page.evaluate(() => window.checklistSave);
      expect(result.retryMutations).toEqual([]);
      expect(result.completionReads).toEqual(reads);
      expect(result.tasks).toEqual([0]);
      expect(result.appends).toEqual(['Keep receipt']);
      expect(result.updates).toHaveLength(1);
      await expect(checkbox).toBeChecked({ checked: outcome !== 'uncommitted' });
      await expect(page.getByRole('button', { name: 'Retry unsaved steps' })).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
}

for (const width of [390, 1280]) {
  for (const recovery of ['failed', 'denied', 'newer', 'existing&failed', 'existing&newer', 'existing&denied']) {
    test(`Late initial checklist page after a confirmed completion (${recovery}, ${width})`, async ({
      context, page, vite, origin,
    }) => {
      const query = '/?recovery=before-completion&' + recovery;
      const errors = await openDrawer({ context, page, vite, origin }, width, query);
      const add = page.getByRole('textbox', { name: 'New step', exact: true });
      for (const title of ['First saved', 'Second pending']) {
        await add.fill(title);
        await add.press('Enter');
      }
      const checkbox = page.getByRole('checkbox', { name: 'Complete step: First saved' });
      await checkbox.check();
      await page.locator('.task-editor-save-action').click();
      await page.waitForFunction(() => window.checklistSave.failures === 1);
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
      const result = await page.evaluate(() => window.checklistSave);
      expect(result.updates.map(step => step.isComplete)).toEqual([true]);
      expect(result.appends).toEqual(['First saved', 'Second pending']);
      expect(result.retryMutations).toEqual([]);
      await expect(page.locator('.task-editor-step-row').last().getByRole('textbox')).toHaveValue('Second pending');
      if (recovery.endsWith('denied')) {
        await expect(checkbox).toHaveCount(0);
      } else {
        const completed = !recovery.endsWith('newer');
        expect(result.saved.map(step => step.isComplete)).toEqual([completed]);
        await expect(checkbox).toBeChecked({ checked: completed });
        await expect(page.locator('.task-editor-steps').getByText(completed ? '1/2' : '0/2', { exact: true })).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  }
}

for (const committed of [true, false]) {
  test(`Checklist progress follows the verified completion after a failed refresh (committed=${committed})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?lost-completion&recovery=after-append' + (committed ? '' : '&uncommitted');
    const errors = await openDrawer({ context, page, vite, origin }, 390, query);
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['Verify receipt', 'Pending draft']) {
      await add.fill(title);
      await add.press('Enter');
    }
    const checkbox = page.getByRole('checkbox', { name: 'Complete step: Verify receipt' });
    await checkbox.check();
    await page.locator('.task-editor-save-action').click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);
    const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(checkbox).toBeChecked({ checked: committed });
    const steps = page.locator('.task-editor-steps');
    await expect(steps.getByText(committed ? '1/2' : '0/2', { exact: true })).toBeVisible();
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.completionReads).toEqual([[7, 3, 10]]);
    expect(result.appends).toEqual(['Verify receipt']);
    expect(result.updates).toHaveLength(1);
    expect(result.retryMutations).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const outcome of ['complete', 'more-saved', 'throttled']) {
  for (const completed of [true, false]) {
    test(`A fresh checklist row supersedes an older verification (${outcome}, completed=${completed})`, async ({
      context, page, vite, origin,
    }) => {
      const query = '/?existing&recovery=retry-read&sibling&lost-completion&hold-first&' + outcome + (completed ? '&uncommitted' : '');
      const errors = await openDrawer({ context, page, vite, origin }, completed ? 1280 : 390, query);
      await expect(page.getByText('1 of 1 saved steps loaded')).toBeVisible();
      const input = page.getByRole('textbox', { name: 'New step', exact: true });
      for (const title of ['Saved step', 'Keep draft']) {
        await input.fill(title);
        await input.press('Enter');
      }
      const checkbox = page.getByRole('checkbox', { name: 'Complete step: Saved step' });
      await checkbox.check();
      await page.locator('.task-editor-save-action').click();
      await page.waitForFunction(() => window.checklistSave.failures === 1);
      const verify = page.getByRole('button', { name: 'Retry unsaved steps' });
      await verify.click();
      await page.waitForFunction(() => window.checklistSave.completionReads.length === 1);
      const partial = outcome === 'more-saved';
      await page.evaluate(({ done, partial }) => {
        const fixture = window.checklistSave;
        fixture.saved = fixture.saved.map(step => step.title === 'Saved step' ? { ...step, isComplete: done } : step);
        if (partial) for (let i = 2; i < 51; ++i) {
          fixture.saved.push({ id: 100 + i, taskId: 7, title: 'Additional ' + i, position: 300 + i, isComplete: false });
        }
      }, { done: completed, partial });
      await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
      await expect(page.getByText(partial ? '50 of 51 saved steps loaded' : '2 of 2 saved steps loaded')).toBeVisible();
      await page.evaluate(() => { window.dispatchEvent(new Event('finish-step-read')); });
      if (outcome === 'throttled') {
        await expect(page.getByText('Read throttled', { exact: true })).toBeVisible();
        await expect(verify).toBeEnabled();
        await expect(checkbox).toBeDisabled();
      } else await expect(verify).toHaveCount(0);
      const progress = Number(completed) + '/' + (partial ? 52 : 3);
      await expect(page.locator('.task-editor-steps').getByText(progress, { exact: true })).toBeVisible();
      await expect(checkbox).toBeChecked({ checked: completed });
      await expect(page.locator('.task-editor-step-row').last().getByRole('textbox')).toHaveValue('Keep draft');
      if (outcome === 'throttled') {
        await verify.click();
        await expect(verify).toHaveCount(0);
        await expect(checkbox).toBeChecked({ checked: completed });
      }
      const result = await page.evaluate(() => window.checklistSave);
      expect(result.appends).toEqual(['Saved step']);
      expect(result.updates).toHaveLength(1);
      expect(result.retryMutations).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

for (const completed of [true, false]) {
  test(`A title draft follows a teammate's completion on refresh (completed=${completed})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?existing&recovery=retry-read&sibling&remote-toggle' + (completed ? '' : '&initially-done');
    const errors = await openDrawer({ context, page, vite, origin }, completed ? 390 : 1280, query);
    const steps = page.locator('.task-editor-steps');
    const row = steps.locator('[data-step-id="10"]');
    const title = row.getByRole('textbox');
    await expect(row.getByRole('checkbox')).toBeChecked({ checked: !completed });
    await title.fill('My unsaved title');
    await title.blur();
    await expect(steps.getByText('Rename rejected')).toBeVisible();
    await page.evaluate(done => {
      const fixture = window.checklistSave;
      fixture.saved = fixture.saved.map(step => step.id === 10 ? { ...step, title: 'Team title', isComplete: done } : step);
    }, completed);
    await page.getByRole('checkbox', { name: 'Complete step: Sibling step' }).check();
    await expect(steps.getByText(completed ? '2/2' : '1/2', { exact: true })).toBeVisible();
    await expect(row.getByRole('checkbox')).toBeChecked({ checked: completed });
    await expect(title).toHaveValue('My unsaved title');
    await page.locator('.task-editor-save-action').click();
    await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
    await expect(steps.getByText(/Current saved title:.*Team title/)).toBeVisible();
    await expect(title).toHaveValue('My unsaved title');
    await page.getByRole('button', { name: 'Use current title' }).click();
    await expect(title).toHaveValue('Team title');
    await expect(row.getByRole('checkbox')).toBeChecked({ checked: completed });
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.retryMutations).toEqual(['title', 'completion']);
    expect(result.saved.map(step => step.title)).toEqual(['Sibling step', 'Team title']);
    expect(errors).toEqual([]);
  });
}

for (const trigger of ['automatic', 'sibling']) {
test(`An existing task can save its remaining draft after the ${trigger} refresh confirms deletion`, async ({
  context, page, vite, origin,
}) => {
  const query = '/?existing&lost-completion&recovery=retry-read&deleted&' + trigger;
  const errors = await openDrawer({ context, page, vite, origin }, 390, query);
  const sibling = trigger === 'sibling';
  await expect(page.getByText(sibling ? '1 of 1 saved steps loaded' : '0 of 0 saved steps loaded')).toBeVisible();
  const add = page.getByRole('textbox', { name: 'New step', exact: true });
  for (const title of ['Removed step', 'Remaining draft']) {
    await add.fill(title);
    await add.press('Enter');
  }
  const rows = page.locator('.task-editor-step-row');
  await page.getByRole('checkbox', { name: 'Complete step: Removed step' }).check();
  const save = page.locator('.task-editor-save-action');
  await save.click();
  await page.waitForFunction(() => window.checklistSave.failures === 1);
  if (sibling) {
    await expect(page.getByRole('button', { name: 'Retry steps', exact: true })).toBeEnabled();
    await page.getByRole('checkbox', { name: 'Complete step: Sibling step' }).check();
  }
  await expect(rows).toHaveCount(sibling ? 2 : 1);
  await expect(rows.last().getByRole('textbox')).toHaveValue('Remaining draft');
  await expect(page.getByRole('button', { name: 'Retry steps', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry unsaved steps' })).toHaveCount(0);
  await save.click();
  await expect.poll(() => page.evaluate(() => window.checklistSave.saved.map(step => step.title)))
    .toEqual(sibling ? ['Sibling step', 'Remaining draft'] : ['Remaining draft']);
  const result = await page.evaluate(() => window.checklistSave);
  expect(result.tasks).toEqual([7, 7]);
  expect(result.appends).toEqual(['Removed step', 'Remaining draft']);
  expect(result.updates).toHaveLength(1);
  expect(result.completionReads).toEqual([]);
  expect(result.retryMutations).toEqual(sibling ? ['completion'] : []);
  expect(errors).toEqual([]);
});
}

for (const outcome of [
  'deleted', 'present', 'partial', 'failed', 'denied',
  'deleted&pinned', 'partial&pinned', 'title&pinned&deleted', 'title&deleted',
  'title&deleted&hold-first', 'title&deleted&hold-first&throttled', 'deleted&hold-first',
  'title&deleted&hold-first&hold-page',
]) {
  test(`Checklist retry after a failed recovery read (${outcome})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?lost-completion&recovery=retry-read&' + outcome;
    const errors = await openDrawer({ context, page, vite, origin }, 390, query);
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['Saved step', 'Keep draft']) {
      await add.fill(title);
      await add.press('Enter');
    }
    const rows = page.locator('.task-editor-step-row');
    await rows.first().getByRole('checkbox').check();
    const save = page.locator('.task-editor-save-action');
    await save.click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);
    const verify = page.getByRole('button', { name: 'Retry unsaved steps' });
    await expect(verify).toBeEnabled();
    const hasTitleDraft = outcome.startsWith('title');
    if (hasTitleDraft) await rows.first().getByRole('textbox').fill('New title draft');
    const overlapping = outcome.includes('hold-first');
    if (overlapping) {
      await verify.click();
      await page.waitForFunction(() => window.checklistSave.completionReads.length === 1);
    }
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    if (outcome.includes('hold-page')) {
      await page.waitForFunction(() => window.checklistSave.saved.length === 0);
      await page.evaluate(() => { window.dispatchEvent(new Event('finish-step-read')); });
      await expect(page.getByText('Current step loaded. Review your draft before saving again.')).toBeVisible();
      await page.evaluate(() => { window.dispatchEvent(new Event('finish-step-page')); });
    } else if (overlapping) {
      const discard = page.getByRole('button', { name: 'Discard local edit' });
      const removed = page.getByText('The step is no longer in the checklist. Your edited title is still here.', { exact: true });
      if (hasTitleDraft) {
        await expect(removed).toBeVisible();
        await expect(discard).toBeDisabled();
      } else await expect(page.getByText('0 of 0 saved steps loaded')).toBeVisible();
      await page.evaluate(() => { window.dispatchEvent(new Event('finish-step-read')); });
      if (hasTitleDraft) {
        await expect(discard).toBeEnabled();
        await expect(removed).toBeVisible();
      }
    }
    await expect(rows.last().getByRole('textbox')).toHaveValue('Keep draft');
    await expect(rows.last()).not.toHaveAttribute('data-step-id');
    const deleted = outcome.startsWith('deleted');
    if (deleted) {
      await expect(page.getByText('0 of 0 saved steps loaded')).toBeVisible();
      await expect(verify).toHaveCount(0);
      await save.click();
      await expect.poll(() => page.evaluate(() => window.checklistSave.appends)).toEqual(['Saved step', 'Keep draft']);
      expect(await page.evaluate(() => window.checklistSave.tasks)).toEqual([0, 7]);
    } else if (hasTitleDraft) {
      await expect(page.getByRole('button', { name: 'Discard local edit' })).toBeVisible();
      await expect(rows.first().getByRole('textbox')).toHaveValue('New title draft');
      const progress = page.locator('.task-editor-steps').getByText('0/1', { exact: true });
      await expect(progress).toBeVisible();
      await verify.click();
      await expect(page.getByText('Owned step not found', { exact: true })).toBeVisible();
      await expect(rows.first().getByRole('textbox')).toHaveValue('New title draft');
      await expect(progress).toBeVisible();
      await expect(verify).toBeEnabled();
      await page.getByRole('button', { name: 'Discard local edit' }).click();
      await expect(rows).toHaveCount(1);
      await expect(progress).toBeVisible();
      await expect(rows.first().getByRole('textbox')).toHaveValue('Keep draft');
      await expect(verify).toHaveCount(0);
      await save.click();
      await expect.poll(() => page.evaluate(() => window.checklistSave.appends)).toEqual(['Saved step', 'Keep draft']);
    } else {
      await expect(page.getByRole('button', { name: 'Discard local edit' })).toHaveCount(0);
      if (outcome === 'partial') await expect(page.getByText('1 of 2 saved steps loaded')).toBeVisible();
      if (outcome === 'partial&pinned') {
        await expect(page.getByText('1 of 1 saved steps loaded')).toBeVisible();
        await expect(rows.first().getByRole('textbox')).toHaveValue('Saved step');
      }
      if (outcome === 'denied') {
        await expect(rows).toHaveCount(1);
        await expect(verify).toBeDisabled();
      } else {
        await expect(verify).toBeEnabled();
        await verify.click();
        await expect(verify).toHaveCount(0);
      }
    }
    const result = await page.evaluate(() => window.checklistSave);
    const expectedReads = deleted || outcome === 'denied' ? [] : [[7, 3, 10]];
    if (overlapping) expectedReads.unshift([7, 3, 10]);
    expect(result.completionReads).toEqual(expectedReads);
    expect(result.retryMutations).toEqual([]);
    expect(result.updates).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

for (const deleted of [true, false]) {
  test(`Checklist same-version continuation reconciles a lost completion (deleted=${deleted})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?existing&lost-completion&recovery=continuation' + (deleted ? '&deleted' : '');
    const errors = await openDrawer({ context, page, vite, origin }, 390, query);
    await expect(page.getByText('50 of 51 saved steps loaded')).toBeVisible();
    const input = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['Appended step', 'Keep draft']) {
      await input.fill(title);
      await input.press('Enter');
    }
    await page.getByRole('checkbox', { name: 'Complete step: Appended step' }).check();
    const save = page.locator('.task-editor-save-action');
    await save.click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);
    const verify = page.getByRole('button', { name: 'Retry unsaved steps' });
    const total = deleted ? 51 : 52;
    await expect(page.getByText(`50 of ${total} saved steps loaded`)).toBeVisible();
    await expect(verify).toBeEnabled();
    await page.getByRole('button', { name: 'More steps', exact: true }).click();
    await expect(page.getByText(`${total} of ${total} saved steps loaded`)).toBeVisible();
    await expect(page.locator('.task-editor-step-row').last().getByRole('textbox')).toHaveValue('Keep draft');
    if (!deleted) {
      await expect(page.getByRole('checkbox', { name: 'Complete step: Appended step' })).toBeChecked();
      await verify.click();
    }
    await expect(verify).toHaveCount(0);
    await save.click();
    await expect.poll(() => page.evaluate(() => window.checklistSave.appends)).toEqual(['Appended step', 'Keep draft']);
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.updates).toHaveLength(1);
    expect(result.retryMutations).toEqual([]);
    expect(result.completionReads).toEqual(deleted ? [] : [[7, 3, 61]]);
    expect(errors).toEqual([]);
  });
}

test('A failed lookup alone keeps a checked append in the progress count', async ({ context, page, vite, origin }) => {
  const errors = await openDrawer({ context, page, vite, origin }, 390,
    '/?existing&recovery=retry-read&sibling&lost-completion&missing-once');
  await expect(page.getByText('1 of 1 saved steps loaded')).toBeVisible();
  const add = page.getByRole('textbox', { name: 'New step', exact: true });
  for (const title of ['Saved step', 'Keep draft']) {
    await add.fill(title);
    await add.press('Enter');
  }
  await page.getByRole('checkbox', { name: 'Complete step: Saved step' }).check();
  await page.locator('.task-editor-save-action').click();
  const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
  await expect(retry).toBeEnabled();
  const title = page.locator('[data-step-id="11"]').getByRole('textbox');
  await title.fill('New title draft');
  await retry.click();
  const discard = page.getByRole('button', { name: 'Discard local edit' });
  await expect(discard).toBeEnabled();
  const progress = page.locator('.task-editor-steps').getByText('1/3', { exact: true });
  await expect(progress).toBeVisible();
  await retry.click();
  await expect(discard).toHaveCount(0);
  await expect(progress).toBeVisible();
  await expect(title).toHaveValue('New title draft');
  expect(await page.evaluate(() => window.checklistSave.appends)).toEqual(['Saved step']);
  expect(errors).toEqual([]);
});

for (const discard of [false, true]) {
  test(`A failed owned-step read after a partial page never implies deletion (discard=${discard})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?lost-completion&recovery=retry-read&partial&missing-once&hold-retry';
    const errors = await openDrawer({ context, page, vite, origin }, 390, query);
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['Saved step', 'Keep draft']) {
      await add.fill(title);
      await add.press('Enter');
    }
    await page.getByRole('checkbox', { name: 'Complete step: Saved step' }).check();
    const save = page.locator('.task-editor-save-action');
    await save.click();
    const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
    await expect(retry).toBeEnabled();
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await expect(page.getByText('1 of 2 saved steps loaded')).toBeVisible();
    const discardEdit = page.getByRole('button', { name: 'Discard local edit' });
    await expect(discardEdit).toHaveCount(0);
    await retry.click();
    await expect(discardEdit).toBeEnabled();
    await save.click();
    expect(await page.evaluate(() => window.checklistSave.appends)).toEqual(['Saved step']);
    await (discard ? discardEdit : retry).click();
    if (!discard) {
      await page.waitForFunction(() => window.checklistSave.completionReads.length === 2);
      await expect(save).toBeDisabled();
      await expect(retry).toBeDisabled();
      await expect(discardEdit).toBeDisabled();
      await page.evaluate(() => window.dispatchEvent(new Event('finish-step-read')));
    }
    await expect(discardEdit).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    await save.click();
    await expect.poll(() => page.evaluate(() => window.checklistSave.appends)).toEqual(['Saved step', 'Keep draft']);
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.saved.map(step => step.title)).toEqual(['Saved step', 'Keep draft']);
    expect(result.updates).toHaveLength(1);
    expect(result.completionReads).toHaveLength(discard ? 1 : 2);
    expect(result.retryMutations).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('Retry does not submit a title typed while another rename is pending', async ({
  context, page, vite, origin,
}) => {
  const query = '/?existing&recovery=retry-read&page-turn&two-renames';
  const errors = await openDrawer({ context, page, vite, origin }, 390, query);
  await expect(page.getByText('50 of 50 saved steps loaded')).toBeVisible();
  const rows = page.locator('.task-editor-step-row');
  const second = rows.nth(1).getByRole('textbox');
  for (const index of [0, 1]) {
    const title = rows.nth(index).getByRole('textbox');
    await title.fill('Changed ' + index);
    await title.blur();
    await expect(page.getByText('Rename rejected', { exact: true })).toBeVisible();
  }
  const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
  await retry.click();
  await page.waitForFunction(() => window.checklistSave.retryMutations.length === 3);
  await second.fill('New draft still being typed');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-rename')));
  await expect(page.locator('.task-editor-save-action')).toBeEnabled();
  await expect(second).toHaveValue('New draft still being typed');
  expect(await page.evaluate(() => window.checklistSave.retryMutations)).toHaveLength(3);
  await expect(retry).toBeEnabled();
  expect(errors).toEqual([]);
});

for (const rename of [false, true, 'verified'] as const) {
  test(`Checklist cursor recovery confirms deletion without losing drafts (rename=${rename})`, async ({
    context, page, vite, origin,
  }) => {
    const query = '/?existing&lost-completion&recovery=retry-read&page-turn';
    const errors = await openDrawer({ context, page, vite, origin }, 390, query);
    await expect(page.getByText('50 of 50 saved steps loaded')).toBeVisible();
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['Appended step', 'Keep draft']) {
      await add.fill(title);
      await add.press('Enter');
    }
    await page.getByRole('checkbox', { name: 'Complete step: Appended step' }).check();
    const save = page.locator('.task-editor-save-action');
    await save.click();
    const row = page.locator('[data-step-id="60"]');
    const verify = page.getByRole('button', { name: 'Retry unsaved steps' });
    await expect(verify).toBeEnabled();
    if (rename) await row.getByRole('textbox').fill('New title draft');
    if (rename === 'verified') {
      await verify.click();
      await expect(page.getByText('Current step loaded. Review your draft before saving again.')).toBeVisible();
    }
    await page.getByRole('button', { name: 'Retry steps', exact: true }).click();
    await expect(page.getByText('50 of 51 saved steps loaded')).toBeVisible();
    await expect(verify).toBeEnabled();
    await page.getByRole('button', { name: 'More steps', exact: true }).click();
    await expect(page.getByRole('button', { name: 'More steps', exact: true })).toHaveCount(0);
    await expect(page.locator('.task-editor-step-row').last().getByRole('textbox')).toHaveValue('Keep draft');
    if (rename) {
      if (rename === 'verified') {
        await verify.click();
        await expect(page.getByText('Step removed', { exact: true })).toBeVisible();
        await expect(page.getByText(/Could not verify .*New title draft/)).toBeVisible();
      } else {
        await expect(row.getByRole('textbox')).toHaveValue('New title draft');
        await expect(verify).toBeEnabled();
      }
      await page.getByRole('button', { name: 'Discard local edit' }).click();
      await expect(row).toHaveCount(0);
      await expect(verify).toHaveCount(0);
    }
    await expect(verify).toHaveCount(0);
    await save.click();
    await expect.poll(() => page.evaluate(() => window.checklistSave.appends)).toEqual(['Appended step', 'Keep draft']);
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.updates).toHaveLength(1);
    expect(result.retryMutations).toEqual(rename === 'verified' ? ['title'] : []);
    expect(result.completionReads).toHaveLength(rename === 'verified' ? 1 : 0);
    expect(errors).toEqual([]);
  });
}

for (const recovery of ['conflict', 'missing', 'no-page', 'failed', 'throttled', 'cooldown']) {
  test(`Post-failure checklist refresh reconciles a deleted append (${recovery})`, async ({
    context, page, vite, origin,
  }) => {
    const errors = await openDrawer({ context, page, vite, origin }, 390, '/?recovery=' + recovery);
    const add = page.getByRole('textbox', { name: 'New step', exact: true });
    for (const title of ['First saved', 'Second pending']) {
      await add.fill(title);
      await add.press('Enter');
    }

    const rows = page.locator('.task-editor-step-row');
    const missing = recovery === 'missing';
    if (missing) await rows.first().getByRole('checkbox').check();
    await page.locator('.task-editor-save-action').click();
    await page.waitForFunction(() => window.checklistSave.failures === 1);
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    await expect(page.getByText(missing ? 'Step removed' : 'Checklist changed', { exact: true }).first()).toBeVisible();

    const refreshed = ['conflict', 'missing', 'no-page'].includes(recovery);
    await expect(rows).toHaveCount(refreshed ? 1 : 2);
    if (!refreshed) {
      await expect(rows.first()).toHaveAttribute('data-step-id', '10');
      await expect(rows.first().getByRole('textbox')).toHaveValue('First saved');
    }
    await expect(rows.last()).not.toHaveAttribute('data-step-id');
    await expect(rows.last().getByRole('textbox')).toHaveValue('Second pending');
    await expect(page.getByRole('button', { name: 'Retry unsaved steps' })).toHaveCount(0);
    const result = await page.evaluate(() => window.checklistSave);
    expect(result.appends).toEqual(missing ? ['First saved'] : ['First saved', 'Second pending']);
    expect(result.retryMutations).toEqual([]);
    expect(result.saved).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('An interrupted retry keeps the last accepted checkbox when another step saves', async ({
  context, page, vite, origin,
}) => {
  const query = '/?existing&recovery=retry-read&sibling&lost-completion&automatic&uncommitted&throttled&fail-sibling-refresh';
  const errors = await openDrawer({ context, page, vite, origin }, 390, query);
  await expect(page.getByText('1 of 1 saved steps loaded')).toBeVisible();
  const input = page.getByRole('textbox', { name: 'New step', exact: true });
  for (const title of ['Verify me', 'Keep draft']) {
    await input.fill(title);
    await input.press('Enter');
  }
  const checkbox = page.getByRole('checkbox', { name: 'Complete step: Verify me' });
  await checkbox.check();
  await page.locator('.task-editor-save-action').click();
  await expect(page.getByText('2 of 2 saved steps loaded')).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
  await expect(page.getByText('Read throttled', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Complete step: Sibling step' }).check();
  await expect(page.getByRole('button', { name: 'Retry steps', exact: true })).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(page.locator('.task-editor-steps').getByText('1/3', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const fixture = window.checklistSave;
    fixture.saved = fixture.saved.map(step => step.id === 11 ? { ...step, isComplete: true } : step);
  });
  await page.locator('.task-editor-save-action').click();
  await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
  await expect(checkbox).toBeChecked();
  await expect(page.locator('.task-editor-steps').getByText('2/3', { exact: true })).toBeVisible();
  const result = await page.evaluate(() => window.checklistSave);
  expect(result.retryMutations).toEqual(['completion']);
  expect(result.completionReads).toEqual([[7, 3, 11], [7, 3, 11]]);
  expect(result.appends).toEqual(['Verify me']);
  expect(errors).toEqual([]);
});

test('An owned read survives a sibling receipt when the following refresh fails', async ({
  context, page, vite, origin,
}) => {
  const query = '/?existing&recovery=retry-read&sibling&remote-toggle&fail-sibling-refresh';
  const errors = await openDrawer({ context, page, vite, origin }, 390, query);
  const steps = page.locator('.task-editor-steps');
  const row = steps.locator('[data-step-id="10"]');
  const title = row.getByRole('textbox');
  await title.fill('Local edit');
  await title.blur();
  await expect(steps.getByText('Rename rejected')).toBeVisible();
  await page.evaluate(() => {
    const fixture = window.checklistSave;
    fixture.saved = fixture.saved.map(step => step.id === 10 ? { ...step, title: 'Team title', isComplete: true } : step);
  });
  await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
  await expect(steps.getByText(/Current saved title:.*Team title/)).toBeVisible();
  await expect(row.getByRole('checkbox')).toBeChecked();
  await page.getByRole('checkbox', { name: 'Complete step: Sibling step' }).check();
  await expect(page.getByRole('button', { name: 'Retry steps', exact: true })).toBeVisible();
  await expect(row.getByRole('checkbox')).toBeChecked();
  await expect(steps.getByText('2/2', { exact: true })).toBeVisible();
  await expect(title).toHaveValue('Local edit');
  await page.getByRole('button', { name: 'Use current title' }).click();
  await expect(title).toHaveValue('Team title');
  await expect(row.getByRole('checkbox')).toBeChecked();
  expect(await page.evaluate(() => window.checklistSave.retryMutations)).toEqual(['title', 'completion']);
  expect(errors).toEqual([]);
});

test('A missing checklist client keeps the retry instructions and never repeats a write', async ({
  context, page, vite, origin,
}) => {
  const errors = await openDrawer({ context, page, vite, origin }, 390, '/?lost-completion&detached');
  const input = page.getByRole('textbox', { name: 'New step', exact: true });
  await input.fill('Keep receipt');
  await input.press('Enter');
  await page.getByRole('checkbox', { name: 'Complete step: Keep receipt' }).check();
  await page.locator('.task-editor-save-action').click();
  const retry = page.getByRole('button', { name: 'Retry unsaved steps' });
  await retry.click();
  await expect(page.getByText('Reopen the task to reconcile this step.', { exact: true })).toBeVisible();
  await expect(retry).toBeEnabled();
  const result = await page.evaluate(() => window.checklistSave);
  expect(result.appends).toEqual(['Keep receipt']);
  expect(result.updates).toHaveLength(1);
  expect(result.completionReads).toEqual([]);
  expect(result.retryMutations).toEqual([]);
  expect(errors).toEqual([]);
});

test('An older sibling refresh cannot replace a later verified completion', async ({ context, page, vite, origin }) => {
  const errors = await openDrawer({ context, page, vite, origin }, 390,
    '/?existing&recovery=retry-read&sibling&remote-toggle&hold-sibling');
  const steps = page.locator('.task-editor-steps');
  const row = steps.locator('[data-step-id="10"]');
  const title = row.getByRole('textbox');
  await title.fill('My title');
  await title.blur();
  await expect(steps.getByText('Rename rejected')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Complete step: Sibling step' }).check();
  await expect(steps.getByRole('progressbar')).toBeVisible();
  await page.evaluate(() => {
    const fixture = window.checklistSave;
    fixture.saved = fixture.saved.map(step => step.id === 10 ? { ...step, title: 'Team title', isComplete: true } : step);
  });
  await page.locator('.task-editor-save-action').click();
  await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
  await expect(steps.getByText(/Current saved title:.*Team title/)).toBeVisible();
  await expect(row.getByRole('checkbox')).toBeChecked();
  await page.evaluate(() => { window.dispatchEvent(new Event('finish-sibling-page')); });
  await expect(steps.getByRole('progressbar')).toHaveCount(0);
  await expect(row.getByRole('checkbox')).toBeChecked();
  await expect(steps.getByText('2/2', { exact: true })).toBeVisible();
  await expect(title).toHaveValue('My title');
  expect(await page.evaluate(() => window.checklistSave.retryMutations)).toEqual(['title', 'completion']);
  expect(errors).toEqual([]);
});

test('Verifying a title conflict keeps an append missing from the cached page', async ({ context, page, vite, origin }) => {
  const errors = await openDrawer({ context, page, vite, origin }, 390,
    '/?existing&recovery=retry-read&sibling&remote-toggle&lost-completion');
  await expect(page.getByText('2 of 2 saved steps loaded')).toBeVisible();
  const input = page.getByRole('textbox', { name: 'New step', exact: true });
  for (const title of ['Saved step', 'Keep draft']) {
    await input.fill(title);
    await input.press('Enter');
  }
  await page.getByRole('checkbox', { name: 'Complete step: Saved step' }).check();
  await page.locator('.task-editor-save-action').click();
  await page.waitForFunction(() => window.checklistSave.failures === 1);
  const rows = page.locator('.task-editor-step-row');
  await rows.nth(2).getByRole('textbox').fill('Unsent appended title');
  const rename = rows.nth(1).getByRole('textbox');
  await rename.fill('Local rename');
  await rename.blur();
  await expect(page.getByText('Rename rejected')).toBeVisible();
  await page.getByRole('button', { name: 'Retry unsaved steps' }).click();
  await expect(page.getByText(/Current saved title:.*Shared step/)).toBeVisible();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2).getByRole('textbox')).toHaveValue('Unsent appended title');
  await expect(rows.nth(2).getByRole('checkbox')).toBeChecked();
  await expect(rows.last().getByRole('textbox')).toHaveValue('Keep draft');
  const result = await page.evaluate(() => window.checklistSave);
  expect(result.completionReads).toEqual([[7, 3, 12], [7, 3, 10]]);
  expect(result.retryMutations).toEqual(['title']);
  expect(result.appends).toEqual(['Saved step']);
  expect(errors).toEqual([]);
});
