import type { AiConversationActionDto } from '../../../src/models/kanban';

import assert from 'node:assert/strict';
import { test, expect, type Route } from '../../support/playwright';

for (const [width, mode, theme] of [
  [390, 'modern', 'dark'],
  [320, 'modern', 'light'],
  [1280, 'modern', 'dark'],
  [390, 'legacy', 'dark'],
  [390, 'missing', 'dark'],
  [390, 'unavailable', 'dark'],
] as const) {
  test(`kora actions (${width} / ${mode} / ${theme})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/koraActions.tsx"></script></body></html>',
    );

    const action = (id: number, status = 'pending') => ({
      id,
      conversationMessageId: id,
      name: 'update_task',
      description: `Saved action ${id}`,
      arguments: {},
      status,
      isAutoApplied: true,
      createdAt: '2026-09-27T00:00:00Z',
    });

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((value) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
    }, origin);

    const calls: string[] = [];
    const posts: number[] = [];
    let empty = false;
    let applied = false;
    let denied = false;
    let stale = false;
    let overlap = true;
    let unknown = false;
    let release!: (value?: void) => void;
    let started!: (value?: void) => void;
    let hold = false;

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/ai/availability')
        return route.fulfill({ json: { available: true, reason: null, policyVersion: 'synthetic-test' } });

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      calls.push(url.pathname + url.search);

      if (url.pathname.endsWith('/capabilities')) {
        if (mode === 'legacy') return route.fulfill({ status: 404, json: {} });

        if (mode === 'unavailable')
          return route.fulfill({
            status: 503,
            json: { detail: 'Capability service unavailable' },
          });

        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections:
              mode === 'missing'
                ? []
                : [
                    'ai-pending-actions',
                    'ai-pending-action-anchors',
                    'ai-pending-action-before-anchors',
                  ],
          },
        });
      }

      if (url.pathname.endsWith('/execute')) {
        const id = Number(url.pathname.match(/actions\/(\d+)/)![1]);

        posts.push(id);

        if (id === 4) {
          unknown = true;

          return route.abort();
        }

        if (hold) {
          started();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        applied = true;

        return route.fulfill({
          json: {
            action: action(id, 'applied'),
            result: { success: true, content: 'Saved operation confirmed' },
          },
        });
      }

      if (url.pathname.endsWith('/pending-actions')) {
        assert.equal(url.searchParams.get('status'), 'recoverable');
        assert.equal(url.searchParams.get('autoAppliedOnly'), 'true');

        if (empty) return route.fulfill({ json: { items: [], nextCursor: null, totalCount: 0, collectionVersion: 'empty' } });

        if (denied) return route.fulfill({ status: 403, json: { detail: 'Access removed' } });

        if (stale)
          return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

        const continuation = url.searchParams.has('cursor');
        const before = url.searchParams.has('beforeActionId');
        const anchor = Number(url.searchParams.get('anchorActionId'));
        const prefix = [action(1), action(2, 'executing'), action(3, 'execution_unknown')].filter(
          (item) => !(applied && item.id === 1),
        );
        const tail = action(4, unknown ? 'execution_unknown' : 'pending');

        return route.fulfill({
          json: {
            items: continuation
              ? overlap
                ? [action(2, 'executing'), tail]
                : [tail]
              : anchor === 4
                ? [tail]
                : prefix,
            nextCursor: before || anchor === 4 || continuation ? null : 'next',
            collectionVersion: applied ? 'v2' : 'v1',
            totalCount: continuation ? null : applied ? 3 : 4,
            isAnchoredWindow: before || anchor > 0,
          },
        });
      }

      throw new Error(`Unexpected request ${url.pathname}`);
    });

    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}?theme=${theme}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForFunction(
      () => typeof window.actionFixture?.formatPersistedContent === 'function',
    );

    const formatted = await page.evaluate(() => {
      const format = (message: {
        role: string;
        content: string;
        actions: Partial<AiConversationActionDto>[];
      }) =>
        window.actionFixture.formatPersistedContent({
          id: 1,
          conversationId: 1,
          createdAt: '2026-10-01T00:00:00Z',
          ...message,
          actions: message.actions.map((action) => ({
            id: 1,
            conversationMessageId: 1,
            name: 'create_task',
            arguments: {},
            status: 'pending',
            isAutoApplied: false,
            createdAt: '2026-10-01T00:00:00Z',
            ...action,
          })),
        });

      const message = {
        role: 'assistant',
        content: 'Proposed action for review—not applied:',
        actions: [],
      };

      const result = (status: string, resultContent: string | null, isAutoApplied = true) =>
        format({
          ...message,
          actions: [{ name: 'create_task', status, resultContent, isAutoApplied }],
        });

      return {
        applied: result('applied', 'Created synthetic task.'),
        failed: result('failed', 'Task creation failed.'),
        pending: result('pending', 'Not an execution result.'),
        unknown: result('execution_unknown', 'Not a confirmed result.'),
        manual: result('applied', 'Manual action result.', false),
        noResult: result('applied', null),
        read: format({
          ...message,
          actions: [
            { name: 'search_tasks', status: 'applied', resultContent: 'Found synthetic task.' },
          ],
        }),
        mixed: format({
          ...message,
          actions: [
            { name: 'search_tasks', status: 'applied', resultContent: 'Found synthetic task.' },
            {
              name: 'create_task',
              status: 'failed',
              resultContent: 'Task creation failed.',
              isAutoApplied: true,
            },
          ],
        }),
        user: format({ ...message, role: 'user', content: 'Unchanged user text' }),
      };
    });

    assert.deepEqual(
      formatted,
      {
        applied: 'Created synthetic task.',
        failed: 'Task creation failed.',
        pending: 'Proposed action for review—not applied:',
        unknown: 'Proposed action for review—not applied:',
        manual: 'Proposed action for review—not applied:',
        noResult: 'Proposed action for review—not applied:',
        read: 'Found synthetic task.',
        mixed: 'Found synthetic task.\n\nTask creation failed.',
        user: 'Unchanged user text',
      },
      'Recorded terminal automatic outcomes must supersede stale proposal text without claiming pending execution',
    );

    await expect(page.getByRole('button', { name: 'Review', exact: true })).toBeVisible();
    await expect(page.getByText('Saved action 1', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Resume/ })).toHaveCount(0);
    await page.screenshot({ path: `artifacts/kora-notice-${width}-${mode}-${theme}.png` });
    await page.getByRole('button', { name: 'Review', exact: true }).click();

    if (mode === 'legacy' || mode === 'missing' || mode === 'unavailable') {
      await page.getByText(/not available on this server|Capability service unavailable/).waitFor();

      assert.equal(
        calls.some((path) => /\/conversations\/7$/.test(path)),
        false,
      );

      assert.deepEqual(posts, [], 'Unsupported recovery must not execute saved tools');

      return;
    }

    await page.getByText('3 of 4 unfinished actions shown').waitFor();

    assert.deepEqual(posts, [], 'Queue read never executes saved tools');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `artifacts/kora-review-${width}-${theme}.png` });

    assert.equal(
      await page.getByRole('button', { name: 'Resume saved action 3', exact: true }).count(),
      0,
    );

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByText(/continuation overlapped/).waitFor();
    await page.getByText('3 of 4 unfinished actions shown').waitFor();

    assert.equal(await page.getByText('Saved action 2', { exact: true }).count(), 1);

    overlap = false;
    await page.getByRole('button', { name: 'Retry actions' }).click();
    await page.getByText('1 of 4 unfinished actions shown').waitFor();
    await page.getByRole('button', { name: 'Resume saved action 4', exact: true }).click();
    await page.getByText(/will not be repeated automatically/).waitFor();

    assert.equal(
      await page.getByRole('button', { name: 'Resume saved action 4', exact: true }).isDisabled(),
      true,
    );

    await page.getByRole('button', { name: 'Earlier actions' }).click();
    await page.getByText('3 of 4 unfinished actions shown').waitFor();
    await page.getByRole('button', { name: 'Resume saved action 1', exact: true }).click();
    await page.getByText('2 of 3 unfinished actions shown').waitFor();

    assert.deepEqual(await page.evaluate(() => window.actionFixture.applied), [1]);
    assert.deepEqual(posts, [4, 1]);

    const beforeStale = calls.length;

    stale = true;
    await page.getByRole('button', { name: 'Check action status' }).click();
    await page.getByText(/This list is changing/).waitFor();

    assert.equal(calls.length - beforeStale, 2, 'Only one automatic changed-revision retry');

    stale = false;
    denied = true;
    await page.getByRole('button', { name: 'Check action status' }).click();
    await page.getByText('Access removed').waitFor();

    assert.equal(await page.getByText('Saved action 2', { exact: true }).count(), 0);

    denied = false;
    applied = false;
    await page.getByRole('button', { name: 'Check action status' }).click();
    await page.getByText('3 of 4 unfinished actions shown').waitFor();
    // A new view may explicitly check a pending durable ID, but a response from the old view must not refresh the new owner.
    await page.evaluate(() => window.actionFixture.changeConversation());
    await page.getByRole('button', { name: 'Review' }).click();
    await page.getByText('3 of 4 unfinished actions shown').waitFor();
    hold = true;

    const begun = new Promise((resolve) => {
      started = resolve;
    });

    await page.getByRole('button', { name: 'Resume saved action 1', exact: true }).click();
    await begun;
    await page.evaluate(() => window.actionFixture.changeConversation());
    release();
    await page.getByRole('button', { name: 'Review' }).waitFor();

    assert.deepEqual(await page.evaluate(() => window.actionFixture.applied), [1]);
    empty = true;
    const emptyResponse = page.waitForResponse(response => response.url().includes('/pending-actions'));
    await page.evaluate(() => window.actionFixture.changeApi());
    await emptyResponse;
    await expect(page.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Resume|Check action status|Earlier actions/ })).toHaveCount(0);
    await expect(page.getByLabel('Unsent chat draft')).toHaveValue('Unsent chat draft');
    assert.deepEqual(errors, []);
  });
}
