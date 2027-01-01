import assert from 'node:assert/strict';
import { test, type Locator, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`kora history window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    // Actual component and HTTP adapter; synthetic isolated data, no account or AI provider.
    const size = 1000;
    const identityBase = 2_147_484_000;

    const capabilities = [
      'ai-conversations',
      'ai-messages',
      'ai-conversation-anchors',
      'ai-conversation-before-anchors',
      'ai-message-anchors',
      'ai-message-before-anchors',
    ];

    const html = await vite.transformIndexHtml(
      '/fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/koraPaging.tsx"></script></body></html>',
    );

    const date = '2026-10-04T00:00:00Z';

    const chats = Array.from({ length: size }, (_, index) => ({
      id: identityBase + size - index,
      title: `Synthetic chat ${size - index}`,
      workspaceId: 1,
      createdAt: date,
      updatedAt: date,
      lastMessageAt: date,
    }));

    const messages = Array.from({ length: size }, (_, index) => ({
      id: identityBase + size - index,
      conversationId: chats.at(-1)!.id,
      role: 'user',
      content: `Saved message ${size - index}`,
      createdAt: date,
      actions: [],
    }));

    function readPage(rows: { id: number }[], query: URLSearchParams, kind: string) {
      assert.equal(query.get('pageSize'), '50');

      const anchor = query.get(`anchor${kind}Id`);
      const before = query.get(`before${kind}Id`);

      assert.ok(!(anchor && before));

      const seek = anchor ?? before;
      const position = seek ? rows.findIndex((row: { id: number }) => row.id === Number(seek)) : 0;

      assert.ok(position >= 0, 'All seeks use an actual retained identity');

      let start = anchor ? position : 0;
      let end = Math.min(start + 50, rows.length);
      let nextCursor!: string | null;

      if (before) {
        end = position;
        start = Math.max(0, end - 50);
        nextCursor = start > 0 ? `reverse-${start}` : null;
      } else {
        if (query.has('cursor')) start = Number(query.get('cursor')!.replace('forward-', ''));

        end = Math.min(start + 50, rows.length);
        nextCursor = end < rows.length ? `forward-${end}` : null;
      }

      return {
        items: rows.slice(start, end),
        collectionVersion: 'history-v1',
        totalCount: rows.length,
        nextCursor,
        isAnchoredWindow: Boolean(seek),
      };
    }

    async function scrollEdge(container: Locator, end: boolean) {
      await container.evaluate((element, atEnd) => {
        element.scrollTop = atEnd ? element.scrollHeight : 0;
      }, end);
    }

    async function visibleBookmark(container: Locator, attribute: string) {
      return container.evaluate((element, name) => {
        const viewport = element.getBoundingClientRect();
        const row = Array.from(element.querySelectorAll<HTMLElement>(`[${name}]`)).find(
          (item) => item.getBoundingClientRect().bottom > viewport.top,
        );

        return row
          ? { id: row.getAttribute(name), offset: row.getBoundingClientRect().top - viewport.top }
          : null;
      }, attribute);
    }

    async function assertBookmark(
      container: Locator,
      attribute: string,
      bookmark: { id: string | null; offset: number } | null,
    ) {
      const row = container.locator(`[${attribute}="${bookmark!.id}"]`);

      assert.equal(await row.count(), 1, 'The actual visible row survives eviction');

      const offset = await row.evaluate(
        (element) =>
          element.getBoundingClientRect().top - element.parentElement!.getBoundingClientRect().top,
      );

      const viewport = await container.evaluate((element) => ({
        top: element.scrollTop,
        height: element.clientHeight,
        fullHeight: element.scrollHeight,
        first: element.firstElementChild?.getAttribute('data-conversation-id'),
        last: element.lastElementChild?.getAttribute('data-conversation-id'),
      }));

      assert.ok(
        Math.abs(offset - bookmark!.offset) < 2,
        `Pixel anchor ${bookmark!.id} changed from ${bookmark!.offset} to ${offset}; ${JSON.stringify(viewport)}`,
      );
    }

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    const reads = { chats: 0, messages: 0, writes: 0 };
    const errors: string[] = [];

    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/v1/ai/availability')
        return route.fulfill({ json: { available: true, reason: null, policyVersion: 'synthetic-test' } });

      if (url.origin !== origin) return route.abort();

      if (request.resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (request.method() !== 'GET') {
        reads.writes++;

        return route.fulfill({ status: 405, json: {} });
      }

      if (url.pathname === '/api/v1/paging/capabilities')
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: capabilities,
          },
        });

      if (url.pathname.endsWith('/ai/conversations')) {
        reads.chats++;

        return route.fulfill({ json: readPage(chats, url.searchParams, 'Conversation') });
      }

      if (url.pathname.endsWith(`/ai/conversations/${chats.at(-1)!.id}/messages`)) {
        reads.messages++;

        return route.fulfill({ json: readPage(messages, url.searchParams, 'Message') });
      }

      return route.fulfill({ status: 404, json: {} });
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/fixture?theme=${width < 600 ? 'dark' : 'light'}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    if (width < 600) {
      await page.getByRole('button', { name: 'Chats', exact: true }).click();
      await page.waitForFunction(() => {
        const panel = document.querySelector<HTMLElement>(
          '.ai-mobile-chats-drawer .MuiDrawer-paper',
        );

        return panel && getComputedStyle(panel).transform === 'none';
      });
    }

    const history = page.locator('.ai-conversation-list:visible');

    await history.getByText('Synthetic chat 1000', { exact: true }).waitFor();

    for (let loaded = 50; loaded < size; loaded += 50) {
      await scrollEdge(history, true);

      const bookmark = await visibleBookmark(history, 'data-conversation-id');

      await page
        .getByRole('button', { name: 'Load more chats', exact: true })
        .filter({ visible: true })
        .click();
      await history.getByText(`Synthetic chat ${size - loaded - 49}`, { exact: true }).waitFor();

      assert.ok((await history.locator('.ai-conversation-row').count()) <= 300);

      await assertBookmark(history, 'data-conversation-id', bookmark);
    }

    assert.equal(reads.chats, 20, 'One request per explicit forward page, no full-history drain');

    await history.getByText('Synthetic chat 1', { exact: true }).click();

    const transcript = page.locator('.ai-chat-log');

    await transcript.getByText('Saved message 1000', { exact: true }).waitFor();
    await transcript.focus();
    assert.equal(await transcript.evaluate(element => element === document.activeElement), true);
    await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelector('.ai-chat-log')?.scrollTop === 0,
      undefined, { timeout: 5_000 });

    for (let loaded = 50; loaded < size; loaded += 50) {
      await scrollEdge(transcript, false);

      const bookmark = await visibleBookmark(transcript, 'data-message-id');

      await page.getByRole('button', { name: 'Load older messages', exact: true }).click();
      await transcript.getByText(`Saved message ${size - loaded - 49}`, { exact: true }).waitFor();

      assert.ok((await transcript.locator('[data-message-id]').count()) <= 300);

      await assertBookmark(transcript, 'data-message-id', bookmark);
    }

    assert.equal(reads.messages, 20);

    for (let newest = 300; newest < size; newest += 50) {
      await scrollEdge(transcript, true);

      const bookmark = await visibleBookmark(transcript, 'data-message-id');

      await page.getByRole('button', { name: 'Load newer messages', exact: true }).click();
      await transcript.getByText(`Saved message ${newest + 50}`, { exact: true }).waitFor();

      assert.ok((await transcript.locator('[data-message-id]').count()) <= 300);

      await assertBookmark(transcript, 'data-message-id', bookmark);
    }

    assert.equal(
      await page.getByRole('button', { name: 'Load newer messages', exact: true }).count(),
      0,
    );

    if (width < 600) await page.getByRole('button', { name: 'Chats', exact: true }).click();

    for (let newest = 300; newest < size; newest += 50) {
      await scrollEdge(history, false);

      const bookmark = await visibleBookmark(history, 'data-conversation-id');

      await page
        .getByRole('button', { name: 'Load newer chats', exact: true })
        .filter({ visible: true })
        .click();
      await history.getByText(`Synthetic chat ${newest + 50}`, { exact: true }).waitFor();

      assert.ok((await history.locator('.ai-conversation-row').count()) <= 300);

      await assertBookmark(history, 'data-conversation-id', bookmark);
    }

    assert.equal(reads.chats, 34);
    assert.equal(reads.messages, 34);
    assert.equal(reads.writes, 0);
    assert.deepEqual(errors, []);

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );
  });
}
