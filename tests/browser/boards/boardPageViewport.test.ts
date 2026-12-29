import assert from 'node:assert/strict';
import { test, type Page, type Route } from '../../support/playwright';

async function assertViewHint(page: Page) {
  const archived = page.getByRole('button', { name: 'Archived', exact: true });
  const attempts = await page.getByLabel('Attempted moves', { exact: true }).textContent();

  await archived.click();

  assert.equal(
    await page.locator('.board-view-summary, .view-summary').count(),
    0,
    'Archived mode has no duplicate summary strip',
  );

  assert.equal(
    await archived.getAttribute('aria-pressed'),
    'true',
    'Archive selection stays accessible without a badge',
  );

  assert.equal(await page.getByText('Archived tasks', { exact: true }).count(), 0);
  assert.equal(await page.getByText('Sort: Manual', { exact: true }).count(), 0);

  await page
    .getByText('Reordering is paused while archived cards are shown.', { exact: true })
    .waitFor();

  const helper = page.locator('.board-view-helper');

  const style = await helper.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();

    return {
      background: style.backgroundColor,
      border: style.borderTopWidth,
      shadow: style.boxShadow,
      contained: box.left >= 0 && box.right <= innerWidth + 1,
      wraps: element.scrollWidth <= element.clientWidth + 1,
    };
  });

  assert.deepEqual(style, {
    background: 'rgba(0, 0, 0, 0)',
    border: '0px',
    shadow: 'none',
    contained: true,
    wraps: true,
  });

  if (process.env.BOARD_VIEW_SCREENSHOT_DIR) {
    await page.getByRole('region', { name: 'Board columns', exact: true }).evaluate((element) => {
      element.scrollLeft = 0;
    });
    await page.mouse.move(0, 0);
    await archived.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations({ subtree: true })
          .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    await page.screenshot({
      path: `${process.env.BOARD_VIEW_SCREENSHOT_DIR}/board-helper-${page.viewportSize()!.width}-${await page.locator('html').getAttribute('data-theme')}.png`,
    });
  }

  await archived.click();

  assert.equal(await archived.getAttribute('aria-pressed'), 'false');
  assert.equal(await helper.count(), 0, 'Normal manual view has no helper row');

  const sort = page.getByRole('combobox', { name: 'Sort', exact: true });

  await sort.click();
  await page.getByRole('option', { name: 'Title', exact: true }).click();
  await page.getByText('Reordering is available in Manual sort.', { exact: true }).waitFor();

  assert.equal(await page.getByText('Sort: Title', { exact: true }).count(), 0);

  await sort.click();
  await page.getByRole('option', { name: 'Manual', exact: true }).click();

  const search = page.getByRole('textbox', { name: 'Search cards', exact: true });

  await search.fill('unmatched-board-helper-search');
  await page
    .getByText('Reordering is paused while search is filtering cards.', { exact: true })
    .waitFor();
  await page.getByRole('status').filter({ hasText: 'No cards match this search.' }).waitFor();

  assert.equal(
    await page.getByText(/^Search: /).count(),
    0,
    'The field and its clear button replace the duplicate search badge',
  );

  await page.getByRole('button', { name: 'Clear card search', exact: true }).click();

  assert.equal(await search.inputValue(), '');
  assert.ok(await search.evaluate(input => document.activeElement === input));
  assert.equal(await helper.count(), 0);

  assert.equal(
    await page.getByLabel('Attempted moves', { exact: true }).textContent(),
    attempts,
    'Viewing/filtering never submits a move',
  );

  await page.getByTestId('kanban-card-1').waitFor();
}

async function assertCollapsedTypography(page: Page) {
  const headingFont = await page
    .locator('[data-kanban-column-id="1"] .kanban-column-title strong')
    .evaluate((element) => getComputedStyle(element).fontFamily);

  await page.getByRole('button', { name: 'Collapse Backlog', exact: true }).click();

  const rail = page.getByRole('button', { name: /^Expand Backlog\./ });

  await rail.waitFor();

  const typography = await rail.locator('.kanban-column-rail-label').evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    const button = element.parentElement!.getBoundingClientRect();

    return {
      fontFamily: style.fontFamily,
      fontSize: parseFloat(style.fontSize),
      rootSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
      letterSpacing: style.letterSpacing,
      writingMode: style.writingMode,
      transform: style.transform,
      filter: style.filter,
      text: element.textContent,
      contained:
        bounds.left >= button.left &&
        bounds.right <= button.right &&
        bounds.top >= button.top &&
        bounds.bottom <= button.bottom,
    };
  });

  assert.equal(
    typography.fontFamily,
    headingFont,
    'Native collapse button must inherit board typography, not browser-default Arial',
  );

  assert.equal(
    typography.fontSize / typography.rootSize,
    0.875,
    'Rail text scales with the user font size',
  );

  assert.equal(typography.letterSpacing, 'normal');
  assert.equal(typography.writingMode, 'sideways-lr', 'Keep both the title and count sideways');
  assert.equal(typography.transform, 'none');
  assert.equal(typography.filter, 'none');
  assert.match(typography.text ?? '', /^Backlog \(\d+\)$/);
  assert.ok(typography.contained, 'Sideways title and count fit inside the expand control');

  await rail.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Collapse Backlog', exact: true }).waitFor();
}

async function assertBackgroundWheel(page: Page) {
  const board = page.getByRole('region', { name: 'Board columns', exact: true });
  const bounds = await board.boundingBox();

  assert.ok(bounds);

  await page.mouse.move(bounds.x + 6, bounds.y + 6);
  await page.mouse.wheel(0, 160);
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('.kanban-board')!.scrollLeft > 0,
  );

  const left = await board.evaluate((element) => element.scrollLeft);

  await page.mouse.wheel(0, -80);
  await page.waitForFunction(
    (previous) => document.querySelector<HTMLElement>('.kanban-board')!.scrollLeft < previous,
    left,
  );

  await board.evaluate((element) => {
    element.scrollLeft = 0;
  });

  const first = await page.locator('[data-kanban-column-id="1"]').boundingBox();

  assert.ok(first);

  await page.mouse.move(first.x + first.width + 6, first.y + 30);
  await page.mouse.wheel(0, 80);
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('.kanban-board')!.scrollLeft > 0,
  );

  await board.evaluate((element) => {
    element.scrollLeft = 0;
  });

  const column = page.getByRole('region', { name: 'Backlog cards', exact: true });

  await column.hover();
  await page.mouse.wheel(0, 160);
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('.kanban-column-scroll')!.scrollTop > 0,
  );

  assert.equal(
    await board.evaluate((element) => element.scrollLeft),
    0,
    'Vertical card scrolling never becomes sideways board travel',
  );

  await column.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.mouse.wheel(0, 160);

  assert.equal(
    await board.evaluate((element) => element.scrollLeft),
    0,
    'A column boundary does not switch wheel axes',
  );

  await column.evaluate((element) => {
    element.scrollTop = 0;
  });

  const cases = await board.evaluate((element) => {
    const sample = (options: WheelEventInit) => {
      element.scrollLeft = 40;

      const event = new WheelEvent('wheel', {
        deltaY: 4,
        cancelable: true,
        bubbles: true,
        ...options,
      });

      element.dispatchEvent(event);

      return { canceled: event.defaultPrevented, left: element.scrollLeft };
    };

    return {
      line: sample({ deltaMode: WheelEvent.DOM_DELTA_LINE }),
      page: sample({ deltaMode: WheelEvent.DOM_DELTA_PAGE }),
      untouched: [
        { deltaX: 10 },
        { ctrlKey: true },
        { metaKey: true },
        { altKey: true },
        { shiftKey: true },
        { cancelable: false },
      ].map(sample),
      edge: (() => {
        element.scrollLeft = 0;

        const event = new WheelEvent('wheel', { deltaY: -20, cancelable: true, bubbles: true });

        element.dispatchEvent(event);

        return { canceled: event.defaultPrevented, left: element.scrollLeft };
      })(),
    };
  });

  assert.ok(cases.line.canceled && cases.line.left > 44, 'Line-mode wheels use line units');

  assert.ok(
    cases.page.canceled && cases.page.left > cases.line.left,
    'Page-mode wheels use viewport units',
  );

  assert.ok(
    cases.untouched.every((result) => !result.canceled && result.left === 40),
    'Horizontal/diagonal gestures, modifiers and uncancelable events stay native',
  );

  assert.deepEqual(
    cases.edge,
    { canceled: false, left: 0 },
    'Do not consume outward wheel input at the board boundary',
  );

  await board.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await page.mouse.move(bounds.x + 6, bounds.y + 6);
  await page.mouse.wheel(80, 0);
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('.kanban-board')!.scrollLeft > 0,
  );
  await board.evaluate((element) => {
    element.scrollLeft = 0;
  });
}

async function assertPageViewport(page: Page) {
  const geometry = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.web-board')!;
    const board = document.querySelector<HTMLElement>('.kanban-board')!;
    const canvas = document.querySelector<HTMLElement>('.board-canvas')!;
    const header = document.querySelector<HTMLElement>('.board-topbar')!;
    const column = board.querySelector<HTMLElement>('[data-kanban-column-id]')!;

    return {
      root: root.getBoundingClientRect().toJSON(),
      board: board.getBoundingClientRect().toJSON(),
      header: header.getBoundingClientRect().toJSON(),
      padding: getComputedStyle(canvas).padding,
      bottomPadding: getComputedStyle(board).paddingBottom,
      bottomGap:
        board.clientHeight -
        (column.getBoundingClientRect().bottom - board.getBoundingClientRect().top),
      gutter: board.offsetWidth - board.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      width: innerWidth,
      height: innerHeight,
    };
  });

  assert.equal(geometry.padding, '0px', 'No inset canvas frame surrounds the page scroll viewport');

  assert.equal(
    geometry.gutter,
    0,
    'A horizontal-only viewport must not reserve a phantom vertical scrollbar gutter',
  );

  assert.equal(geometry.bottomPadding, '12px');

  // clientHeight is integer-rounded; bounding rectangles retain subpixel layout.
  assert.ok(
    Math.abs(geometry.bottomGap - 12) < 1,
    'Columns retain breathing room above the page-edge scrollbar',
  );

  assert.equal(geometry.board.left, geometry.root.left);
  assert.equal(geometry.board.right, geometry.root.right);
  assert.equal(geometry.board.bottom, geometry.root.bottom);
  assert.equal(geometry.board.top, geometry.header.bottom);
  assert.equal(geometry.header.top, 0);
  assert.ok(geometry.root.bottom <= geometry.height + 1);

  assert.equal(
    geometry.documentWidth,
    geometry.width,
    'The sidebar and document do not join the board horizontal scroll',
  );
}

const scenarios = [
  { width: 1920, height: 960, theme: 'dark', scale: 100 },
  { width: 1280, height: 900, theme: 'light', scale: 100 },
  { width: 1024, height: 900, theme: 'light', scale: 100 },
  { width: 390, height: 900, theme: 'dark', scale: 100 },
  { width: 320, height: 844, theme: 'light', scale: 100 },
  { width: 1280, height: 900, theme: 'dark', scale: 200 },
];

for (const scenario of scenarios) {
  test(`board viewport fills page below fixed header without an inset scrollbar or spare vertical gutter (${scenario.width}x${scenario.height}/${scenario.theme}/${scenario.scale}%)`, async ({
    page,
    vite,
    origin,
  }) => {
    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPageViewport.tsx"></script></body></html>',
    );

    await page.setViewportSize(scenario);

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route: Route) =>
      route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: html })
        : route.continue(),
    );
    await page.goto(`${origin}/?theme=${scenario.theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    if (scenario.scale !== 100)
      await page.addStyleTag({ content: `html { font-size: ${scenario.scale}%; }` });

    const board = page.getByRole('region', { name: 'Board columns', exact: true });

    await board.waitFor();
    await page.getByTestId('kanban-card-1').waitFor();
    await assertPageViewport(page);

    const header = await page.locator('.board-topbar').boundingBox();

    assert.ok(header);

    if (scenario.width === 1024) {
      const title = await page.getByRole('button', { name: 'Switch board' }).boundingBox();
      const actions = await page.locator('.board-action-row').boundingBox();
      assert.ok(title && actions && actions.y < title.y + title.height && actions.x >= title.x + title.width,
        'Tablet actions fit alongside the board name');
    }

    if (scenario.width <= 390 || scenario.width === 1920) {
      const actions = page.locator('.board-action-row');
      const buttons = await actions.getByRole('button').all();
      const bounds = await Promise.all(buttons.map(button => button.boundingBox()));
      assert.equal(bounds.length, 4);
      assert.ok(bounds.every(box => box && Math.abs(box.y - bounds[0]!.y) < 5),
        'Keep the board tools, new task and refresh on one row');
      if (scenario.width <= 390) {
        assert.ok(bounds.every(box => box && box.width >= 44 && box.height >= 44));
      }
    }

    await assertBackgroundWheel(page);
    await board.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      () => document.querySelector<HTMLElement>('.kanban-board')!.scrollLeft > 0,
    );

    assert.deepEqual(
      await page.locator('.board-topbar').boundingBox(),
      header,
      'Horizontal scrolling keeps all toolbar controls stationary',
    );

    await board.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
    });

    const last = await page.locator('[data-kanban-column-id="6"]').boundingBox();
    const bounds = await board.boundingBox();

    assert.ok(last && bounds);

    assert.ok(
      last.x >= bounds.x && last.x + last.width <= bounds.x + bounds.width,
      'The entire last column is reachable, not clipped by a second viewport',
    );

    await board.evaluate((element) => {
      element.scrollLeft = 0;
    });

    const column = page.getByRole('region', { name: 'Backlog cards', exact: true });

    await column.focus();
    await page.keyboard.press('End');
    await page.getByTestId('kanban-card-360').waitFor();
    await page.waitForFunction(
      () => document.querySelector<HTMLElement>('.kanban-column-scroll')!.scrollTop > 0,
    );

    assert.ok(
      (await page.locator('[data-kanban-column-id="1"] .kanban-card').count()) < 60,
      'Large columns stay virtualized',
    );

    assert.deepEqual(
      await page.locator('.board-topbar').boundingBox(),
      header,
      'Column scrolling keeps the board toolbar stationary',
    );

    await page.keyboard.press('Home');
    await page.getByTestId('kanban-card-1').waitFor();

    if (scenario.width === 1920) {
      const source = await page.getByTestId('kanban-card-1').boundingBox();
      const destination = await page
        .locator('[data-kanban-column-id="2"] .kanban-column-empty')
        .boundingBox();

      assert.ok(source && destination);

      await page.mouse.move(source.x + source.width / 2, source.y + 28);
      await page.mouse.down();
      await page.mouse.move(source.x + source.width / 2 + 8, source.y + 36, { steps: 4 });
      await page.mouse.move(destination.x + destination.width / 2, destination.y + 65, {
        steps: 15,
      });
      await page.mouse.up();
      await page
        .getByLabel('Completed moves', { exact: true })
        .filter({ hasText: /^1$/ })
        .waitFor();
      await page.locator('[data-kanban-column-id="2"]').getByTestId('kanban-card-1').waitFor();
    }

    await assertCollapsedTypography(page);
    await assertViewHint(page);

    assert.deepEqual(errors, []);

    for (const state of ['empty', 'loading']) {
      await page.goto(`${origin}/?theme=${scenario.theme}&${state}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.locator(state === 'empty' ? '.board-empty-state' : '.board-loading').waitFor();

      assert.equal(
        await page
          .locator('.board-canvas')
          .evaluate((element) => getComputedStyle(element).padding),
        '14px',
        'Empty and loading states retain their own comfortable inset',
      );

      assert.equal(
        await page.getByRole('region', { name: 'Board columns', exact: true }).count(),
        0,
      );
    }

    if (scenario.width === 1280 && scenario.scale === 100) {
      await page.goto(`${origin}/?single&theme=${scenario.theme}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByTestId('kanban-card-1').waitFor();

      const unused = await page
        .getByRole('region', { name: 'Board columns', exact: true })
        .evaluate((element) => {
          const event = new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true });

          element.dispatchEvent(event);

          return {
            canceled: event.defaultPrevented,
            left: element.scrollLeft,
            overflows: element.scrollWidth > element.clientWidth,
          };
        });

      assert.deepEqual(
        unused,
        { canceled: false, left: 0, overflows: false },
        'No horizontal overflow means no wheel interception',
      );
    }

    assert.deepEqual(errors, []);

    console.log(`Page viewport: ${scenario.width}px/${scenario.theme}/${scenario.scale}% passed`);
  });
}
