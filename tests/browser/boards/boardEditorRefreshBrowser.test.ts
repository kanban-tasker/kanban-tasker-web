import type { TaskDto } from '../../../src/models/kanban';
import type { TaskSummaryDto } from '../../../src/models/collectionSummaries';
import assert from 'node:assert/strict';
import { expect, test, type Browser, type Page } from '../../support/playwright';

for (const width of [1280, 390]) {
  for (const cache of ['warm', 'cold'] as const) {
    test(`board editor refresh browser @scale (${width} / ${cache})`, async ({
      browser,
      vite,
      origin,
    }) => {
      test.setTimeout(900_000);

      const html = await vite.transformIndexHtml(
        '/',
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardEditorRefresh.tsx"></script></body></html>',
      );

      await roundtrip(browser, width, cache);

      async function roundtrip(browser: Browser, width: number, cache: 'warm' | 'cold') {
        const context = await browser.newContext({ viewport: { width, height: 1000 } });
        let category = 'Closed';
        let version = 1;
        let holdReturn = false;
        let release: (() => void) | undefined;
        let taskReads = 0;
        let coldResponse;
        const writes: TaskDto[] = [];
        const errors: string[] = [];
        const readsByColumn = new Map();
        let page: Page | undefined;
        const names = Array.from({ length: 60 }, (_, index) =>
          index ? `QA Column ${String(index + 1).padStart(3, '0')}` : 'Closed',
        );

        const task = () => ({
          id: 1,
          boardId: 22,
          workspaceId: 6,
          title: 'KT column paging task QA Column 001',
          category,
          positionKey: 1,
          description: '',
          tags: '',
          priority: 'None',
          colorKey: 'None',
          isArchived: false,
        });

        const rows = (id: number) => {
          const base: Partial<TaskSummaryDto>[] =
            id === 1 || id === 55 || cache === 'cold'
              ? [
                  {
                    id: id + 1000,
                    boardId: 22,
                    title: `Neighbor ${id}`,
                    category: names[id - 1],
                    positionKey: 2,
                    isArchived: false,
                    colorKey: 'None',
                    tags: '',
                    stepCount: 0,
                    completedStepCount: 0,
                    attachmentCount: 0,
                    stepPreview: [],
                  },
                ]
              : [];

          if (names[id - 1] === category)
            base.unshift({
              ...task(),
              descriptionPreview: '',
              stepCount: 1,
              completedStepCount: 0,
              attachmentCount: 1,
              stepPreview: [{ id: 71, title: 'Keep unchecked', position: 0, isComplete: false }],
            });

          return base;
        };

        try {
          await context.addInitScript((value) => {
            window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
          }, origin);
          await context.route('**/*', async (route) => {
            const url = new URL(route.request().url());

            if (url.origin !== origin) return route.abort();

            if (route.request().resourceType() === 'document')
              return route.fulfill({ contentType: 'text/html', body: html });

            if (!url.pathname.startsWith('/api/')) return route.continue();

            const method = route.request().method();

            if (method === 'PATCH') {
              assert.equal(url.pathname, '/api/v1/workspaces/6/tasks/1');

              const draft = route.request().postDataJSON();

              writes.push(draft);
              category = draft.category;
              version++;
              holdReturn = category === 'Closed';

              return route.fulfill({ json: task() });
            }

            assert.equal(method, 'GET', 'Only the two intentional editor saves may write');

            if (url.pathname.endsWith('/capabilities'))
              return route.fulfill({
                json: {
                  version: 1,
                  defaultPageSize: 50,
                  maxPageSize: 100,
                  collections: [
                    'tasks',
                    'task-effective-columns',
                    'task-effective-column-move',
                    'task-before-anchors',
                    'effective-board-columns',
                    'boards',
                    'configured-columns',
                    'configured-column-details',
                    'lists',
                    'tags',
                    'tag-colors',
                    'tag-details',
                  ],
                },
              });

            if (url.pathname.endsWith('/tasks/1/metadata')) return route.fulfill({ json: task() });

            if (url.pathname.endsWith('/boards/22/metadata'))
              return route.fulfill({
                json: { id: 22, workspaceId: 6, name: 'Editor roundtrip board' },
              });

            if (url.pathname.endsWith('/configured-columns/selection')) {
              const selected = Math.max(0, names.indexOf(url.searchParams.get('name') ?? 'Closed'));

              return route.fulfill({
                json: {
                  selected: {
                    id: selected + 1,
                    boardId: 22,
                    name: names[selected],
                    position: selected,
                  },
                  firstConfiguredColumn: { id: 1, boardId: 22, name: 'Closed', position: 0 },
                  defaultCategory: 'Closed',
                  collectionVersion: `v${version}`,
                },
              });
            }

            if (url.pathname.endsWith('/configured-columns')) {
              const query = (url.searchParams.get('query') ?? '').toLowerCase();
              const matches = names
                .map((name, index) => ({ id: index + 1, boardId: 22, name, position: index }))
                .filter((row) => row.name.toLowerCase().includes(query));

              return route.fulfill({
                json: {
                  items: matches.slice(0, 50),
                  nextCursor: null,
                  totalCount: matches.length,
                  collectionVersion: `v${version}`,
                },
              });
            }

            if (url.pathname.endsWith('/effective-columns')) {
              const cursor = Number(url.searchParams.get('cursor') ?? 0);
              const anchor = Number(url.searchParams.get('anchorColumnId') ?? 0);
              const before = Number(url.searchParams.get('beforeColumnId') ?? 0);
              const start = cursor || (before ? Math.max(0, before - 51) : anchor ? anchor - 1 : 0);
              const end = before ? before - 1 : start + 50;

              const items = names.slice(start, end).map((name, index) => ({
                id: start + index + 1,
                boardId: 22,
                name,
                groupKey: '',
                position: start + index,
                maxTaskLimit: 0,
                width: 320,
                colorHex: '',
                isArchive: false,
                isCompleted: false,
                isFuture: false,
                taskCount: rows(start + index + 1).length,
                defaultCategory: 'Closed',
              }));

              return route.fulfill({
                json: {
                  items,
                  nextCursor: end < names.length ? String(end) : null,
                  totalCount: names.length,
                  collectionVersion: `v${version}`,
                  isAnchoredWindow: Boolean(anchor || before),
                  boardColumnCounts: {
                    matchedTaskCount: names.reduce(
                      (count, _name, index) => count + rows(index + 1).length,
                      0,
                    ),
                  },
                },
              });
            }

            if (url.pathname === '/api/v1/workspaces/6/tasks') {
              const id = Number(url.searchParams.get('effectiveColumnId'));

              taskReads++;
              readsByColumn.set(id, (readsByColumn.get(id) ?? 0) + 1);

              const items = rows(id);

              const response = {
                items,
                nextCursor: null,
                totalCount: items.length,
                collectionVersion: `v${version}`,
                isAnchoredWindow:
                  url.searchParams.has('anchorTaskId') || url.searchParams.has('beforeTaskId'),
              };

              if (holdReturn && id === 55)
                await new Promise<void>((resolve) => {
                  release = resolve;
                });

              return route.fulfill({ json: response });
            }

            if (/\/(tags|lists)$/.test(url.pathname))
              return route.fulfill({
                json: {
                  items: [],
                  nextCursor: null,
                  totalCount: 0,
                  collectionVersion: `v${version}`,
                },
              });

            errors.push(`Unexpected request ${url.pathname}`);

            return route.fulfill({
              status: 400,
              json: { message: `Unexpected fixture request ${url.pathname}` },
            });
          });
          page = await context.newPage();
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          await page.getByTestId('kanban-card-1').waitFor();
          await page.evaluate(() => {
            window.placementAlerts = [] as string[];

            const observe = () => {
              if (
                [...document.querySelectorAll<HTMLElement>('[role="alert"]')].some((node) =>
                  node.textContent.includes('retained columns disagree'),
                )
              )
                window.placementAlerts.push('placement conflict');
            };

            new MutationObserver(observe).observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            });
          });
          await editDestination(page, 'Closed', 'QA Column 055');
          await page.waitForFunction(
            () => !document.querySelector<HTMLElement>('.task-editor-save-action'),
          );

          if (cache === 'cold') {
            for (const id of [10, 20, 30, 40]) {
              await page.getByTestId(`kanban-column-${names[id - 1]}`).scrollIntoViewIfNeeded();
              await page.getByTestId(`kanban-card-${id + 1000}`).waitFor();
            }
          }

          await page.locator('.kanban-board').evaluate((element) => {
            element.scrollLeft = element.scrollWidth;
          });

          const continueColumns = page.getByRole('button', {
            name: 'Continue loading columns',
            exact: true,
          });

          await continueColumns.focus();
          await page.keyboard.press('Enter');
          await page.getByTestId('kanban-column-QA Column 055').waitFor();
          await page.getByTestId('kanban-column-QA Column 055').scrollIntoViewIfNeeded();
          await page
            .getByTestId('kanban-column-QA Column 055')
            .getByTestId('kanban-card-1')
            .waitFor();

          assert.equal(
            await page
              .getByTestId('kanban-column-QA Column 055')
              .getByText('2 items, no limit', { exact: true })
              .count(),
            1,
          );

          const closedBeforeReturn = readsByColumn.get(1);

          await editDestination(page, 'QA Column 055', 'Closed');
          await until(() => Boolean(release));
          await page.waitForFunction(
            () => !document.querySelector<HTMLElement>('.task-editor-save-action'),
          );

          if (cache === 'cold') {
            assert.equal(
              readsByColumn.get(1),
              closedBeforeReturn,
              'The actually evicted source is absent from the warm refresh cohort',
            );

            coldResponse = page.waitForResponse((response) => {
              const url = new URL(response.url());

              return (
                url.pathname === '/api/v1/workspaces/6/tasks' &&
                url.searchParams.get('effectiveColumnId') === '1' &&
                response.status() === 200
              );
            });
            coldResponse.catch(() => {});
            await page.locator('.kanban-board').evaluate((element) => {
              element.scrollLeft = 0;
            });
          }

          // Hold the old source while Closed's response can finish and React renders.
          await page.waitForTimeout(150);

          assert.deepEqual(
            await page.evaluate(() => window.placementAlerts),
            [],
            'No intermediate acknowledged-save placement warning',
          );

          holdReturn = false;
          release!();
          await coldResponse;
          await page.waitForFunction(
            () =>
              document
                .querySelector<HTMLElement>('[data-testid="kanban-board"]')
                ?.getAttribute('aria-busy') === 'false',
          );

          if (cache === 'cold')
            assert.ok(
              readsByColumn.get(1) > closedBeforeReturn,
              'Cold viewport admission dispatches after the original held batch and settles with the same cohort',
            );

          assert.deepEqual(
            await page.evaluate(() => window.placementAlerts),
            [],
            'Every observed committed DOM stays free of the false warning',
          );

          await page.getByTestId('kanban-column-Closed').scrollIntoViewIfNeeded();
          await page.getByTestId('kanban-column-Closed').getByTestId('kanban-card-1').waitFor();

          assert.equal(
            await page
              .getByTestId('kanban-column-Closed')
              .getByText('2 items, no limit', { exact: true })
              .count(),
            1,
          );

          assert.equal(
            await page
              .getByTestId('kanban-column-QA Column 055')
              .getByText('1 item, no limit', { exact: true })
              .count(),
            1,
          );

          await page
            .getByTestId('kanban-card-1')
            .getByText('KT column paging task QA Column 001', { exact: true })
            .click();
          await page.getByRole('button', { name: 'Column: Closed', exact: true }).waitFor();
          await page
            .getByRole('checkbox', { name: 'Complete step: Keep unchecked', exact: true })
            .waitFor();

          assert.equal(
            await page
              .getByRole('checkbox', { name: 'Complete step: Keep unchecked', exact: true })
              .isChecked(),
            false,
          );

          await page.getByText('Keep-183-bytes.txt', { exact: true }).waitFor();

          assert.equal(writes.length, 2);

          assert.deepEqual(
            writes.map((draft) => draft.category),
            ['QA Column 055', 'Closed'],
          );

          assert.equal(category, 'Closed');
          assert.deepEqual(errors, []);

          console.log(
            `${width}px/${cache}: two writes, ${taskReads} bounded task reads; Closed reads=${readsByColumn.get(1)}, child state retained.`,
          );
        } catch (failure) {
          console.error(
            JSON.stringify({
              width,
              cache,
              errors,
              text: await page?.locator('body').innerText(),
              writes,
              reads: [...readsByColumn],
            }),
          );

          throw failure;
        } finally {
          release?.();
          await context.close();
        }
      }

      async function editDestination(page: Page, from: string, to: string) {
        await page.getByTestId('kanban-card-1').focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
          document.querySelector<HTMLElement>(
            '.task-editor-save-action, [data-dnd-dragging="true"]',
          ),
        );

        assert.equal(
          await page.locator('[data-dnd-dragging="true"]').count(),
          0,
          'Enter opens the editor without starting a drag',
        );

        await page.getByRole('button', { name: `Column: ${from}`, exact: true }).click();
        await page
          .getByRole('textbox', { name: 'Search column destinations', exact: true })
          .fill(to);
        await page.getByRole('button', { name: to, exact: true }).click();
        await page.getByRole('button', { name: `Column: ${to}`, exact: true }).waitFor();
        await page.locator('.task-editor-save-action').click();
      }

      async function until(predicate: () => boolean) {
        await expect
          .poll(predicate, {
            timeout: 8000,
            intervals: [10],
            message: 'Held editor source read entered',
          })
          .toBeTruthy();
      }
    });
  }
}

declare global {
  interface Window {
    placementAlerts: string[];
  }
}
