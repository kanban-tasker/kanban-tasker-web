import type { TaskDto, TaskStepDto } from '../../../src/models/kanban';

import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test.use({ reducedMotion: 'reduce' });

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 900, 390]) {
    test(`editor, board, scheduler and list workflows retain state and responsive layouts (${theme} / ${width})`, async ({
      context,
      page,
      vite,
      origin,
    }) => {
      test.setTimeout(240_000);
      // Production components with isolated callbacks. No real session, files or payments.

      const html = await vite.transformIndexHtml(
        '/workflow',
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/workflowPolish.tsx"></script></body></html>',
      );

      const listHtml = await vite.transformIndexHtml(
        '/lists',
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/listMutations.tsx"></script></body></html>',
      );

      await page.setViewportSize({ width, height: 900 });

      const external: string[] = [];
      const errors: string[] = [];

      await context.route('**/*', (route: Route) => {
        if (new URL(route.request().url()).origin !== origin) {
          external.push(route.request().url());

          return route.abort();
        }

        return route.request().resourceType() === 'document'
          ? route.fulfill({
              body: new URL(route.request().url()).pathname === '/lists' ? listHtml : html,
              contentType: 'text/html',
            })
          : route.continue();
      });

      page.setDefaultTimeout(10000);
      page.on('pageerror', (error) => errors.push(error.message));

      const open = async (view: string) => {
        await page.goto(`${origin}/workflow?view=${view}&theme=${theme}&workspaceId=6&taskId=61`, {
          waitUntil: 'domcontentloaded',
          timeout: 30_000,
        });
        await page.waitForLoadState('networkidle');
      };

      const select = async (label: string, option: string) => {
        await page
          .getByRole('combobox', { name: label, exact: true })
          .filter({ visible: true })
          .click();
        await page.getByRole('option', { name: option, exact: true }).click();
      };

      const checkLayout = async (name: string) => {
        for (const scale of [1, 2]) {
          await page.evaluate((scale) => {
            document.documentElement.style.fontSize = `${scale * 100}%`;
          }, scale);
          // Measure the completed text-scale layout, not an in-flight font/reflow.
          // This does not wait for an acceptable result or alter the size limits.
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
          });

          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            true,
            `${name}/${theme}/${width}/${scale}: page overflow`,
          );

          assert.deepEqual(
            await page
              .locator('.view-summary, .board-view-helper')
              .evaluateAll((els) =>
                els.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
              ),
            [],
          );

          if (name === 'board') {
            const overlaps = await page
              .locator('.board-action-row button')
              .evaluateAll((elements) => {
                const rects = elements.map((el) => el.getBoundingClientRect());

                return rects.some((a, i) =>
                  rects.some(
                    (b, j) =>
                      i < j &&
                      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
                  ),
                );
              });

            assert.equal(overlaps, false, 'Archived and New task must never overlap');

            const summary = await page.locator('.board-view-helper').evaluate((el) => ({
              height: el.getBoundingClientRect().height,
              width: el.getBoundingClientRect().width,
              text: el.textContent,
              font: getComputedStyle(el).fontFamily,
              rowGap: getComputedStyle(el).rowGap,
              paddingTop: getComputedStyle(el).paddingTop,
              children: [...el.children].map((child) => ({
                text: child.textContent,
                height: child.getBoundingClientRect().height,
                fontSize: getComputedStyle(child).fontSize,
                lineHeight: getComputedStyle(child).lineHeight,
              })),
            }));

            console.log(`${name}/${theme}/${width}/${scale} summary: ${JSON.stringify(summary)}`);

            assert.ok(
              summary.height < 140,
              `${name}/${theme}/${width}/${scale}: View summary must not consume the flexible board row: ${JSON.stringify(summary)}`,
            );
          }
        }

        await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
        });
      };

      await open('editor');

      const dueField = page.getByLabel('Due', { exact: true });

      await dueField.fill('2020-01-01T12:00');
      await page.locator('.task-editor-overdue').waitFor();

      assert.match(await page.locator('.task-editor-overdue').innerText(), /^Overdue by /);

      assert.notEqual(
        await dueField.getAttribute('aria-invalid'),
        'true',
        'Overdue is status, not invalid input',
      );

      const descriptionId = await dueField.getAttribute('aria-describedby');

      assert.ok(descriptionId, 'Due input is associated with its overdue description');
      assert.match(await page.locator(`[id="${descriptionId}"]`).innerText(), /^Overdue by /);

      await dueField.fill('2099-01-01T12:00');
      await page.locator('.task-editor-overdue').waitFor({ state: 'hidden' });
      await dueField.fill('');

      assert.equal(await page.locator('.task-editor-overdue').count(), 0);

      await page.getByRole('checkbox', { name: 'All day', exact: true }).check();

      const localToday = await page.evaluate(() => {
        const date = new Date();

        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      });

      await dueField.fill(localToday);

      assert.equal(
        await page.locator('.task-editor-overdue').count(),
        0,
        'All-day today remains valid through local day-end',
      );

      await dueField.fill('2020-01-01');
      await page.locator('.task-editor-overdue').waitFor();

      for (const status of [{ finishedAt: '2020-01-02T00:00:00Z' }, { isArchived: true }]) {
        await page.evaluate(
          (status) =>
            window.workflowFixture.set({
              task: { ...window.workflowFixture.task, dueAt: '2020-01-01T12:00:00Z', ...status },
            }),
          status,
        );
        await page.locator('.task-editor-overdue').waitFor({ state: 'hidden' });
      }

      await page.evaluate(() => window.workflowFixture.set({}));

      const title = page.getByRole('textbox', { name: 'Title', exact: true });

      await title.fill('Retained unsaved title');
      await page
        .getByRole('textbox', { name: 'Description', exact: true })
        .fill('Retained unsaved description');
      await page
        .getByRole('textbox', { name: 'Activity update', exact: true })
        .fill('Retained unsaved activity');

      const initialUrl = page.url();
      const history = await page.evaluate(() => window.history.length);

      for (const label of [
        'Details',
        'Schedule',
        'Description & tags',
        'Steps',
        'Attachments',
        'Copy to list',
        'Activity',
      ]) {
        const link = page.getByRole('link', { name: label, exact: true });

        await link.press('Enter');

        assert.equal(
          await page.evaluate(() => document.activeElement!.id),
          (await link.getAttribute('href'))!.slice(1),
        );

        assert.equal(page.url(), initialUrl);
        assert.equal(await page.evaluate(() => window.history.length), history);
      }

      assert.equal(await title.inputValue(), 'Retained unsaved title');

      assert.equal(
        await page.getByRole('textbox', { name: 'Activity update' }).inputValue(),
        'Retained unsaved activity',
      );

      assert.deepEqual(await page.evaluate(() => window.workflowFixture.calls), []);

      await page.getByRole('combobox', { name: 'Tags', exact: true }).fill('Workflow');
      await page.getByRole('combobox', { name: 'Tags', exact: true }).press('Enter');
      await page.getByRole('button', { name: 'Manage tags', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByRole('checkbox', { name: 'All day', exact: true }).check();

      assert.equal(await page.getByLabel('Due', { exact: true }).getAttribute('type'), 'date');

      await page.getByRole('checkbox', { name: 'All day', exact: true }).uncheck();
      await page.getByLabel('Due', { exact: true }).fill('2026-09-15T17:00');
      await page.getByLabel('Start', { exact: true }).fill('2026-09-15T16:00');
      await page.getByLabel('End', { exact: true }).fill('2026-09-15T18:00');
      await select('Reminder', '5 Minutes Before');
      await select('Repeats', 'Daily');
      await page.getByLabel('Every', { exact: true }).fill('3');

      for (const label of ['Board', 'Column', 'Priority', 'Reminder', 'Repeats', 'List'])
        assert.equal(
          await page.getByRole('combobox', { name: label, exact: true }).count(),
          1,
          label,
        );

      for (const label of ['Due', 'Start', 'End', 'Every'])
        assert.equal(await page.getByLabel(label, { exact: true }).count(), 1, label);

      assert.equal(
        await page.getByRole('button', { name: 'Cancel upload', exact: true }).count(),
        3,
      );

      assert.equal(
        await page.getByRole('button', { name: 'Retry upload', exact: true }).count(),
        2,
      );

      await page.getByRole('button', { name: 'Retry upload', exact: true }).first().click();
      await page.getByRole('button', { name: 'Cancel upload', exact: true }).first().click();
      await page.getByRole('button', { name: 'Download fixture.txt', exact: true }).click();
      await page.getByRole('button', { name: 'Delete fixture.txt', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('button', { name: 'Copy', exact: true }).click();
      await page
        .getByRole('checkbox', { name: 'Complete step: Retain checklist', exact: true })
        .check();
      await page.getByRole('textbox', { name: 'New step', exact: true }).fill('New pending step');
      await page
        .locator('.task-editor-step-add')
        .getByRole('button', { name: 'Add', exact: true })
        .click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();

      const calls = await page.evaluate(() => window.workflowFixture.calls);

      for (const name of [
        'onRetryAttachmentUpload',
        'onCancelAttachmentUpload',
        'onDownloadAttachment',
        'onCopyToList',
        'onSaveStep',
        'onSave',
      ])
        assert.ok(
          calls.some((call: { name: string }) => call.name === name),
          name,
        );

      const saved = calls.find((call: { name: string }) => call.name === 'onSave')!.args as [
        TaskDto & { tags: string; dueAt: string; startAt: string; endAt: string },
        TaskStepDto[],
      ];

      assert.equal(saved[0].title, 'Retained unsaved title');
      assert.equal(saved[0].description, 'Retained unsaved description');
      assert.equal(saved[0].recurrenceKind, 'Daily');
      assert.equal(saved[0].recurrenceInterval, 3);
      assert.equal(saved[0].reminderOffsetMinutes, 5);
      assert.ok(saved[0].tags.includes('Release') && saved[0].tags.includes('Workflow'));

      assert.equal(
        new Date(saved[0].endAt).getTime() - new Date(saved[0].startAt).getTime(),
        7200000,
      );

      assert.equal(
        new Date(saved[0].dueAt).getTime() - new Date(saved[0].startAt).getTime(),
        3600000,
      );

      assert.equal(saved[1][0].title, 'New pending step');

      assert.equal(
        calls.some((call: { name: string }) => call.name === 'onDeleteAttachment'),
        false,
      );

      await page.getByRole('button', { name: 'Post update', exact: true }).click();
      await page.getByRole('button', { name: 'Edit', exact: true }).click();

      assert.equal(
        await page.getByRole('textbox', { name: 'Activity update' }).inputValue(),
        'Retained activity',
      );

      await page.getByRole('button', { name: 'Cancel edit', exact: true }).click();

      assert.equal(
        await page
          .getByRole('button', { name: 'Delete task', exact: true })
          .getAttribute('aria-label'),
        'Delete task',
      );

      await page.getByRole('button', { name: 'Delete task', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.evaluate(() =>
        window.workflowFixture.set({ isAttachmentsLoading: true, isActivityLoading: true }),
      );
      await page.getByRole('progressbar', { name: 'Loading attachments', exact: true }).waitFor();

      assert.equal(
        await page
          .getByRole('group', { name: 'Saved attachments', exact: true })
          .getAttribute('aria-busy'),
        'true',
      );

      assert.equal(await page.getByText('fixture.txt', { exact: true }).isVisible(), true);
      assert.equal(await page.getByText('Retained activity', { exact: true }).count(), 1);

      assert.equal(
        await page.getByRole('button', { name: 'Download fixture.txt', exact: true }).isDisabled(),
        true,
      );

      assert.equal(
        await page.getByRole('button', { name: 'Edit', exact: true }).isDisabled(),
        true,
      );

      await page.evaluate(() =>
        window.workflowFixture.set({ isMetadataLoading: true, isBusy: true }),
      );

      assert.equal(
        await page.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
        true,
      );

      assert.equal(
        await page
          .getByRole('combobox', { name: 'Board', exact: true })
          .getAttribute('aria-disabled'),
        'true',
      );

      await page.evaluate(() =>
        window.workflowFixture.set({
          metadataError: 'Fixture metadata failure',
          attachmentDisabledReason: 'Fixture uploads unavailable',
        }),
      );
      await page.getByText(/Task opened, but workspace details could not load/).waitFor();

      assert.equal(await title.inputValue(), 'Retained unsaved title');

      await page.evaluate(() => window.workflowFixture.set({}));
      await page
        .getByRole('progressbar', { name: 'Loading attachments', exact: true })
        .waitFor({ state: 'hidden' });

      assert.equal(
        await page
          .getByRole('group', { name: 'Saved attachments', exact: true })
          .getAttribute('aria-busy'),
        'false',
      );

      for (const scale of [1, 2]) {
        await page.evaluate((scale) => {
          document.documentElement.style.fontSize = `${scale * 100}%`;
        }, scale);
        await page.getByRole('link', { name: 'Details', exact: true }).click();

        const geometry = await page.locator('.task-editor').evaluate((el) => {
          const body = el.querySelector<HTMLElement>('.task-editor-scroll');
          const footer = el.querySelector<HTMLElement>('.task-editor-footer');

          return {
            overflow: body!.scrollWidth > body!.clientWidth + 2,
            footerVisible: footer!.getBoundingClientRect().bottom <= innerHeight + 1,
            bodyHeight: body!.clientHeight,
          };
        });

        assert.equal(geometry.overflow, false, `${theme}/${width}/${scale}: body overflow`);
        assert.equal(geometry.footerVisible, true);
        assert.ok(geometry.bodyHeight > 150);
      }

      await page.evaluate(() => {
        document.documentElement.style.fontSize = '';
        window.workflowFixture.set({
          task: { id: 0, boardId: 22, title: 'New fixture', category: 'Open', positionKey: 0 },
          steps: [],
          attachments: [],
          activityEntries: [],
          attachmentUploadItems: [],
        });
      });
      await page.getByText('Save the task before adding attachments.', { exact: true }).waitFor();

      assert.equal(
        await page.getByRole('button', { name: 'Post update', exact: true }).isDisabled(),
        true,
      );

      assert.equal(await page.getByRole('link', { name: 'Copy to list', exact: true }).count(), 0);

      await page.evaluate(() =>
        window.workflowFixture.set({
          task: {
            id: 61,
            boardId: 22,
            title: 'Archived fixture',
            category: 'Open',
            positionKey: 0,
            isArchived: true,
          },
        }),
      );
      await page.getByRole('button', { name: 'Unarchive', exact: true }).waitFor();

      await open('board');
      await select('Sort', 'Title');
      await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('no matches');
      await page.getByText('No cards match this search.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Clear card search', exact: true }).click();

      assert.equal(
        await page.getByRole('combobox', { name: 'Sort', exact: true }).innerText(),
        'Title',
      );

      assert.ok(
        (await page.getByText('Reordering is available in Manual sort.', { exact: true }).count()) >
          0,
      );

      await select('Sort', 'Manual');

      assert.equal(await page.locator('.kanban-drag-disabled-note').count(), 0);

      await page.getByRole('button', { name: 'Archived', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('fixture');
      await page.getByRole('button', { name: 'Clear card search', exact: true }).click();

      assert.equal(await page.getByText('Archived tasks', { exact: true }).count(), 0);

      assert.equal(
        await page
          .getByRole('button', { name: 'Archived', exact: true })
          .getAttribute('aria-pressed'),
        'true',
      );

      await page
        .getByText('Reordering is paused while archived cards are shown.', { exact: true })
        .waitFor();
      await checkLayout('board');

      await open('scheduler');

      const mobileFilters = await page
        .getByRole('button', { name: 'Filters', exact: true })
        .isVisible();

      if (mobileFilters) await page.getByRole('button', { name: 'Filters', exact: true }).click();

      await page
        .getByRole('textbox', { name: 'Search', exact: true })
        .filter({ visible: true })
        .fill('fixture');
      await page
        .getByRole('button', { name: 'Board: All boards', exact: true })
        .filter({ visible: true })
        .click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Fixture board', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Column: All columns', exact: true })
        .filter({ visible: true })
        .click();
      await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
      await select('Priority', 'High');

      if (mobileFilters)
        await page.getByRole('button', { name: 'Close filters', exact: true }).click();

      await checkLayout('scheduler');
      await page.setViewportSize({ width, height: 600 });
      await checkLayout('scheduler-short');
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole('button', { name: 'Next', exact: true }).click();

      const headings = await page.getByRole('heading').allTextContents();

      await page
        .getByLabel('Active schedule filters')
        .getByRole('button', { name: 'Board: Fixture board', exact: true })
        .press('Backspace');

      assert.equal(
        await page
          .getByLabel('Active schedule filters')
          .getByRole('button', { name: 'Column: Open', exact: true })
          .count(),
        0,
      );

      assert.equal(
        await page
          .getByLabel('Active schedule filters')
          .getByRole('button', { name: 'Priority: High', exact: true })
          .count(),
        1,
      );

      await page.getByRole('button', { name: 'Clear filters', exact: true }).click();

      assert.deepEqual(await page.getByRole('heading').allTextContents(), headings);

      await page.waitForFunction(() => {
        const query = window.workflowFixture.reads.at(-1);

        return query && !query.query && !query.boardId && !query.columnName && !query.priority;
      });

      assert.deepEqual(await page.evaluate(() => window.workflowFixture.calls), []);

      await page.goto(`${origin}/lists?theme=${theme}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByText('Original', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Manual', exact: true }).click();
      await page.getByRole('button', { name: 'Show completed', exact: true }).click();
      await page
        .getByRole('textbox', { name: 'Search list items', exact: true })
        .fill('no matches');
      await page.getByText('Nothing matches this view', { exact: true }).waitFor();
      await checkLayout('lists');
      // Exercise keyboard activation after text scaling without depending on
      // mouse coordinates while the responsive toolbar is reflowing.
      await page.getByRole('button', { name: 'Clear list search', exact: true }).press('Enter');
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLInputElement>('input[aria-label="Search list items"]')
            ?.value === '',
      );
      await page.getByText('Original', { exact: true }).waitFor();

      assert.equal(
        await page
          .getByRole('button', { name: 'Manual', exact: true })
          .getAttribute('aria-pressed'),
        'true',
      );

      assert.equal(
        await page
          .getByRole('button', { name: 'Hide completed', exact: true })
          .getAttribute('aria-pressed'),
        'true',
      );

      assert.equal(
        await page.getByRole('textbox', { name: 'Search list items', exact: true }).inputValue(),
        '',
      );

      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);

      console.log(
        `${theme}/${width}: editor controls/drafts/callbacks, 100%/200% layouts, board drag restrictions, list search state and Scheduler filter isolation passed.`,
      );
    });
  }
}
