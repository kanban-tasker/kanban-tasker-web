import assert from 'node:assert/strict';
import { test, type Page, type Route } from '../../support/playwright';

async function measure(page: Page) {
  return page.evaluate(() => {
    type Color = [number, number, number, number];

    const canvas = document.createElement('canvas');

    canvas.width = canvas.height = 1;

    const context = canvas.getContext('2d', { willReadFrequently: true })!;

    const color = (value: string): Color => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);

      const rgba = context.getImageData(0, 0, 1, 1).data;

      return [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, rgba[3] / 255];
    };

    const over = (front: Color, back: Color): Color => {
      const alpha = front[3] + back[3] * (1 - front[3]);

      if (!alpha) return [0, 0, 0, 0];

      return [0, 1, 2]
        .map(
          (channel) =>
            (front[channel] * front[3] + back[channel] * back[3] * (1 - front[3])) / alpha,
        )
        .concat(alpha) as Color;
    };

    const luminance = (rgba: Color) => {
      const linear = rgba
        .slice(0, 3)
        .map((channel) =>
          channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
        );

      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };

    const samples: { label: string; minimum: number; ratio: number }[] = [];

    const sample = (
      element: Element,
      label: string,
      minimum: number,
      ink = getComputedStyle(element).color,
      opacity = 1,
    ) => {
      let foreground = color(ink);

      foreground[3] *= opacity;

      let background: Color = [0, 0, 0, 0];

      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);

        foreground = over(foreground, color(style.backgroundColor));
        background = over(background, color(style.backgroundColor));
        foreground[3] *= Number(style.opacity);
        background[3] *= Number(style.opacity);
      }

      const white: Color = [1, 1, 1, 1];
      const first = luminance(over(foreground, white));
      const second = luminance(over(background, white));

      samples.push({
        label,
        minimum,
        ratio: (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05),
      });
    };

    // aria-hidden affects announcements, not whether a glyph/count is visible.
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();

      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
        if (Number(getComputedStyle(ancestor).opacity) === 0) return false;
      }

      return (
        rect.width > 1 &&
        rect.height > 1 &&
        rect.right > 0 &&
        rect.left < innerWidth &&
        rect.bottom > 0 &&
        rect.top < innerHeight &&
        getComputedStyle(element).visibility === 'visible' &&
        !element.closest<HTMLElement>('[disabled], .kanban-column-count-label')
      );
    };

    const walker = document.createTreeWalker(
      document.querySelector<HTMLElement>('.web-board')!,
      NodeFilter.SHOW_TEXT,
    );

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;

      if (node.textContent?.trim() && element && visible(element))
        sample(element, node.textContent.trim().slice(0, 70), 4.5);
    }

    for (const element of document.querySelectorAll<HTMLElement>(
      '.board-topbar input[placeholder]',
    )) {
      const style = getComputedStyle(element, '::placeholder');

      sample(element, 'Search placeholder', 4.5, style.color, Number(style.opacity));
    }

    for (const element of document.querySelectorAll<HTMLElement>(
      '.kanban-column-actions button svg, .kanban-column-rail svg',
    )) {
      if (visible(element)) sample(element, 'column icon', 3);
    }

    for (const element of document.querySelectorAll<HTMLElement>(
      '.board-topbar button svg, .board-topbar .MuiSelect-icon',
    )) {
      if (visible(element)) sample(element, 'toolbar icon', 3);
    }

    for (const element of document.querySelectorAll<HTMLElement>(
      '.board-topbar .MuiOutlinedInput-notchedOutline',
    )) {
      if (visible(element))
        sample(element, 'input boundary', 3, getComputedStyle(element).borderTopColor);
    }

    for (const element of document.querySelectorAll<HTMLElement>(
      '.kanban-board:focus-visible, .kanban-column-add:focus-visible',
    )) {
      const style = getComputedStyle(element);

      if (style.outlineStyle !== 'none') sample(element, 'focus outline', 3, style.outlineColor);
    }

    return samples;
  });
}

for (const theme of ['light', 'dark']) {
  test(`board text, placeholders, controls and focus retain AA contrast in both themes (${theme})`, async ({
    page,
    vite,
    origin,
  }) => {
    test.setTimeout(60_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPageViewport.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width: 1920, height: 960 });

    page.setDefaultTimeout(10_000);
    await page.route('**/*', (route: Route) =>
      route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: html })
        : route.continue(),
    );
    await page.goto(`${origin}/?theme=${theme}&contrast`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await page.getByText('Pink', { exact: true }).waitFor();
    // Default toolbar opacity must be measured away from hover/focus.
    await page.mouse.move(5, 5);

    const resting = await measure(page);

    const add = page.getByRole('button', { name: 'Add task to Backlog', exact: true });

    await add.hover();
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector<HTMLElement>('.kanban-column-actions')!).opacity ===
        '1',
    );

    const hovered = await measure(page);

    await add.focus();

    const focused = await measure(page);
    const board = page.getByRole('region', { name: 'Board columns', exact: true });

    await board.focus();
    await page.keyboard.press('ArrowRight');

    const boardFocus = await measure(page);

    await page.getByRole('button', { name: 'Collapse Backlog', exact: true }).click();
    await page.getByRole('button', { name: /^Expand Backlog\./ }).waitFor();

    const collapsed = await measure(page);

    const samples = [...resting, ...hovered, ...focused, ...boardFocus, ...collapsed];

    assert.ok(samples.some((sample) => sample.label.includes('placeholder')));
    assert.ok(samples.some((sample) => sample.label.includes('column icon')));
    assert.ok(samples.some((sample) => sample.label.includes('focus')));
    assert.ok(samples.some((sample) => sample.label === 'input boundary'));
    assert.ok(samples.some((sample) => sample.label.includes('No limit')));
    assert.ok(samples.some((sample) => sample.label.includes('Pink')));

    console.log(
      `${theme}: ${samples.length} contrast samples; minimum text ${Math.min(...samples.filter((sample) => sample.minimum === 4.5).map((sample) => sample.ratio)).toFixed(2)}:1, control ${Math.min(...samples.filter((sample) => sample.minimum === 3).map((sample) => sample.ratio)).toFixed(2)}:1`,
    );

    assert.deepEqual(
      samples.filter((sample) => sample.ratio < sample.minimum),
      [],
      `${theme}: actual composited colors must meet unrounded thresholds`,
    );
  });
}
