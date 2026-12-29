import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test('column sorting previews respect pointer, keyboard, motion and revision ownership', async ({
  browser,
  vite,
  origin,
}) => {
  test.setTimeout(180_000);

  // Actual BoardPage with fixture callbacks; no customer session or API calls.

  const html = await vite.transformIndexHtml(
    '/columns',
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/workflowPolish.tsx"></script></body></html>',
  );

  const columns = ['Open', 'Review', 'Done'].map((columnName, index) => ({
    id: index + 1,
    boardId: 22,
    columnName,
    position: index,
    maxTaskLimit: 10,
    isCompleted: index === 2,
  }));

  for (const width of [1280, 390])
    for (const theme of ['light', 'dark'])
      for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          reducedMotion,
        });

        try {
          const errors: string[] = [];

          await context.route('**/*', (route: Route) => {
            const url = new URL(route.request().url());

            if (url.origin !== origin) return route.abort();

            if (url.pathname === '/columns')
              return route.fulfill({ body: html, contentType: 'text/html' });

            return route.continue();
          });

          const page = await context.newPage();

          page.setDefaultTimeout(10000);
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(`${origin}/columns?view=board&theme=${theme}`, {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
          });
          await page.getByRole('button', { name: 'Columns', exact: true }).waitFor();
          await page.evaluate((value) => window.workflowFixture.set({ columns: value }), columns);
          await page.getByRole('button', { name: 'Columns', exact: true }).click();

          const dialog = page.getByRole('dialog');

          const waitOrder = async (order: string[]) => {
            await page.waitForFunction((expected) => {
              const rows = [
                ...document.querySelectorAll<HTMLElement>(
                  '.column-manager-list .column-manager-row:not([data-dnd-placeholder])',
                ),
              ];

              return (
                JSON.stringify(
                  rows.map(
                    (row) => row.querySelector<HTMLElement>('.MuiTypography-root')!.textContent,
                  ),
                ) === JSON.stringify(expected)
              );
            }, order);
          };

          const calls = () =>
            page.evaluate(() =>
              window.workflowFixture.calls.filter(
                (call: { name: string }) => call.name === 'columnsReorder',
              ),
            );

          const drag = async (name: string, targetName: string) => {
            const handle = dialog.getByRole('button', { name: `Reorder ${name}`, exact: true });

            const target = dialog.getByRole('button', {
              name: `Reorder ${targetName}`,
              exact: true,
            });

            await target.scrollIntoViewIfNeeded();

            const from = await handle.boundingBox();
            const to = await target.boundingBox();

            await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
            await page.mouse.down();
            await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2 + 12, {
              steps: 3,
            });
            await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 20 });
          };

          await page.evaluate(() => {
            window.columnMotionDurations = [];
            window.sampleColumnMotion = true;

            const sample = () => {
              for (const row of document.querySelectorAll<HTMLElement>('.column-manager-row')) {
                for (const animation of row.getAnimations()) {
                  if (
                    (animation.effect as KeyframeEffect)
                      .getKeyframes()
                      .some((frame) => 'translate' in frame)
                  ) {
                    window.columnMotionDurations.push(
                      Number(animation.effect!.getTiming().duration),
                    );
                  }
                }
              }

              if (window.sampleColumnMotion) requestAnimationFrame(sample);
            };

            requestAnimationFrame(sample);
          });
          await drag('Open', 'Done');
          await waitOrder(['Review', 'Done', 'Open']);

          const durations = await page.evaluate(() => {
            window.sampleColumnMotion = false;

            return window.columnMotionDurations;
          });

          assert.equal(
            durations.some((duration: number) => duration > 1),
            reducedMotion === 'no-preference',
            'animation follows motion preference',
          );

          assert.deepEqual(await calls(), [], 'preview never persists');

          assert.equal(
            await dialog.getByRole('button', { name: 'Save order', exact: true }).isDisabled(),
            true,
          );

          await page.mouse.up();
          await page.waitForFunction(
            () => !document.querySelector<HTMLElement>('[data-dnd-dragging], [data-dnd-dropping]'),
          );
          await waitOrder(['Review', 'Done', 'Open']);

          assert.deepEqual(await calls(), [], 'drop changes draft only');

          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          await dialog.waitFor({ state: 'hidden' });
          await page.getByRole('button', { name: 'Columns', exact: true }).click();
          await waitOrder(['Open', 'Review', 'Done']);

          // Keyboard preview and Escape rollback leave the dialog open and draft unchanged.
          const handle = dialog.getByRole('button', { name: 'Reorder Open', exact: true });

          await handle.focus();
          await page.keyboard.press('Space');
          await page.keyboard.press('ArrowDown');
          await waitOrder(['Review', 'Open', 'Done']);
          await page.keyboard.press('Escape');
          await page.waitForFunction(
            () => !document.querySelector<HTMLElement>('[data-dnd-dragging], [data-dnd-dropping]'),
          );
          await waitOrder(['Open', 'Review', 'Done']);

          assert.equal(await dialog.isVisible(), true);

          assert.equal(
            await dialog.getByRole('button', { name: 'Save order', exact: true }).isDisabled(),
            true,
          );

          // A refresh during a drag supersedes its stale draft safely.
          await handle.focus();
          await page.keyboard.press('Space');
          await page.keyboard.press('ArrowDown');
          await waitOrder(['Review', 'Open', 'Done']);
          await page.evaluate(
            (value) => window.workflowFixture.set({ columns: value }),
            [...columns].reverse(),
          );
          await page.keyboard.press('Space');
          await waitOrder(['Done', 'Review', 'Open']);

          assert.deepEqual(await calls(), []);

          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          await dialog.waitFor({ state: 'hidden' });
          await page.evaluate((value) => window.workflowFixture.set({ columns: value }), columns);
          await page.getByRole('button', { name: 'Columns', exact: true }).click();
          await waitOrder(['Open', 'Review', 'Done']);
          await drag('Done', 'Open');
          await waitOrder(['Done', 'Open', 'Review']);
          await page.mouse.up();
          await page.waitForFunction(
            () => !document.querySelector<HTMLElement>('[data-dnd-dragging], [data-dnd-dropping]'),
          );
          await dialog.getByRole('button', { name: 'Save order', exact: true }).click();
          await page.waitForFunction(() =>
            window.workflowFixture.calls.some(
              (call: { name: string }) => call.name === 'columnsReorder',
            ),
          );

          assert.deepEqual(await calls(), [
            {
              name: 'columnsReorder',
              args: [
                22,
                'fixture-1',
                [
                  { columnId: 3, direction: -1 },
                  { columnId: 3, direction: -1 },
                ],
              ],
            },
          ]);

          assert.deepEqual(errors, []);

          console.log(
            `${width}/${theme}/${reducedMotion}: live pointer preview, draft-only drop, close rollback, keyboard/Escape, refresh safety and exact saved order passed.`,
          );
        } finally {
          await context.close();
        }
      }
});

declare global {
  interface Window {
    columnMotionDurations: number[];
    sampleColumnMotion: boolean;
  }
}
