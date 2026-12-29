import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const { width, status, code } of [
  { width: 390, status: 503, code: 'billing_service_unavailable' },
  { width: 1280, status: 503, code: 'billing_service_unavailable' },
  { width: 390, status: 502, code: 'ai_region_unsupported' },
  { width: 1280, status: 502, code: 'ai_region_unsupported' },
]) {
  test(`kora exchange (${width}/${status}/${code})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/exchange-fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/koraPaging.tsx"></script></body></html>',
    );

    const conversation = {
      id: 1,
      title: 'Recovery fixture',
      workspaceId: 1,
      createdAt: '2026-09-26T00:00:00Z',
      updatedAt: '2026-09-26T00:00:00Z',
    };

    const message = (id: number, role: string, content: string, clientMessageId?: string) => ({
      id,
      role,
      content,
      clientMessageId,
      conversationId: 1,
      createdAt: '2026-09-26T00:00:00Z',
      actions: [],
    });

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    let posts = 0;
    let statusReads = 0;
    let clientMessageId = '';
    let completed = false;
    let malformedResult: ((pair: ReturnType<typeof result>) => unknown) | null = null;
    let holdCompleted = false;
    let releaseStatus!: (value?: void) => void;
    let statusStarted!: (value?: void) => void;
    const statusGate = new Promise((resolve) => {
      statusStarted = resolve;
    });
    let terminal = false;
    let savedBeforePost = false;

    const result = () => ({
      conversation,
      userMessage: message(1, 'user', 'One accepted prompt', clientMessageId),
      assistantMessage: message(2, 'assistant', 'Recovered exact answer', clientMessageId),
    });

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/ai/availability')
        return route.fulfill({ json: { available: true, reason: null, policyVersion: 'synthetic-test' } });

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname === '/api/v1/paging/capabilities')
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'ai-conversations',
              'ai-messages',
              'ai-exchanges',
              'ai-workspace-context',
              'ai-conversation-anchors',
              'ai-conversation-before-anchors',
              'ai-message-anchors',
              'ai-message-before-anchors',
            ],
          },
        });

      if (url.pathname.endsWith('/ai/workspace-context')) {
        assert.equal(url.searchParams.get('profile'), 'web-v1');
        assert.ok(url.searchParams.get('timeZoneId'));

        return route.fulfill({
          json: {
            workspaceId: 1,
            workspaceName: 'Fixture',
            profile: 'web-v1',
            collectionVersion: '1',
            activeTaskCount: 251,
            boards: [
              {
                id: 4,
                name: 'Authoritative board',
                columns: [{ id: 2, columnName: 'Backlog', position: 0 }],
              },
            ],
            tasks: [
              {
                id: 600,
                boardId: 4,
                title: 'Not loaded in UI',
                category: 'Backlog',
                colorKey: 'High',
                tags: '',
                positionKey: 1,
                dueAt: null,
                startAt: null,
                endAt: null,
                activityEntries: [],
              },
            ],
          },
        });
      }

      if (url.pathname.endsWith('/ai/conversations') && route.request().method() === 'GET')
        return route.fulfill({
          json: {
            items: [conversation, { ...conversation, id: 2, title: 'Another selected chat' }],
            nextCursor: null,
            collectionVersion: 'library',
            totalCount: 2,
          },
        });

      if (url.pathname.endsWith('/ai/conversations') && route.request().method() === 'POST')
        return route.fulfill({ json: { ...conversation, messages: [] } });

      if (url.pathname.endsWith('/messages/send')) {
        posts++;

        const body = route.request().postDataJSON();

        clientMessageId = body.clientMessageId;

        assert.ok(clientMessageId);
        assert.match(body.contextMessages[0].content, /Not loaded in UI/);
        assert.match(body.contextMessages[0].content, /250 additional active tasks were omitted/);
        assert.match(body.contextMessages[0].content, /Authoritative board; columns: Backlog/);

        savedBeforePost = await page.evaluate(
          (id) =>
            Object.entries(localStorage).some(
              ([key, value]) =>
                key.startsWith('kanban-tasker:kora-exchange:') &&
                JSON.parse(value).clientMessageId === id,
            ),
          clientMessageId,
        );

        // Accepted upstream, but the browser sees a dependency failure. Never resend this POST.
        return route.fulfill({ status, json: { code } });
      }

      if (url.pathname.endsWith('/messages/status')) {
        statusReads++;

        assert.equal(url.searchParams.get('clientMessageId'), clientMessageId);

        if (completed && holdCompleted) {
          statusStarted();
          await new Promise((resolve) => {
            releaseStatus = resolve;
          });
        }

        return route.fulfill({
          json: {
            state: completed ? 'completed' : terminal ? 'execution_unknown' : 'commit_pending',
            failureCode: '',
            retryAfterSeconds: completed || terminal ? null : 30,
            result: completed ? (malformedResult ? malformedResult(result()) : result()) : null,
          },
        });
      }

      if (url.pathname.endsWith('/ai/conversations/2/messages'))
        return route.fulfill({
          json: {
            items: [{ ...message(3, 'user', 'Other selected transcript'), conversationId: 2 }],
            nextCursor: null,
            collectionVersion: 'other-messages',
            totalCount: 1,
          },
        });

      if (url.pathname.endsWith('/messages'))
        return completed
          ? route.fulfill({ status: 503, json: { code: 'dependency_unavailable' } })
          : route.fulfill({
              json: {
                items: [result().assistantMessage, result().userMessage],
                nextCursor: null,
                collectionVersion: 'messages',
                totalCount: 2,
              },
            });

      assert.fail(`Unexpected request ${route.request().method()} ${url.pathname}`);
    });
    await page.goto(`${origin}/exchange-fixture`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page
      .getByRole('textbox', { name: 'Ask Kora' })
      .fill('One accepted prompt');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('Kora is finishing the saved request.', { exact: false }).waitFor();

    assert.equal(posts, 1);
    assert.equal(statusReads, 1);
    assert.equal(savedBeforePost, true);

    const stored = await page.evaluate(() =>
      Object.entries(localStorage).filter(([key]) =>
        key.startsWith('kanban-tasker:kora-exchange:'),
      ),
    );

    assert.equal(stored.length, 1);

    assert.equal(
      stored[0][1].includes('One accepted prompt'),
      false,
      'Recovery storage contains identity, not prompt content',
    );

    await page.reload();
    await page
      .getByText('A previous Kora request is waiting for confirmation.', { exact: false })
      .waitFor();

    assert.equal(statusReads, 1, 'Reload retains cooldown and does not poll early');

    await page.getByRole('button', { name: 'Switch fixture workspace', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Ask Kora' })
      .fill('Other workspace');
    await page.getByRole('button', { name: 'Send', exact: true }).waitFor();

    assert.equal(
      await page
        .getByText('A previous Kora request is waiting for confirmation.', { exact: false })
        .count(),
      0,
    );

    await page.getByRole('button', { name: 'Switch fixture workspace', exact: true }).click();
    await page
      .getByText('A previous Kora request is waiting for confirmation.', { exact: false })
      .waitFor();
    await page.clock.install();
    await page.clock.fastForward(31000);
    terminal = true;
    await page.getByRole('button', { name: 'Check request status', exact: true }).click();
    await page.getByText('This request needs review.', { exact: false }).waitFor();

    assert.equal(posts, 1, 'Uncertain execution never reposts the model request');

    completed = true;

    for (const invalid of [
      (pair: ReturnType<typeof result>) => ({
        ...pair,
        assistantMessage: { ...pair.assistantMessage, actions: null },
      }),
      (pair: ReturnType<typeof result>) => ({
        ...pair,
        assistantMessage: { ...pair.assistantMessage, conversationId: 999 },
      }),
      (pair: ReturnType<typeof result>) => ({
        ...pair,
        userMessage: { ...pair.userMessage, clientMessageId: 'another-request' },
      }),
      (pair: ReturnType<typeof result>) => ({
        ...pair,
        conversation: { ...pair.conversation, title: {} },
      }),
    ]) {
      malformedResult = invalid;
      await page.clock.fastForward(31000);
      await page.getByRole('button', { name: 'Check request status', exact: true }).click();
      await page.getByText('Could not confirm the saved request.', { exact: false }).waitFor();

      assert.equal(
        await page.evaluate(
          () =>
            Object.keys(localStorage).filter((key) =>
              key.startsWith('kanban-tasker:kora-exchange:'),
            ).length,
        ),
        1,
      );

      assert.equal(await page.getByText('Recovered exact answer', { exact: true }).count(), 0);

      assert.equal(
        posts,
        1,
        'An invalid completed receipt must not clear identity or replay the POST',
      );
    }

    malformedResult = null;
    await page.evaluate(() => {
      window.fixtureBillingRefreshFails = true;
    });
    await page.clock.fastForward(31000);
    await page.getByRole('button', { name: 'Check request status', exact: true }).click();
    await page.getByText('Recovered exact answer', { exact: true }).waitFor();
    await page
      .getByText('The request completed. Some details could not refresh;', { exact: false })
      .waitFor();

    assert.equal(posts, 1);
    assert.equal(statusReads, 7);

    assert.equal(
      await page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) => key.startsWith('kanban-tasker:kora-exchange:'))
            .length,
      ),
      0,
    );

    completed = false;
    terminal = false;
    await page.evaluate(() => {
      window.fixtureBillingRefreshFails = false;
    });
    await page
      .getByRole('textbox', { name: 'Ask Kora' })
      .fill('One accepted prompt');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('Kora is finishing the saved request.', { exact: false }).waitFor();
    completed = true;
    holdCompleted = true;
    await page.clock.fastForward(31000);
    await page.getByRole('button', { name: 'Check request status', exact: true }).click();
    await statusGate;

    try {
      if (width < 600) await page.getByRole('button', { name: 'Chats', exact: true }).click();

      await page
        .locator('.ai-conversation-list:visible')
        .getByText('Another selected chat', { exact: true })
        .click();
      await page.getByText('Other selected transcript', { exact: true }).waitFor();
    } finally {
      releaseStatus();
    }

    await page.waitForFunction(
      () =>
        !Object.keys(localStorage).some((key) => key.startsWith('kanban-tasker:kora-exchange:')),
    );

    assert.equal(await page.getByText('Other selected transcript', { exact: true }).count(), 1);

    assert.equal(
      await page.getByText('Recovered exact answer', { exact: true }).count(),
      0,
      'A held confirmed response cannot navigate over a newer chat selection',
    );

    assert.equal(posts, 2, 'Each explicit prompt is sent once, never replayed by status recovery');
    assert.deepEqual(errors, []);
  });
}

declare global {
  interface Window {
    fixtureBillingRefreshFails: boolean;
  }
}
