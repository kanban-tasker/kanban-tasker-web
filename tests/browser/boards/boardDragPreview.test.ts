import assert from 'node:assert/strict';
import { test, type Page, type Route } from '../../support/playwright';

test('placeholder previews are stable, cancel without writes, and submit only the dropped card', async ({
  browser,
  vite,
  origin,
}) => {
  const html = await vite.transformIndexHtml(
    '/',
    '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPageViewport.tsx"></script></body></html>',
  );

  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

    await page.route('**/*', (route: Route) =>
      route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: html })
        : route.continue(),
    );
    await page.goto(`${origin}/?drag-preview&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();

    const first = await page.getByTestId('kanban-card-10').boundingBox();

    assert.ok(first);

    await pickUp(page, 1);
    await page.mouse.move(first.x + 80, first.y + 12, { steps: 16 });

    const slot = page.locator('.kanban-drop-placeholder[data-drop-column="Open"]');

    await slot.waitFor();
    await page.waitForTimeout(220);

    const slotRect = await slot.boundingBox();
    const movedRect = await page.getByTestId('kanban-card-10').boundingBox();

    assert.ok(slotRect && movedRect);

    assert.ok(
      movedRect.y >= slotRect.y + slotRect.height + 8,
      'Cards shift beyond the full destination slot',
    );

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '0');

    await page.mouse.move(slotRect.x + 80, slotRect.y + slotRect.height / 2);
    await page.waitForTimeout(240);

    assert.deepEqual(
      await slot.boundingBox(),
      slotRect,
      'Holding the pointer inside the slot does not oscillate',
    );

    await page.keyboard.press('Escape');
    await page.mouse.up();
    await slot.waitFor({ state: 'detached' });
    await page.waitForTimeout(180);

    assert.deepEqual(await page.getByTestId('kanban-card-10').boundingBox(), first);
    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '0');

    await pickUp(page, 1);
    await page.mouse.move(first.x + 80, first.y + 12, { steps: 16 });
    await slot.waitFor();
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
    );

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '1');

    assert.equal(
      await page
        .locator('[data-kanban-column-id="2"] .kanban-card')
        .first()
        .getAttribute('data-kanban-task-id'),
      '1',
    );

    assert.equal(await page.locator('.kanban-drop-placeholder').count(), 0);

    // Same-column order uses neighbor identities, not the shifted screen coordinates.
    await page.goto(`${origin}/?drag-preview&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();

    const third = await page.getByTestId('kanban-card-3').boundingBox();

    assert.ok(third);

    await pickUp(page, 1);
    await page.mouse.move(third.x + 80, third.y + third.height - 8, { steps: 16 });
    await page.locator('.kanban-drop-placeholder[data-drop-index="2"]').waitFor();
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
    );

    assert.deepEqual(
      await page
        .locator('[data-kanban-column-id="1"] .kanban-card')
        .evaluateAll((cards) =>
          cards.slice(0, 3).map((card) => card.getAttribute('data-kanban-task-id')),
        ),
      ['2', '3', '1'],
    );

    assert.ok(
      await page
        .locator('.kanban-virtual-row')
        .evaluateAll((rows) =>
          rows.every(
            (row) =>
              getComputedStyle(row).transitionDuration === '0s' &&
              new DOMMatrixReadOnly(getComputedStyle(row).transform).m42 === 0,
          ),
        ),
      'Committed layout never animates the old preview displacement a second time',
    );

    // Fractional row heights must anchor to rendered neighbors, not rounded estimates.
    await page.goto(`${origin}/?drag-preview&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await page.addStyleTag({
      content:
        '.kanban-card { min-height:0!important;height:87.1875px!important;overflow:hidden!important; }',
    });
    await page.waitForTimeout(150);

    const sixth = await page.getByTestId('kanban-card-6').boundingBox();

    assert.ok(sixth);

    await pickUp(page, 1);
    await page.mouse.move(sixth.x + 70, sixth.y + 5, { steps: 20 });
    await page.locator('.kanban-drop-placeholder[data-drop-index="4"]').waitFor();
    await page.waitForTimeout(220);

    const fractionalSlot = await page.locator('.kanban-drop-placeholder').boundingBox();
    const fractionalNext = await page.getByTestId('kanban-card-6').boundingBox();

    assert.ok(fractionalSlot && fractionalNext);

    assert.ok(
      Math.abs(fractionalNext.y - fractionalSlot.y - fractionalSlot.height - 10) < 0.1,
      'The full row gap remains after a fractional-height placeholder',
    );

    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.goto(`${origin}/?drag-preview&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-2').waitFor();

    // Native keyboard sensor and reduced motion keep cancellation write-free.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByTestId('kanban-card-2').focus();
    await page.keyboard.press('Space');

    for (let step = 0; step < 20; step++) {
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(20);
    }

    await page.locator('.kanban-drop-placeholder').waitFor();

    assert.ok(
      Number(await page.locator('.kanban-drop-placeholder').getAttribute('data-drop-index')) > 0,
      'Keyboard movement updates the slot even when the collision target stays in the same column',
    );

    assert.ok(
      await page
        .locator('.kanban-virtual-row')
        .first()
        .evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration) <= 0.00001),
      'Reduced motion uses the app-wide near-zero transition',
    );

    await page.keyboard.press('Escape');
    await page.locator('.kanban-drop-placeholder').waitFor({ state: 'detached' });

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '0');
    assert.equal(await page.locator('.kanban-drop-placeholder').count(), 0);

    await page.goto(`${origin}/?drag-preview&reject-move&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await pickUp(page, 1);
    await page.mouse.move(first.x + 80, first.y + 12, { steps: 16 });
    await slot.waitFor();
    await page.mouse.up();
    await page.getByText('Move rejected for acceptance testing.', { exact: true }).waitFor();
    // The board's error and its parent's attempt counter can commit separately.
    // Wait for the counter itself; the error alone does not settle that assertion.
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Attempted moves"]')?.textContent === '1',
    );

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '1');
    assert.equal(await page.getByLabel('Completed moves', { exact: true }).textContent(), '0');

    assert.equal(
      await page
        .locator('[data-kanban-column-id="1"] .kanban-card')
        .first()
        .getAttribute('data-kanban-task-id'),
      '1',
    );

    assert.equal(await page.locator('.kanban-drop-placeholder').count(), 0);

    // An occupied same-column tail slot is authoritative even above old card bounds.
    await page.goto(`${origin}/?drag-tail&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();

    const tail = await page.getByTestId('kanban-card-3').boundingBox();

    assert.ok(tail);

    await pickUp(page, 1);
    await page.mouse.move(tail.x + 70, tail.y + tail.height + 24, { steps: 18 });

    const endSlot = page.locator('.kanban-drop-placeholder[data-drop-index="2"]');

    await endSlot.waitFor();
    await page.waitForTimeout(180);

    const endBounds = await endSlot.boundingBox();

    assert.ok(endBounds);

    await page.mouse.move(endBounds.x + 70, endBounds.y + 12, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
    );

    assert.deepEqual(
      await page
        .locator('[data-kanban-column-id="1"] .kanban-card')
        .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-kanban-task-id'))),
      ['2', '3', '1'],
    );

    // Removing a very tall card exposes more short rows than fixed overscan covers.
    await page.goto(`${origin}/?theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await page.addStyleTag({
      content:
        '.kanban-card { min-height:0!important;height:56px!important;overflow:hidden!important; } [data-kanban-task-id="1"] { height:1200px!important; }',
    });
    await page.waitForTimeout(200);

    const destination = await page
      .locator('[data-kanban-column-id="2"] .kanban-column-empty')
      .boundingBox();

    assert.ok(destination);

    await pickUp(page, 1);
    await page.mouse.move(destination.x + 50, destination.y + 50, { steps: 20 });
    await page.locator('.kanban-drop-placeholder[data-drop-column="Open"]').waitFor();
    await page.waitForTimeout(300);

    const coverage = await page
      .locator('[data-kanban-column-id="1"] .kanban-column-scroll')
      .evaluate((viewport) => {
        const edge = viewport.getBoundingClientRect().bottom;
        const cards = [...viewport.querySelectorAll<HTMLElement>('[data-kanban-task-id]')].filter(
          (card) => card.dataset.kanbanTaskId !== '1',
        );

        return {
          edge,
          bottom: Math.max(...cards.map((card) => card.getBoundingClientRect().bottom)),
          count: cards.length,
        };
      });

    assert.ok(
      coverage.bottom >= coverage.edge - 10,
      'Projected rows cover the viewport below a tall source',
    );

    assert.ok(coverage.count < 60);

    const exposed = await page.getByTestId('kanban-card-6').boundingBox();

    assert.ok(exposed);

    await page.mouse.move(exposed.x + 70, exposed.y + exposed.height - 8);
    await page
      .locator('.kanban-drop-placeholder[data-drop-column="Backlog"][data-drop-index="5"]')
      .waitFor();
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
    );

    assert.deepEqual(
      await page
        .locator('[data-kanban-column-id="1"] .kanban-card')
        .evaluateAll((cards) =>
          cards.slice(0, 6).map((card) => card.getAttribute('data-kanban-task-id')),
        ),
      ['2', '3', '4', '5', '6', '1'],
    );

    // A column's only card still has a visible, write-free original slot.
    await page.goto(`${origin}/?drag-only&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await pickUp(page, 1);
    await page.locator('.kanban-drop-placeholder[data-drop-column="Backlog"]').waitFor();
    await page.keyboard.press('Escape');
    await page.mouse.up();

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '0');

    // Leave a tall occupied slot and drop after the first visibly shifted destination card.
    await page.goto(`${origin}/?drag-preview&theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await page.addStyleTag({
      content:
        '.kanban-card { min-height:0!important;height:56px!important;overflow:hidden!important; } [data-kanban-task-id="1"] { height:400px!important; }',
    });
    await page.waitForTimeout(180);

    const populatedTarget = await page.getByTestId('kanban-card-10').boundingBox();

    assert.ok(populatedTarget);

    await pickUp(page, 1);
    await page.mouse.move(populatedTarget.x + 70, populatedTarget.y + 8);
    await page
      .locator('.kanban-drop-placeholder[data-drop-column="Open"][data-drop-index="0"]')
      .waitFor();
    await page.waitForTimeout(200);

    const shiftedFirst = await page.getByTestId('kanban-card-10').boundingBox();

    assert.ok(shiftedFirst);

    await page.mouse.move(shiftedFirst.x + 70, shiftedFirst.y + shiftedFirst.height - 8);
    await page
      .locator('.kanban-drop-placeholder[data-drop-column="Open"][data-drop-index="1"]')
      .waitFor();
    await page.waitForTimeout(220);

    assert.equal(
      await page.locator('.kanban-drop-placeholder').getAttribute('data-drop-index'),
      '1',
    );

    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
    );

    assert.deepEqual(
      await page
        .locator('[data-kanban-column-id="2"] .kanban-card')
        .evaluateAll((cards) =>
          cards.slice(0, 3).map((card) => card.getAttribute('data-kanban-task-id')),
        ),
      ['10', '1', '11'],
    );

    // Scrolled tall-source projection must not mount every invisible row between intervals.
    await page.goto(`${origin}/?theme=${theme}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByTestId('kanban-card-1').waitFor();
    await page.addStyleTag({
      content:
        '.kanban-card { min-height:0!important;height:56px!important;overflow:hidden!important; } [data-kanban-task-id="1"] { height:6000px!important; }',
    });
    await page.waitForTimeout(180);

    const pinnedSource = await page.getByTestId('kanban-card-1').elementHandle();
    const emptyTarget = await page
      .locator('[data-kanban-column-id="2"] .kanban-column-empty')
      .boundingBox();

    assert.ok(pinnedSource && emptyTarget);

    await pickUp(page, 1);
    await page.mouse.move(emptyTarget.x + 70, emptyTarget.y + 30);
    await page.locator('.kanban-drop-placeholder[data-drop-column="Open"]').waitFor();

    const sourceViewport = page.locator('[data-kanban-column-id="1"] .kanban-column-scroll');

    await sourceViewport.evaluate((element) => {
      element.scrollTop = 6000;
    });
    await page.waitForTimeout(400);

    assert.ok(
      await pinnedSource.evaluate((element) => element.isConnected),
      'Native drag source remains mounted across disjoint ranges',
    );

    const intervals = await sourceViewport.evaluate((element) => {
      const viewport = element.getBoundingClientRect();
      const cards = [...element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')];

      const visible = cards
        .filter((card) => card.dataset.kanbanTaskId !== '1')
        .map((card) => card.getBoundingClientRect())
        .filter((rect) => rect.bottom >= viewport.top && rect.top <= viewport.bottom);

      return {
        count: cards.length,
        top: Math.min(...visible.map((rect) => rect.top)),
        bottom: Math.max(...visible.map((rect) => rect.bottom)),
        viewportTop: viewport.top,
        viewportBottom: viewport.bottom,
      };
    });

    assert.ok(intervals.count <= 60, `Disjoint preview mounted ${intervals.count} cards`);

    assert.ok(
      intervals.top <= intervals.viewportTop + 10 &&
        intervals.bottom >= intervals.viewportBottom - 10,
      'Projected rows fill the scrolled viewport without rendering the intervening prefix',
    );

    await page.keyboard.press('Escape');
    await page.mouse.up();

    assert.equal(await page.getByLabel('Attempted moves', { exact: true }).textContent(), '0');

    await page.close();
  }

  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  await phone.route('**/*', (route: Route) =>
    route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: html })
      : route.continue(),
  );
  await phone.goto(`${origin}/?drag-preview&theme=dark`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await phone.getByTestId('kanban-card-1').waitFor();

  const third = await phone.getByTestId('kanban-card-3').boundingBox();

  assert.ok(third);

  await pickUp(phone, 1);
  await phone.mouse.move(third.x + 80, third.y + third.height - 8, { steps: 16 });
  await phone.locator('.kanban-drop-placeholder[data-drop-index="2"]').waitFor();
  await phone.mouse.up();
  await phone.waitForFunction(
    () =>
      document.querySelector<HTMLElement>('[aria-label="Completed moves"]')?.textContent === '1',
  );

  assert.equal(await phone.getByLabel('Attempted moves', { exact: true }).textContent(), '1');
  assert.ok((await phone.locator('[data-kanban-column-id="1"] .kanban-card').count()) < 60);

  await phone.close();
});

async function pickUp(page: Page, id: number) {
  const rect = await page.getByTestId(`kanban-card-${id}`).boundingBox();

  assert.ok(rect);

  await page.mouse.move(rect.x + 70, rect.y + 24);
  await page.mouse.down();
  await page.mouse.move(rect.x + 82, rect.y + 34, { steps: 4 });
}
