import { test, expect } from '../../support/playwright';

for (const theme of ['dark', 'light']) for (const width of [1280, 768, 390, 320]) {
  test(`Agenda display, input routing and isolated checklist receipts (${theme}, ${width})`, async ({ context, page, vite, origin }) => {
    const html = await vite.transformIndexHtml('/', '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/agendaDisplay.tsx"></script></body></html>');
    await page.setViewportSize({ width, height: 1000 });
    await context.addInitScript(value => { window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value }; }, origin);
    let agendaReads = 0;
    let stepReads = 0;
    let writes = 0;
    let completed = false;
    let failRefresh = false;
    let plainCard = false;
    let editorSaved = false;
    const unexpected: string[] = [];
    const errors: string[] = [];
    const steps = Array.from({ length: 1000 }, (_, index) => ({ id: index + 1, taskId: 1, position: index, title: `Checklist step ${index + 1}`, isComplete: false }));
    const tags = Array.from({ length: 40 }, (_, index) => `Important tag ${index + 1}`);
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname.endsWith('/paging/capabilities')) return route.fulfill({ json: { version: 1, defaultPageSize: 50, maxPageSize: 100,
        collections: ['agenda-tasks', 'agenda-task-anchors', 'agenda-task-before-anchors', 'agenda-boards', 'agenda-standard-windows', 'task-steps', 'task-step-counts', 'task-step-anchors', 'task-step-before-anchors', 'task-step-field-mutations-v1'] } });
      if (url.pathname === '/api/v1/agenda/my-plate/tasks') {
        agendaReads++;
        return route.fulfill({ json: { items: [{ id: 1, workspaceId: 1, boardId: 7, title: 'Agenda title 日本語 with useful details',
          dueAt: '2020-01-01T17:00:00Z', category: 'Open', colorKey: plainCard ? 'None' : 'High', tags: plainCard ? '' : tags.join(','), description: 'A longer description that wraps across several lines and stays readable while a checklist save is in progress.',
          workspaceName: 'Fixture workspace', boardName: 'Fixture board', columnName: 'Open', checklistCount: editorSaved ? 1001 : 1000, completedChecklistCount: editorSaved ? 2 : 0,
          tagDisplay: plainCard ? [] : tags.map((name, i) => ({ rawName: name, name: `${name} resolved canonical label`, workspaceId: 1, id: i + 1, colorHex: ['#ffd43b', '#ff5630', '#5075bd'][i % 3] })) }], nextCursor: null, collectionVersion: 'agenda-v1', totalCount: 1 } });
      }
      if (url.pathname === '/api/v1/workspaces/1/tasks/1/steps/1') return route.fulfill({ json: { ...steps[0], isComplete: completed } });
      if (url.pathname === '/api/v1/workspaces/1/tasks/1/steps/1/completion') {
        expect(route.request().method()).toBe('PATCH');
        writes++;
        const body = route.request().postDataJSON();
        expect(Object.keys(body)).toEqual(['isComplete']);
        completed = body.isComplete;
        return route.fulfill({ json: { ...steps[0], isComplete: completed } });
      }
      if (url.pathname === '/api/v1/workspaces/1/tasks/1/steps') {
        stepReads++;
        if (failRefresh) return route.fulfill({ status: 503, json: { message: 'Read temporarily unavailable' } });
        const size = Number(url.searchParams.get('pageSize'));
        expect([3, 50]).toContain(size);
        const before = Number(url.searchParams.get('beforeStepId'));
        const start = before ? Math.max(0, before - 51) : Number(url.searchParams.get('cursor') || 0) || Math.max(0, Number(url.searchParams.get('anchorStepId')) - 1);
        const end = before ? before - 1 : Math.min(1000, start + size);
        return route.fulfill({ json: { items: steps.slice(start, end).map(step => ({ ...step, title: editorSaved && step.id === 1 ? 'Edited through task pane' : step.title, isComplete: step.id === 1 && completed })),
          nextCursor: end < 1000 ? String(end) : null, collectionVersion: `steps-${writes}-${editorSaved}`, totalCount: editorSaved ? 1001 : 1000,
          isAnchoredWindow: Boolean(before || url.searchParams.get('anchorStepId')), stepCounts: { completedCount: editorSaved ? 2 : Number(completed) } } });
      }
      unexpected.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 500, json: { message: 'Unexpected API request' } });
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/?theme=${theme}`);
    const row = page.locator('.agenda-task-row');
    await expect(row).toHaveAttribute('data-agenda-mode', 'compact');
    await expect(row.getByLabel('0/1000 steps completed', { exact: true })).toBeVisible();
    await expect(row.locator('.agenda-task-description')).toHaveCount(0);
    await expect.poll(() => row.locator('.agenda-tag-visible .MuiChip-root').evaluateAll(chips =>
      new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size)).toBe(1);
    await expect(row.locator('.agenda-tag-visible .MuiChip-root').first()).toContainText('resolved canonical label');
    await expect(row.locator('.agenda-task-metadata')).toContainText('0/1000 steps complete');
    expect(stepReads).toBe(0);
    const due = row.locator('.task-row-due');
    const compactProgress = await row.getByLabel('0/1000 steps completed', { exact: true }).boundingBox();
    const compactTags = await row.locator('.agenda-tag-section').boundingBox();
    expect(compactProgress!.y + compactProgress!.height).toBeLessThanOrEqual(compactTags!.y);
    const compactContext = await row.locator('.agenda-task-metadata').boundingBox();
    const compactDue = await due.boundingBox();
    const contentWidth = await row.evaluate(element => element.clientWidth - parseFloat(getComputedStyle(element).paddingLeft) - parseFloat(getComputedStyle(element).paddingRight));
    if (contentWidth >= 600) {
      expect(compactDue!.x).toBeGreaterThanOrEqual(compactContext!.x + compactContext!.width);
      expect(compactDue!.y).toBeLessThan(compactTags!.y + compactTags!.height);
      const contentBox = await row.locator('.task-row-main').boundingBox();
      expect(Math.abs(compactDue!.y + compactDue!.height / 2 - contentBox!.y - contentBox!.height / 2)).toBeLessThan(1);
    } else {
      expect(compactDue!.y).toBeGreaterThanOrEqual(compactTags!.y + compactTags!.height);
    }
    const titleBox = await row.locator('.agenda-task-title').boundingBox();
    const priorityBox = await row.locator('.agenda-task-priority').boundingBox();
    expect(priorityBox!.x).toBeGreaterThanOrEqual(titleBox!.x + titleBox!.width);
    const contentRight = await row.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return bounds.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    });
    expect(Math.abs(priorityBox!.x + priorityBox!.width - contentRight)).toBeLessThan(1);
    if (contentWidth >= 600) expect(priorityBox!.y + priorityBox!.height).toBeLessThanOrEqual(compactDue!.y);
    await expect(due).toHaveClass(/is-overdue/);
    const dueLayout = await due.evaluate(element => {
      const group = element.firstElementChild!;
      const icon = group.querySelector('svg')!.getBoundingClientRect();
      const text = group.getBoundingClientRect();
      return {
        colour: getComputedStyle(element).color,
        childColour: getComputedStyle(group).color,
        expected: getComputedStyle(document.documentElement).getPropertyValue('--kt-overdue').trim(),
        inline: icon.top >= text.top - 1 && icon.bottom <= text.bottom + 1,
      };
    });
    expect(dueLayout.inline).toBe(true);
    expect(dueLayout.childColour).toBe(dueLayout.colour);
    const dateLine = await due.locator('span').boundingBox();
    const statusLine = await due.locator('small').boundingBox();
    expect(statusLine!.y).toBeGreaterThanOrEqual(dateLine!.y + dateLine!.height);
    await expect(due.locator('small')).toContainText('Overdue by');
    const overdueHex = dueLayout.expected.replace('#', '');
    const overdueRgb = [0, 2, 4].map(offset => Number.parseInt(overdueHex.slice(offset, offset + 2), 16));
    await expect(due).toHaveCSS('color', `rgb(${overdueRgb.join(', ')})`);
    const contrast = await row.locator('.agenda-tag-visible .MuiChip-root').evaluateAll(chips => {
      const luminance = (colour: string) => {
        const channels = colour.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(channel => {
          const value = channel / 255;
          return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
        });
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
      };
      return chips.map(chip => {
        const background = luminance(getComputedStyle(chip).backgroundColor);
        const text = luminance(getComputedStyle(chip.querySelector('.MuiChip-label')!).color);
        return (Math.max(background, text) + .05) / (Math.min(background, text) + .05);
      });
    });
    expect(contrast.length).toBeGreaterThan(0);
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    // Calendar's narrow list must stack even on a wide desktop viewport.
    if (width === 1280) {
      await row.evaluate(element => { element.style.maxWidth = '300px'; });
      const narrowTags = await row.locator('.agenda-tag-section').boundingBox();
      const narrowDue = await due.boundingBox();
      expect(narrowDue!.y).toBeGreaterThanOrEqual(narrowTags!.y + narrowTags!.height);
      expect(await row.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await row.evaluate(element => { element.style.removeProperty('max-width'); });
    }
    await page.screenshot({ path: test.info().outputPath('compact-layout.png'), fullPage: true });
    await page.getByRole('combobox', { name: 'Overview preference', exact: true }).click();
    await page.getByRole('option', { name: 'Detailed', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'View', exact: true })).toHaveText('Detailed');
    // The settings card can push this row below the viewport on a narrow screen.
    // Checklist previews intentionally load only after the task becomes visible.
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByRole('checkbox')).toHaveCount(3);
    await expect(row.locator('.agenda-task-description')).toBeVisible();
    const preview = row.locator('.agenda-task-description');
    await expect(preview).toHaveCSS('-webkit-line-clamp', '4');
    await page.getByRole('spinbutton', { name: 'Detailed agenda lines' }).fill('10');
    await expect(preview).toHaveCSS('-webkit-line-clamp', '10');
    await page.getByRole('spinbutton', { name: 'Board card lines' }).fill('8');
    const settingsBox = (await page.getByTestId('description-settings').boundingBox())!;
    for (const name of ['Board card lines', 'Detailed agenda lines']) {
      const inputBox = (await page.getByRole('spinbutton', { name }).boundingBox())!;
      expect(inputBox.x).toBeGreaterThanOrEqual(settingsBox.x);
      expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(settingsBox.x + settingsBox.width);
      const increase = page.getByRole('button', { name: `Increase ${name.toLowerCase()}` });
      const buttonBox = (await increase.boundingBox())!;
      expect(buttonBox.width).toBeGreaterThanOrEqual(44);
      expect(buttonBox.height).toBeGreaterThanOrEqual(44);
      expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(settingsBox.x + settingsBox.width);
    }
    await page.getByRole('button', { name: 'Increase board card lines' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Board card lines' })).toHaveValue('9');
    await page.getByRole('button', { name: 'Decrease board card lines' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Board card lines' })).toHaveValue('8');
    await expect(preview).toHaveCSS('-webkit-line-clamp', '10');
    expect(agendaReads).toBe(1);
    expect(stepReads).toBe(1);
    await expect(row.locator('.agenda-checklist').getByLabel('0/1000 steps completed', { exact: true })).toBeVisible();
    const detailedProgress = await row.getByLabel('0/1000 steps completed', { exact: true }).boundingBox();
    const firstStep = await row.getByRole('checkbox').first().boundingBox();
    expect(firstStep!.y).toBeGreaterThanOrEqual(detailedProgress!.y + detailedProgress!.height);
    const checklistBox = await row.locator('.agenda-checklist').boundingBox();
    const tagsBox = await row.locator('.agenda-tag-section').boundingBox();
    expect(tagsBox!.y).toBeGreaterThanOrEqual(checklistBox!.y + checklistBox!.height);
    expect(stepReads).toBe(1);
    expect(agendaReads).toBe(1);
    await expect(row.locator('button button, button input')).toHaveCount(0);
    await row.getByText('Checklist step 1', { exact: true }).click();
    const draft = page.getByLabel('Independent task draft');
    await expect(draft).toHaveValue(/^Agenda title/);
    await draft.fill('Open again from the keyboard');
    await row.getByRole('button', { name: /^Agenda title/ }).press('Enter');
    await expect(draft).toHaveValue(/^Agenda title/);
    await draft.fill('Unsent draft survives checkbox and display changes');
    failRefresh = true;
    await row.getByRole('checkbox', { name: 'Complete: Checklist step 1', exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(row.getByRole('checkbox').first()).toBeChecked();
    await expect(row.getByRole('button', { name: 'Retry steps' })).toBeVisible();
    await expect(row.getByRole('checkbox').first()).toBeFocused();
    expect(writes).toBe(1);
    expect(agendaReads).toBe(1);
    await expect(draft).toHaveValue('Unsent draft survives checkbox and display changes');
    await expect(row.getByLabel('1/1000 steps completed', { exact: true })).toBeVisible();
    failRefresh = false;
    await row.getByRole('button', { name: 'Retry steps' }).click();
    await expect(row.getByRole('button', { name: 'Retry steps' })).toHaveCount(0);
    await row.getByRole('button', { name: 'Show 997 more checklist steps' }).click();
    await expect(row.getByRole('checkbox')).toHaveCount(50);
    await row.getByRole('button', { name: 'Show fewer checklist steps', exact: true }).click();
    await expect(row.getByRole('checkbox')).toHaveCount(3);
    await row.getByRole('button', { name: 'Show tags', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Show fewer tags' })).toBeVisible();
    await expect(draft).toHaveValue('Unsent draft survives checkbox and display changes');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: 'Compact', exact: true }).click();
    await expect(row.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Overview preference', exact: true })).toHaveText('Compact');
    await expect(page.getByRole('combobox', { name: 'Today preference', exact: true })).toHaveText('Compact');
    await expect(page.getByRole('combobox', { name: 'Calendar preference', exact: true })).toHaveText('Compact');
    expect(agendaReads).toBe(1);
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
    if (contentWidth >= 600) {
      const restoredContent = await row.locator('.task-row-main').boundingBox();
      const restoredDue = await due.boundingBox();
      expect(Math.abs(restoredDue!.y + restoredDue!.height / 2 - restoredContent!.y - restoredContent!.height / 2)).toBeLessThan(1);
    }
    // Plain cards must center too, without reserving space for absent tags or priority.
    plainCard = true;
    await page.reload();
    await expect(row.locator('.agenda-task-title')).toBeVisible();
    await expect(row.locator('.agenda-task-priority')).toHaveCount(0);
    await expect(row.locator('.agenda-tag-section')).toHaveCount(0);
    const plainContent = await row.locator('.task-row-main').boundingBox();
    const plainDue = await due.boundingBox();
    if (contentWidth >= 600) {
      expect(Math.abs(plainDue!.y + plainDue!.height / 2 - plainContent!.y - plainContent!.height / 2)).toBeLessThan(1);
    } else {
      const metadata = await row.locator('.agenda-task-metadata').boundingBox();
      expect(plainDue!.y).toBeGreaterThanOrEqual(metadata!.y + metadata!.height);
    }
    await page.screenshot({ path: test.info().outputPath('compact-centered-plain.png'), fullPage: true });
    // A normal task-pane save refreshes the agenda while its checklist cache stays alive.
    await page.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: 'Detailed', exact: true }).click();
    await expect(row.getByRole('checkbox')).toHaveCount(3);
    await page.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: 'Compact', exact: true }).click();
    const readsBeforeEditorRefresh = stepReads;
    editorSaved = true;
    await page.getByRole('button', { name: 'Refresh agenda after editor save' }).click();
    await expect(row.getByLabel('2/1001 steps completed', { exact: true })).toBeVisible();
    expect(stepReads).toBe(readsBeforeEditorRefresh);
    await page.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: 'Detailed', exact: true }).click();
    await expect(row.getByText('Edited through task pane', { exact: true })).toBeVisible();
    await expect(row.getByLabel('2/1001 steps completed', { exact: true })).toBeVisible();
    expect(stepReads).toBe(readsBeforeEditorRefresh + 1);
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
    // A short viewport (including browser zoom) must not squeeze results into a
    // one-line strip below the wrapped filters. Keep the paging scroll owner.
    await page.setViewportSize({ width: 465, height: 414 });
    const results = page.locator('.overview-results');
    await expect.poll(async () => (await results.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(239);
    await row.getByRole('checkbox').first().scrollIntoViewIfNeeded();
    await expect(row.getByRole('checkbox').first()).toBeInViewport();
    await expect(page.getByRole('combobox', { name: 'View', exact: true })).toHaveText('Detailed');
  });
}
