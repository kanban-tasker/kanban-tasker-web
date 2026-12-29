import type { ViteDevServer } from 'vite';

import assert from 'node:assert/strict';
import { test, type Browser, type BrowserContext, type Route } from '../../support/playwright';

test('strict board overlay retains geometry while a move is held @scale', async ({
  browser,
  vite,
  origin,
}) => {
  test.setTimeout(900_000);
  await checkOverlay({ browser, vite, origin, held: true, moveLimit: 50 });
});

test('strict board overlay stays bounded across 25 acknowledged moves @scale', async ({
  browser,
  vite,
  origin,
}) => {
  test.setTimeout(900_000);
  await checkOverlay({ browser, vite, origin, held: false, moveLimit: 25 });
});

async function checkOverlay({
  browser,
  vite,
  origin,
  held,
  moveLimit,
}: {
  browser: Browser;
  vite: ViteDevServer;
  origin: string;
  held: boolean;
  moveLimit: number;
}) {
  const strict = true;
  const overflow = true;
  const large = process.env.KANBAN_OVERLAY_LARGE === '1';
  const slowCpu = process.env.KANBAN_OVERLAY_SLOW_CPU === '1';

  const html = await vite.transformIndexHtml(
    '/fixture',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/boardPaging.tsx"></script></body></html>',
  );

  const names = ['Open', 'Done', 'Review', 'Closed', 'Backlog'];

  const card = (id: number, category: string) => ({
    id,
    boardId: 22,
    title: `Card ${id}`,
    category,
    positionKey: id,
    colorKey: 'None',
    descriptionPreview: '',
    tags: '',
    isArchived: false,
    stepCount: 0,
    completedStepCount: 0,
    attachmentCount: 0,
    stepPreview: [],
  });

  const context = await browser.newContext({ viewport: { width: 1920, height: 1000 } });

  await context.addInitScript((value) => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
  }, origin);

  let location = 0;
  let version = 1;
  let reads = 0;
  let writes = 0;
  let capabilities = 0;
  let releaseMove!: (value?: void) => void;
  const heldMove = new Promise((resolve) => {
    releaseMove = resolve;
  });

  await context.route('**/*', async (route: Route) => {
    const url = new URL(route.request().url());

    if (url.origin !== origin) return route.abort();

    if (route.request().resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html });

    if (!url.pathname.startsWith('/api/')) return route.continue();

    if (url.pathname.endsWith('/capabilities')) {
      capabilities++;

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
          ],
        },
      });
    }

    if (route.request().method() === 'GET' && url.pathname.endsWith('/tasks/1'))
      return route.fulfill({
        json: { ...card(1, names[location]), description: '', steps: [], attachments: [] },
      });

    if (route.request().method() === 'POST') {
      writes++;

      const request = route.request().postDataJSON();

      assert.equal(request.collectionVersion, String(version));

      location = request.effectiveColumnId - 1;
      version++;

      if (held && writes === 1) await heldMove;
      else await new Promise((resolve) => setTimeout(resolve, 30));

      return route.fulfill({ json: { task: card(1, names[location]), affectedTasks: [] } });
    }

    reads++;

    const id = Number(url.searchParams.get('effectiveColumnId')) - 1;
    const items = [card(10 + id, names[id])];

    if (id === location) items.push(card(1, names[id]));

    if (large)
      for (let row = 1; items.length < 50; row++)
        items.push(card(1_000 + id * 200 + row, names[id]));

    return route.fulfill({
      json: {
        items,
        nextCursor: large ? `owned-${id}-${version}` : null,
        collectionVersion: String(version),
        totalCount: large ? 200 + (id === location ? 1 : 0) : items.length,
      },
    });
  });

  const page = await context.newPage();
  const errors: string[] = [];

  if (slowCpu) {
    const session = await context.newCDPSession(page);

    await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  }

  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/fixture?strict&five-columns&local-move-errors', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page
    .getByTestId('kanban-card-1')
    .waitFor()
    .catch(async (error) => {
      console.log(await page.locator('body').innerText());

      throw error;
    });
  await page.waitForFunction(
    () =>
      document
        .querySelector<HTMLElement>('[data-testid="kanban-board"]')
        ?.getAttribute('aria-busy') === 'false',
  );
  await page.evaluate(() => {
    window.overlaySamples = [];
    window.overlayFrames = [];
    window.nativeDragEvents = [];
    window.overflowFrames = [];

    const geometry = () =>
      Object.fromEntries(
        ['.board-canvas', '.kanban-board', 'body'].map((selector) => {
          const element = document.querySelector<HTMLElement>(selector);
          const rect = element!.getBoundingClientRect();

          return [
            selector,
            { width: rect.width, client: element!.clientWidth, scroll: element!.scrollWidth },
          ];
        }),
      );

    window.idleGeometry = geometry();
    document.addEventListener('dragstart', (event) =>
      window.nativeDragEvents.push({
        trusted: event.isTrusted,
        defaultPrevented: event.defaultPrevented,
        text: event.dataTransfer?.getData('text/plain'),
        types: [...(event.dataTransfer?.types ?? [])],
        tag: (event.target as Element | null)?.tagName,
      }),
    );

    const sample = (phase: string) => {
      const overlay = document.querySelector<HTMLElement>('.kanban-drag-overlay');
      const measured = geometry();

      if (
        Object.keys(measured).some(
          (key) =>
            measured[key].scroll > window.idleGeometry[key].scroll + 1 ||
            measured[key].client < window.idleGeometry[key].client - 1,
        )
      ) {
        window.overflowFrames.push({
          phase,
          measured,
          populated: !!overlay?.textContent.trim(),
          style: overlay?.getAttribute('style'),
          dragging: overlay?.hasAttribute('data-dnd-dragging'),
        });
      }

      if (!overlay?.textContent.trim()) return;

      const style = getComputedStyle(overlay);
      const rect = overlay.getBoundingClientRect();
      const positioned = overlay.hasAttribute('data-dnd-dragging');
      const shown =
        style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;

      const entry = {
        phase,
        shown,
        positioned,
        position: style.position,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        text: overlay.textContent.slice(0, 50),
      };

      if (shown && (!positioned || style.position !== 'fixed')) window.overlaySamples.push(entry);

      if (phase === 'frame') window.overlayFrames.push(entry);
    };

    new MutationObserver(() => sample('mutation')).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });

    const frame = () => {
      sample('frame');
      window.overlayFrameId = requestAnimationFrame(frame);
    };

    window.overlayFrameId = requestAnimationFrame(frame);
  });

  for (let index = 1; index <= (held ? 1 : moveLimit); index++) {
    const destination = index % 5;
    const source = await page.getByTestId('kanban-card-1').boundingBox();
    const target = await page.getByTestId(`kanban-card-${10 + destination}`).boundingBox();

    await page.mouse.move(source!.x + source!.width / 2, source!.y + 38);
    await page.mouse.down();
    await page.mouse.move(source!.x + source!.width / 2 + 5, source!.y + 43, { steps: 4 });
    await page.waitForTimeout(30);
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height * 0.8, {
      steps: 15,
    });
    await page.waitForTimeout(40);
    await page.mouse.up();

    if (held) {
      await page.waitForFunction(
        () =>
          document
            .querySelector<HTMLElement>('[data-testid="kanban-board"]')
            ?.getAttribute('aria-busy') === 'true',
      );

      const movedTitle = page.getByTestId('kanban-card-1').locator('.kt-card-title');
      const bounds = await movedTitle.boundingBox();
      const selectionTarget = await page.getByTestId('kanban-card-12').boundingBox();

      await page.mouse.move(bounds!.x + 3, bounds!.y + bounds!.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        selectionTarget!.x + selectionTarget!.width * 0.7,
        selectionTarget!.y + 30,
        { steps: 20 },
      );
      await page.mouse.up();
      await page.waitForTimeout(40);

      const selection = await page.evaluate(() => ({
        text: getSelection()?.toString(),
        nativeDragEvents: window.nativeDragEvents,
        activeOverlay: document
          .querySelector<HTMLElement>('.kanban-drag-overlay')
          ?.textContent.trim(),
        busy: document
          .querySelector<HTMLElement>('[data-testid="kanban-board"]')
          ?.getAttribute('aria-busy'),
      }));

      assert.ok(
        selection.text!.includes('Card 1') && selection.text!.includes('Review'),
        'A saving-disabled activator permits ordinary browser text selection across cards/header',
      );

      assert.equal(selection.activeOverlay, '');
      assert.deepEqual(selection.nativeDragEvents, []);

      console.log(JSON.stringify({ heldSecondAttempt: selection, writes, reads }));
      // A subsequent gesture begins over the already selected card text.
      await page.mouse.move(bounds!.x + 14, bounds!.y + bounds!.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(80);
      await page.mouse.move(1820, bounds!.y + 150, { steps: 30 });
      await page.waitForTimeout(80);
      await page.mouse.up();

      const native = await page.evaluate(() => ({
        text: getSelection()?.toString(),
        nativeDragEvents: window.nativeDragEvents,
        activeOverlay: document
          .querySelector<HTMLElement>('.kanban-drag-overlay')
          ?.textContent.trim(),
      }));

      assert.equal(native.nativeDragEvents.length, 1);
      assert.equal(native.nativeDragEvents[0].trusted, true);

      assert.equal(
        native.nativeDragEvents[0].defaultPrevented,
        true,
        'Card text cannot start a separate native browser drag preview',
      );

      assert.ok(
        native.nativeDragEvents[0].types.includes('text/plain') &&
          native.nativeDragEvents[0].types.includes('text/html'),
      );

      assert.equal(native.activeOverlay, '', 'Native text drag is not a dnd-kit card overlay');

      console.log(JSON.stringify({ heldSelectedTextAttempt: native, writes, reads }));

      assert.equal(writes, 1, 'Second pointer gestures must not issue another write while saving');

      await page.evaluate(() => getSelection()?.removeAllRanges());

      const movedCard = page.getByTestId('kanban-card-1');

      await movedCard.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.openedTaskCount === 1);

      assert.equal(
        await page.evaluate(() => window.lastOpenedTask),
        1,
        'Saving card keyboard-open remains available',
      );

      await movedCard.click();
      await page.waitForFunction(() => window.openedTaskCount === 2);

      assert.equal(writes, 1, 'Saving card pointer-open does not create another move');

      releaseMove();
    }

    await page.waitForFunction((count: number) => window.acceptedMoveCount === count, index);
    await page.waitForFunction(
      () =>
        document
          .querySelector<HTMLElement>('[data-testid="kanban-board"]')
          ?.getAttribute('aria-busy') === 'false',
    );
    await page.waitForFunction(
      (name) =>
        document.querySelector<HTMLElement>(
          `[data-testid="kanban-column-${name}"] [data-testid="kanban-card-1"]`,
        ),
      names[destination],
    );

    assert.equal(
      await page
        .getByTestId(`kanban-column-${names[destination]}`)
        .getByTestId('kanban-card-1')
        .count(),
      1,
    );

    await page.waitForTimeout(35);
  }

  const samples = await page.evaluate(() => ({
    flow: window.overlaySamples,
    frames: window.overlayFrames.length,
    paintedFlow: window.overlaySamples.filter(
      (value: { phase: string }) => value.phase === 'frame',
    ),
  }));

  assert.deepEqual(errors, []);
  assert.equal(writes, held ? 1 : moveLimit);

  assert.equal(
    reads,
    held ? 5 : moveLimit + 4,
    'Initial five-column load plus one authorized read per subsequent move',
  );

  assert.equal(capabilities, 1);
  assert.ok(samples.frames > 0, 'Observe real populated drag-overlay frames');

  if (overflow) {
    const geometry = await page.evaluate(() => ({
      baseline: window.idleGeometry,
      count: window.overflowFrames.length,
      samples: window.overflowFrames.slice(0, 8),
    }));

    console.log(JSON.stringify({ overflow: geometry }));

    assert.equal(geometry.count, 0, 'Drag overlay must not widen the board or shrink its viewport');
  }

  assert.deepEqual(samples.flow, [], 'A populated overlay must not appear in normal document flow');

  if (held) {
    // The HTML drag guard must not intercept dnd-kit's keyboard sensor.
    await page.getByTestId('kanban-card-1').focus();
    await page.keyboard.press('Space');
    await page.waitForFunction(() =>
      document
        .querySelector<HTMLElement>('.kanban-drag-overlay')
        ?.hasAttribute('data-dnd-dragging'),
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector<HTMLElement>('.kanban-drag-overlay')?.textContent.trim(),
    );

    assert.equal(writes, 1, 'Keyboard drag cancellation does not create a mutation');

    assert.equal(
      await page.getByTestId('kanban-column-Done').getByTestId('kanban-card-1').count(),
      1,
    );
  }

  console.log(JSON.stringify({ strict, large: large, writes, reads, capabilities, ...samples }));

  if (held) {
    const priorCounts = { writes, reads, capabilities };

    for (const width of [1920, 390]) await checkCardFocusLifecycle(context, origin, width);

    assert.deepEqual(
      { writes, reads, capabilities },
      priorCounts,
      'Pure card lifecycle fixture does not call APIs',
    );
  }

  await context.close();

  async function checkCardFocusLifecycle(context: BrowserContext, origin: string, width: number) {
    const page = await context.newPage();

    await page.setViewportSize({ width, height: 1000 });

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));

    try {
      await page.goto(origin + '/fixture?card-focus', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      const card = page.locator('[data-testid="kanban-card-1"]:not([data-dnd-placeholder])');

      await card.waitFor();
      await card.focus();
      await card.evaluate((element) => {
        window.cardFocusOriginal = element;
      });

      const read = () =>
        card.evaluate((element: Element | null) => ({
          sameNode: element === window.cardFocusOriginal,
          connected: window.cardFocusOriginal.isConnected,
          focused: document.activeElement === element,
          ariaDisabled: element!.getAttribute('aria-disabled'),
          opens: window.cardFocusOpens ?? 0,
          dragStarts: window.cardFocusDragStarts ?? 0,
          instructions: document
            .getElementById(element!.getAttribute('aria-describedby')!)
            ?.textContent.trim(),
        }));

      const toggle = async (disabled: boolean) => {
        const before = await page.evaluate(() => window.cardFocusCommits);

        await page.evaluate((value) => window.setCardFocusDisabled(value), disabled);
        await page.waitForFunction(
          (previous: number) => window.cardFocusCommits > previous,
          before,
        );
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(resolve));
            }),
        );

        const facts = await read();

        assert.ok(
          facts.sameNode && facts.connected && facts.focused,
          'Drag-disabled toggle retains real card DOM/focus without repair',
        );

        assert.notEqual(facts.ariaDisabled, 'true', 'Separate open action is not aria-disabled');
      };

      const settleDrag = async () => {
        await page.keyboard.press('Escape');
        await page.waitForFunction(
          () =>
            !document.querySelector<HTMLElement>(
              '[data-dnd-dragging="true"], [data-dnd-placeholder]',
            ),
        );
      };

      const pointerDrag = async () => {
        const box = await card.locator('.kt-card-title').boundingBox();

        await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await page.mouse.down();
        await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 80, {
          steps: 12,
        });
        await page.mouse.up();
      };

      await toggle(true);
      await page.keyboard.press('Enter');

      assert.equal((await read()).opens, 1, 'Disabled drag retains Enter opening');

      assert.equal(
        (await read()).instructions,
        'Press Enter or Space to open.',
        'Disabled drag does not advertise pickup',
      );

      await page.keyboard.press('Space');

      assert.equal((await read()).opens, 2, 'Disabled drag retains Space opening');

      const child = card.getByRole('checkbox', { name: 'Keyboard child step', exact: true });

      await child.focus();
      await page.keyboard.press('Space');
      await page.waitForFunction(() => window.cardFocusStepToggles === 1);
      await page.keyboard.press('Enter');

      assert.equal((await read()).opens, 2, 'Disabled descendant keys cannot open the card');
      assert.equal((await read()).dragStarts, 0, 'Disabled descendant keys cannot drag the card');

      await card.focus();
      await pointerDrag();

      assert.equal((await read()).dragStarts, 0, 'Disabled pointer cannot start dragging');

      await toggle(false);
      await page.keyboard.press('Enter');

      assert.equal((await read()).opens, 3, 'Enabled Enter opens the card');
      assert.equal((await read()).dragStarts, 0, 'Enabled Enter cannot start a drag');

      assert.equal(
        await page.locator('[data-dnd-dragging="true"], [data-dnd-placeholder]').count(),
        0,
      );

      assert.match(
        (await read()).instructions!,
        /Press Enter to open.*Press Space to pick up.*Escape to cancel/,
      );

      const session = await context.newCDPSession(page);
      const { root } = await session.send('DOM.getDocument');

      const { nodeId } = await session.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '[data-testid="kanban-card-1"]',
      });

      const { nodes } = await session.send('Accessibility.getPartialAXTree', {
        nodeId,
        fetchRelatives: false,
      });

      assert.match(
        nodes[0].description!.value,
        /Press Enter to open.*Press Space to pick up.*Escape to cancel/,
      );

      assert.ok(
        !nodes[0].name!.value.includes('Press Enter'),
        'Instructions remain a description, not duplicate accessible-name content',
      );

      await session.detach();
      await child.focus();
      await page.keyboard.press('Space');
      await page.waitForFunction(() => window.cardFocusStepToggles === 2);
      await page.keyboard.press('Enter');

      assert.equal((await read()).opens, 3, 'Enabled descendant keys cannot open the card');
      assert.equal((await read()).dragStarts, 0, 'Enabled descendant keys cannot drag the card');

      await card.focus();
      await page.keyboard.press('Space');
      await page.waitForFunction(
        () =>
          !!document.querySelector<HTMLElement>(
            '[data-testid="kanban-card-1"][data-dnd-dragging="true"]',
          ),
      );

      assert.equal((await read()).dragStarts, 1, 'Enabled Space retains keyboard drag');

      const pickedUp = await card.boundingBox();

      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(
        (y: number) =>
          document
            .querySelector<HTMLElement>(
              '[data-testid="kanban-card-1"]:not([data-dnd-placeholder])',
            )!
            .getBoundingClientRect().y > y,
        pickedUp!.y,
      );

      assert.equal((await read()).opens, 3, 'Keyboard movement does not open the editor');

      await settleDrag();
      await card.focus();
      await page.keyboard.press('Space');
      await page.waitForFunction(
        () =>
          !!document.querySelector<HTMLElement>(
            '[data-testid="kanban-card-1"][data-dnd-dragging="true"]',
          ),
      );
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLElement>(
            '[data-dnd-dragging="true"], [data-dnd-placeholder]',
          ),
      );

      assert.equal(
        (await read()).opens,
        3,
        'Enter ending a keyboard drag cannot also open the editor',
      );

      await card.locator('.kt-card-title').click();

      assert.equal((await read()).opens, 4, 'Enabled click opens after keyboard cancellation');

      await pointerDrag();

      assert.equal((await read()).dragStarts, 3, 'Enabled pointer remains independently draggable');

      await settleDrag();

      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

declare global {
  interface Window {
    overlaySamples: {
      phase: string;
      shown: boolean;
      positioned: boolean;
      position: string;
      left: number;
      top: number;
      width: number;
      height: number;
      text: string;
    }[];
    overlayFrames: {
      phase: string;
      shown: boolean;
      positioned: boolean;
      position: string;
      left: number;
      top: number;
      width: number;
      height: number;
      text: string;
    }[];
    nativeDragEvents: {
      trusted: boolean;
      defaultPrevented: boolean;
      text: string | undefined;
      types: string[];
      tag: string | undefined;
    }[];
    overflowFrames: {
      phase: string;
      measured: { [k: string]: { width: number; client: number; scroll: number } };
      populated: boolean;
      style: string | null | undefined;
      dragging: boolean | undefined;
    }[];
    idleGeometry: { [k: string]: { width: number; client: number; scroll: number } };
    overlayFrameId: number;
  }
}

declare global {
  interface Window {
    cardFocusOriginal: SVGElement | HTMLElement;
  }
}
