import type { TaskDto } from '../../../src/models/kanban';

import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

for (const [width, theme, community = false] of [
  [390, 'light', true],
  [390, 'light'],
  [390, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`task route lifecycle (${width} / ${theme}${community ? ' / community' : ''})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    // Full App and TaskDrawer with isolated HTTP fixtures; no customer session.

    const task = {
      id: 61,
      boardId: 22,
      title: 'Exact fixture task',
      category: 'Backlog',
      column: 'Backlog',
      priority: 'None',
      tags: '',
      steps: [],
      description: 'Complete detail beyond the shortened card preview.',
    };

    const html = await vite.transformIndexHtml(
      '/ai',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/taskRoute.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((apiOrigin) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: apiOrigin,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
      localStorage.setItem(
        'kanban-tasker:selected-workspace:local-dev:local-dev@example.invalid',
        '6',
      );
    }, origin);
    await context.addInitScript(
      (mode) => window.localStorage.setItem('kanban-tasker:theme', mode),
      theme,
    );

    const mutations: string[] = [];
    const errors: string[] = [];
    const reads = new Set();
    const unexpected: string[] = [];
    let failureStatus = 404;
    let missingReads = 0;
    let restoreAllowed = false;
    let restored = false;
    let legacyActiveArchiveTime = false;
    let archiveRequests = 0;
    let staleAttachmentContinuation = false;
    const attachmentAnchors: { anchor: number; cursor: string | null }[] = [];
    let staleStepContinuation = false;
    const stepAnchors: { anchor: number; cursor: string | null }[] = [];
    const restoreRequests: Partial<TaskDto>[] = [];
    const editorSaves: Partial<TaskDto>[] = [];
    let otherTaskChanging = false;
    let currentTask = { ...task, updatedAt: '2026-10-09T18:00:00Z' };
    let workspaceCreateMode = 'reject';
    let workspaceRefreshFailure = false;
    const workspaceCreates: { name: string; description?: string }[] = [];

    const archivedTask = () => ({
      ...task,
      id: 65,
      title: 'Archived quota fixture',
      isArchived: !restored,
      archivedAt: restored && !legacyActiveArchiveTime ? null : '2026-09-12T12:00:00Z',
    });

    let finishDelayedRead!: (value?: void) => void;
    let delayedReadStarted!: (value?: void) => void;
    const delayedRead = new Promise((resolve) => {
      delayedReadStarted = resolve;
    });

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      reads.add(url.pathname);

      if (url.pathname === '/api/v1/workspaces' && route.request().method() === 'POST') {
        workspaceCreates.push(route.request().postDataJSON());

        if (workspaceCreateMode === 'reject')
          return route.fulfill({
            status: 400,
            json: { detail: 'Workspace name rejected by fixture' },
          });

        if (workspaceCreateMode === 'unknown') return route.abort();

        workspaceRefreshFailure = true;

        return route.fulfill({
          json: { id: 6, name: workspaceCreates.at(-1)!.name, description: '', role: 'Owner' },
        });
      }

      if (url.pathname === '/api/v1/paging/capabilities')
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'workspaces',
              'boards',
              'lists',
              'configured-columns',
              'tasks',
              'task-effective-columns',
              'task-effective-column-move',
              'task-before-anchors',
              'task-metadata',
              'task-activity',
              'task-activity-anchors',
              'task-activity-before-anchors',
              'task-attachments',
              'task-attachment-anchors',
              'task-attachment-before-anchors',
              'task-steps',
              'task-step-counts',
              'task-step-anchors',
              'task-step-before-anchors',
              'step-append',
              'ai-conversations',
              'effective-board-columns',
              'tags',
              'tag-catalog-anchors',
            ],
          },
        });

      if (url.pathname === '/api/v1/account/deletion/capabilities')
        return route.fulfill({ status: 404, json: {} });

      if (url.pathname === '/api/v1/workspaces/7')
        return route.fulfill({ status: 404, json: { title: 'Not Found' } });

      if (url.pathname === '/api/v1/workspaces') {
        if (workspaceRefreshFailure)
          return route.fulfill({ status: 400, json: { detail: 'The Query field is required.' } });

        assert.equal(
          url.searchParams.has('cursor'),
          false,
          'Startup must not enumerate workspace continuations',
        );

        return route.fulfill({
          json: {
            items: [{ id: 1, name: 'First window workspace', role: 'Owner' }],
            nextCursor: 'more-workspaces',
            collectionVersion: 'v1',
            totalCount: 1000,
          },
        });
      }

      if (url.pathname.endsWith('/metadata')) {
        url.pathname = url.pathname.slice(0, -'/metadata'.length);
      } else if (/\/tasks\/\d+$/.test(url.pathname) && route.request().method() === 'GET') {
        assert.fail('Advertised task metadata must not fall back to full growing detail');
      }

      if (url.pathname.endsWith('/boards') && otherTaskChanging)
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      if (url.pathname.endsWith('/boards'))
        return route.fulfill({
          json: {
            items: [
              {
                id: 22,
                workspaceId: 6,
                name: 'Fixture board',
                notesPreview: '',
              },
            ],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
          },
        });

      if (url.pathname === '/api/v1/workspaces/6/boards/22/effective-columns') {
        assert.equal(url.searchParams.get('pageSize'), '50');

        return route.fulfill({
          json: {
            items: [
              {
                id: 1,
                boardId: 22,
                name: 'Backlog',
                groupKey: '',
                position: 0,
                maxTaskLimit: 0,
                width: 320,
                colorHex: '',
                isArchive: false,
                isCompleted: false,
                isFuture: false,
                taskCount: 1,
                defaultCategory: 'Backlog',
              },
            ],
            nextCursor: null,
            collectionVersion: 'v1',
            totalCount: 1,
            boardColumnCounts: { matchedTaskCount: 1 },
          },
        });
      }

      if (url.pathname.endsWith('/configured-columns'))
        return route.fulfill({
          json: {
            items: [
              {
                id: 1,
                boardId: 22,
                name: 'Backlog',
                position: 0,
                details: { id: 1, boardId: 22, columnName: 'Backlog', position: 0 },
              },
            ],
            nextCursor: null,
            collectionVersion: 'v1',
          },
        });

      if (url.pathname.endsWith('/tags'))
        return route.fulfill({ json: { items: [], nextCursor: null, collectionVersion: 'v1' } });

      if (url.pathname.endsWith('/ai/conversations'))
        return route.fulfill({ json: { items: [], nextCursor: null, collectionVersion: 'v1' } });

      if (url.pathname.endsWith('/lists'))
        return route.fulfill({
          json: { items: [], nextCursor: null, collectionVersion: 'v1', totalCount: 0 },
        });

      if (url.pathname.endsWith('/tasks'))
        return route.fulfill({
          json: {
            items: [
              {
                ...task,
                description: undefined,
                descriptionPreview: 'Shortened card preview.',
                colorKey: 'None',
                stepCount: 0,
                completedStepCount: 0,
                attachmentCount: 0,
                stepPreview: [],
              },
            ],
            nextCursor: null,
            collectionVersion: 'tasks-v1',
            totalCount: 1,
          },
        });

      if (url.pathname.endsWith('/activity')) {
        const older = url.searchParams.has('cursor');

        const entry = (id: number) => ({
          id,
          taskId: Number(url.pathname.split('/')[6]),
          body: `Activity fixture ${id}`,
          createdAt: '2026-09-26T00:00:00Z',
        });

        return route.fulfill({
          json: {
            items: [entry(older ? 1 : 2)],
            nextCursor: older ? null : 'older',
            collectionVersion: 'v1',
            totalCount: 2,
          },
        });
      }

      if (url.pathname.endsWith('/steps')) {
        const anchor = Number(url.searchParams.get('anchorStepId') || '0');
        const cursor = url.searchParams.get('cursor');

        if (cursor && staleStepContinuation) {
          staleStepContinuation = false;

          return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
        }

        if (anchor) stepAnchors.push({ anchor, cursor });

        const start = cursor ? Number(cursor) : anchor || 1;

        const ids = Array.from({ length: Math.min(50, 153 - start) }, (_, index) => start + index);

        return route.fulfill({
          json: {
            items: ids.map((id) => ({
              id,
              taskId: 61,
              title: `Saved checklist ${id}`,
              position: id - 1,
              isComplete: id % 2 === 0,
            })),
            nextCursor: start + ids.length <= 152 ? String(start + ids.length) : null,
            collectionVersion: 'v1',
            totalCount: 152,
            stepCounts: cursor ? null : { completedCount: 76 },
            isAnchoredWindow: Boolean(anchor),
          },
        });
      }

      if (url.pathname.endsWith('/attachments')) {
        assert.equal(url.searchParams.get('pageSize'), '50');

        const anchor = Number(url.searchParams.get('anchorAttachmentId') || '0');
        const cursor = url.searchParams.get('cursor');

        if (cursor && staleAttachmentContinuation) {
          staleAttachmentContinuation = false;

          return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
        }

        if (anchor) attachmentAnchors.push({ anchor, cursor });

        const start = cursor ? Number(cursor) : anchor || 1;

        const ids = Array.from({ length: Math.min(50, 153 - start) }, (_, index) => start + index);

        return route.fulfill({
          json: {
            items: ids.map((id) => ({
              id,
              taskId: 61,
              workspaceId: 6,
              fileName: `Attachment ${id}.txt`,
              originalFileName: `Attachment ${id}.txt`,
              contentType: 'text/plain',
              sizeBytes: 20,
              uploadStatus: 'active',
              createdAt: '2026-09-27T00:00:00Z',
            })),
            nextCursor: start + ids.length <= 152 ? String(start + ids.length) : null,
            collectionVersion: 'v1',
            totalCount: 152,
            isAnchoredWindow: Boolean(anchor),
          },
        });
      }

      if (
        url.pathname === '/api/v1/workspaces/6/tasks/65/archive' &&
        route.request().method() === 'POST'
      ) {
        archiveRequests++;
        restored = false;

        return route.fulfill({ status: 204 });
      }

      if (
        url.pathname === '/api/v1/workspaces/6/tasks/65' &&
        route.request().method() === 'PATCH'
      ) {
        restoreRequests.push(route.request().postDataJSON());

        if (!restoreAllowed)
          return route.fulfill({
            status: 402,
            json: {
              title: 'Task limit reached',
              detail: 'Task limit reached. Free Cloud allows 75 tasks.',
              feature: 'max_tasks',
              billingState: 'free',
            },
          });

        restored = true;

        return route.fulfill({ json: archivedTask() });
      }

      if (
        url.pathname === '/api/v1/workspaces/6/tasks/61' &&
        route.request().method() === 'PATCH'
      ) {
        editorSaves.push(route.request().postDataJSON());
        const edit = editorSaves[editorSaves.length - 1];
        if (edit.updatedAt === currentTask.updatedAt && edit.title) {
          currentTask = { ...currentTask, title: edit.title };
          return route.fulfill({ json: currentTask });
        }

        return route.fulfill({
          status: 409,
          json: {
            code: 'task_move_conflict',
            detail:
              'The task changed after this editor opened. Refresh it before changing its location.',
          },
        });
      }

      if (route.request().method() !== 'GET') {
        mutations.push(`${route.request().method()} ${url.pathname}`);

        return route.abort();
      }

      if (url.pathname === '/api/v1/workspaces/6/tasks/62') {
        missingReads++;

        return failureStatus === 200
          ? route.fulfill({ json: { ...task, id: 62 } })
          : route.fulfill({
              status: failureStatus,
              json: { title: 'Not Found', detail: 'Private server diagnostic must never appear' },
            });
      }

      if (url.pathname === '/api/v1/workspaces/6/tasks/63') {
        delayedReadStarted();
        await new Promise((resolve) => {
          finishDelayedRead = resolve;
        });

        return route.fulfill({ json: { ...task, id: 63, title: 'Stale task must not open' } });
      }

      const routes: Record<string, unknown> = {
        '/api/v1/ai/availability': { available: true, reason: null, policyVersion: 'synthetic-test' },
        '/api/v1/announcements/active': [],
        '/api/v1/workspaces': [
          { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false },
        ],
        '/api/v1/workspaces/6': { id: 6, name: 'Fixture workspace', role: 'Owner' },
        '/api/v1/workspaces/6/boards': [{ id: 22, name: 'Fixture board', workspaceId: 6 }],
        '/api/v1/workspaces/6/boards/22': { id: 22, name: 'Fixture board', workspaceId: 6 },
        '/api/v1/workspaces/6/boards/22/configured-columns/selection': {
          selected:
            url.searchParams.get('name') === 'Closed'
              ? null
              : { id: 1, boardId: 22, name: 'Backlog', position: 0 },
          defaultCategory: 'Backlog',
          collectionVersion: 'v1',
        },
        '/api/v1/workspaces/6/boards/22/columns': [
          { id: 1, boardId: 22, columnName: 'Backlog', name: 'Backlog', order: 0 },
        ],
        '/api/v1/workspaces/6/tasks': [{ ...task, description: 'Shortened card preview.' }],
        '/api/v1/workspaces/6/tasks/61': currentTask,
        '/api/v1/workspaces/6/tasks/64': task,
        '/api/v1/workspaces/6/tasks/65': archivedTask(),
        '/api/v1/workspaces/6/tasks/65/steps': [],
        '/api/v1/workspaces/6/tasks/65/activity': [],
        '/api/v1/workspaces/6/tasks/65/attachments': [],
        '/api/v1/workspaces/6/ai/conversations': [],
        '/api/v1/workspaces/6/tags': [],
        '/api/v1/workspaces/6/lists': [],
        '/api/v1/workspaces/6/tasks/61/steps': [],
        '/api/v1/workspaces/6/tasks/61/activity': [],
        '/api/v1/workspaces/6/tasks/61/attachments': [],
        '/api/v1/workspaces/6/tasks/62/steps': [],
        '/api/v1/workspaces/6/tasks/62/activity': [],
        '/api/v1/workspaces/6/tasks/62/attachments': [],
        '/api/v1/billing/overview': {
          status: { subscriptionStatus: community ? 'disabled' : 'free' },
          entitlements: { features: { workspace_access: true } },
          plans: [],
        },
      };

      if (!Object.hasOwn(routes, url.pathname)) {
        unexpected.push(url.pathname);

        return route.abort();
      }

      return route.fulfill({ json: routes[url.pathname] });
    });

    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error(error.message);
    });
    await page.goto(`${origin}/ai`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.getByRole('link', { name: 'Open fixture task link' }).click();
    await page
      .getByRole('textbox', { name: 'Title', exact: true })
      .waitFor()
      .catch(async (error) => {
        console.error(await page.locator('body').innerText());

        throw error;
      });

    assert.equal(
      await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(),
      task.title,
    );

    if (theme === 'dark') {
      await page.getByText('50 of 152 saved steps loaded', { exact: true }).waitFor();
      await page.locator('.task-editor-steps').getByText('76/152', { exact: true }).waitFor();
      await page
        .getByRole('textbox', { name: 'New step', exact: true })
        .fill('Keep pending checklist draft');
      await page
        .locator('.task-editor-steps')
        .getByRole('button', { name: 'Add', exact: true })
        .click();
      await page.getByRole('button', { name: 'More steps', exact: true }).click();
      await page.getByText('100 of 152 saved steps loaded', { exact: true }).waitFor();

      assert.equal(
        await page
          .locator('.task-editor-step-row input')
          .evaluateAll(
            (inputs) =>
              inputs.filter(
                (input) => (input as HTMLInputElement).value === 'Keep pending checklist draft',
              ).length,
          ),
        1,
      );

      await page.locator('.task-editor-steps').getByText('76/153', { exact: true }).waitFor();

      const checklist = page.getByRole('group', { name: 'Checklist steps', exact: true });

      await page.getByRole('button', { name: 'More steps', exact: true }).scrollIntoViewIfNeeded();
      await checklist.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });

      const bookmark = await checklist.evaluate((node) => {
        const bounds = node.getBoundingClientRect();

        const row = [...node.querySelectorAll<HTMLElement>('[data-step-id]')].find((row) => {
          const rect = row.getBoundingClientRect();

          return (
            rect.bottom > Math.max(0, bounds.top) && rect.top < Math.min(innerHeight, bounds.bottom)
          );
        });

        return {
          id: Number(row!.getAttribute('data-step-id')),
          y: row!.getBoundingClientRect().top,
        };
      });

      staleStepContinuation = true;

      const rejectedStepCursor = page.waitForResponse(
        (response) => response.url().includes('/steps?') && response.status() === 409,
      );

      const acceptedRefill = page.waitForResponse(
        (response) =>
          response.url().includes('/steps?') &&
          new URL(response.url()).searchParams.get('cursor') === '51' &&
          response.status() === 200,
      );

      await page.getByRole('button', { name: 'More steps', exact: true }).click();
      await rejectedStepCursor;
      await acceptedRefill;
      await page.locator('.task-editor-step-list[aria-busy="false"]').waitFor();

      const stepBounds = await page.locator(`[data-step-id="${bookmark.id}"]`).boundingBox();

      assert.ok(bookmark.id > 50, 'Checklist stale recovery preserves a deep visible row');

      assert.ok(
        stepBounds && stepBounds.y < 900 && stepBounds.y + stepBounds.height > 0,
        `Checklist bookmark=${JSON.stringify(bookmark)} bounds=${JSON.stringify(stepBounds)}`,
      );

      assert.ok(
        Math.abs(stepBounds.y - bookmark.y) <= 2,
        'Read-only rebase preserves the real row pixel, not a forced start',
      );

      await page.getByRole('button', { name: 'More steps', exact: true }).click();
      await page.getByText('150 of 152 saved steps loaded', { exact: true }).waitFor();

      assert.equal(
        await page
          .locator('.task-editor-step-row input')
          .evaluateAll(
            (inputs) =>
              inputs.filter(
                (input) => (input as HTMLInputElement).value === 'Keep pending checklist draft',
              ).length,
          ),
        1,
      );

      await page
        .getByRole('button', { name: 'Delete step: Keep pending checklist draft', exact: true })
        .click();
      await page.getByText('Activity fixture 2', { exact: true }).waitFor();
      await page
        .getByRole('textbox', { name: 'Activity update' })
        .fill('Keep my unsaved activity edit');
      await page.getByRole('button', { name: 'Load older activity', exact: true }).click();
      await page.getByText('Activity fixture 1', { exact: true }).waitFor();

      assert.equal(
        await page.getByRole('textbox', { name: 'Activity update' }).inputValue(),
        'Keep my unsaved activity edit',
      );

      await page.getByText('50 of 152 attachments loaded', { exact: true }).waitFor();
      await page
        .getByRole('textbox', { name: 'Description', exact: true })
        .fill('Keep attachment-page draft');
      await page.getByRole('button', { name: 'More attachments', exact: true }).click();
      await page.getByText('100 of 152 attachments loaded', { exact: true }).waitFor();

      assert.equal(await page.locator('[data-attachment-id]').count(), 100);

      assert.equal(
        await page.getByRole('textbox', { name: 'Description', exact: true }).inputValue(),
        'Keep attachment-page draft',
      );

      const savedFiles = page.getByRole('group', { name: 'Saved attachments', exact: true });

      await page
        .getByRole('button', { name: 'More attachments', exact: true })
        .scrollIntoViewIfNeeded();
      await savedFiles.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });

      const attachmentBookmark = await savedFiles.evaluate((node) => {
        const bounds = node.getBoundingClientRect();

        const row = [...node.querySelectorAll<HTMLElement>('[data-attachment-id]')].find((row) => {
          const rect = row.getBoundingClientRect();

          return (
            rect.bottom > Math.max(0, bounds.top) && rect.top < Math.min(innerHeight, bounds.bottom)
          );
        });

        return {
          id: Number(row!.getAttribute('data-attachment-id')),
          y: row!.getBoundingClientRect().top,
        };
      });

      staleAttachmentContinuation = true;

      const rejectedAttachment = page.waitForResponse(
        (response) => response.url().includes('/attachments?') && response.status() === 409,
      );

      const attachmentRefill = page.waitForResponse(
        (response) =>
          response.url().includes('/attachments?') &&
          new URL(response.url()).searchParams.get('cursor') === '51' &&
          response.status() === 200,
      );

      await page.getByRole('button', { name: 'More attachments', exact: true }).click();
      await rejectedAttachment;
      await attachmentRefill;
      await savedFiles
        .locator('xpath=.')
        .filter({ has: page.locator('[data-attachment-id]') })
        .waitFor();
      await page.locator('.task-attachment-list[aria-busy="false"]').waitFor();

      const attachmentBounds = await page
        .locator(`[data-attachment-id="${attachmentBookmark.id}"]`)
        .boundingBox();

      assert.ok(attachmentBookmark.id > 50, 'Recovery preserves a deep attachment identity');

      assert.ok(
        attachmentBounds &&
          attachmentBounds.y < 900 &&
          attachmentBounds.y + attachmentBounds.height > 0,
        'Restored attachment is visible in the actual finite drawer viewport',
      );

      assert.ok(
        Math.abs(attachmentBounds.y - attachmentBookmark.y) <= 2,
        'Read-only attachment rebase preserves its real pixel',
      );

      assert.equal(await page.locator('[data-attachment-id]').count(), 100);

      await page.getByRole('button', { name: 'More attachments', exact: true }).click();
      await page.getByText('150 of 152 attachments loaded', { exact: true }).waitFor();

      assert.equal(
        await page.getByRole('textbox', { name: 'Description', exact: true }).inputValue(),
        'Keep attachment-page draft',
      );

      await page.getByRole('textbox', { name: 'Description', exact: true }).fill(task.description);
    }

    await page.goBack();
    await page
      .getByRole('heading', { name: 'Edit task', exact: true })
      .waitFor({ state: 'hidden' });

    assert.equal(new URL(page.url()).pathname, '/ai');

    await page.goForward();
    await page.getByRole('textbox', { name: 'Title', exact: true }).waitFor();

    assert.equal(
      await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(),
      task.title,
    );

    await page.reload();
    await page.getByRole('textbox', { name: 'Title', exact: true }).waitFor();

    assert.equal(
      await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(),
      task.title,
    );

    await page.evaluate(() =>
      window.navigateTaskFixture('/boards?workspaceId=6&taskId=62&boardId=22'),
    );
    await page
      .getByRole('heading', { name: 'Edit task', exact: true })
      .waitFor({ state: 'hidden' });

    const missingMessage = "This task isn't available or you don't have access to it.";
    const workspaceMessage = "This task's workspace isn't available to this account.";

    await page.getByRole('alert').filter({ hasText: missingMessage }).waitFor();
    await page.evaluate(() =>
      window.navigateTaskFixture('/boards?workspaceId=7&taskId=61&boardId=22'),
    );
    await page.getByRole('alert').filter({ hasText: workspaceMessage }).waitFor();

    assert.equal(await page.getByRole('heading', { name: 'Edit task', exact: true }).count(), 0);

    // Cold bootstrap and board refresh previously cleared the shared action error.
    await page.reload();
    await page.getByRole('button', { name: 'Refresh board', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
    await page.waitForFunction(() => {
      const button = document.querySelector<HTMLElement>('[aria-label="Refresh board"]');

      return button instanceof HTMLButtonElement && !button.disabled;
    });
    await page.getByRole('alert').filter({ hasText: workspaceMessage }).waitFor();

    const noticeBounds = await page
      .getByRole('alert')
      .filter({ hasText: workspaceMessage })
      .boundingBox();

    assert.ok(
      noticeBounds && noticeBounds.x >= 0 && noticeBounds.x + noticeBounds.width <= width,
      'Notice fits mobile/desktop width',
    );

    await page.getByRole('button', { name: 'Return to boards', exact: true }).click();
    await page
      .getByRole('alert')
      .filter({ hasText: workspaceMessage })
      .waitFor({ state: 'hidden' });

    assert.equal(
      new URL(page.url()).search,
      '',
      'Recovery removes the invalid target, not just its notice',
    );

    await page.reload();
    await page.getByRole('button', { name: 'Refresh board', exact: true }).waitFor();

    assert.equal(await page.getByRole('alert').count(), 0);

    for (const [status, message, retry] of [
      [404, missingMessage, false],
      [403, missingMessage, false],
      [402, 'Your current plan does not allow this action.', false],
      [401, 'Sign in again to open this task.', false],
      [503, "We couldn't open this task right now.", true],
    ] as const) {
      failureStatus = status;
      await page.goto(`${origin}/boards?workspaceId=6&taskId=62&boardId=22`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByRole('alert').filter({ hasText: message }).waitFor();
      await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
      await page.waitForFunction(() => {
        const button = document.querySelector<HTMLElement>('[aria-label="Refresh board"]');

        return button instanceof HTMLButtonElement && !button.disabled;
      });
      await page.getByRole('alert').filter({ hasText: message }).waitFor();

      assert.equal(
        await page.getByRole('button', { name: 'Retry task link', exact: true }).count(),
        retry ? 1 : 0,
      );

      assert.equal(await page.getByRole('heading', { name: 'Edit task', exact: true }).count(), 0);

      assert.equal(
        (await page.locator('body').innerText()).includes('Private server diagnostic'),
        false,
      );
    }

    const readsBeforeRetry = missingReads;

    failureStatus = 200;
    await page.getByRole('button', { name: 'Retry task link', exact: true }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).waitFor();

    assert.equal(
      missingReads,
      readsBeforeRetry + 1,
      'One explicit retry, no automatic failure loop',
    );

    assert.equal(
      await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(),
      task.title,
    );

    assert.equal(
      await page.getByRole('button', { name: 'Retry task link', exact: true }).count(),
      0,
    );

    await page.evaluate(() =>
      window.navigateTaskFixture('/boards?workspaceId=6&taskId=64&boardId=22'),
    );
    await page
      .getByRole('alert')
      .filter({ hasText: "We couldn't open this task right now." })
      .waitFor();

    assert.equal(
      await page.getByRole('heading', { name: 'Edit task', exact: true }).count(),
      0,
      'A mismatched server result cannot open another task',
    );

    await page.evaluate(() =>
      window.navigateTaskFixture('/boards?workspaceId=6&taskId=63&boardId=22'),
    );
    await delayedRead;
    await page.evaluate(() => window.navigateTaskFixture('/boards'));

    const delayedResponse = page.waitForResponse((response) =>
      /\/tasks\/63(?:\/metadata)?$/.test(new URL(response.url()).pathname),
    );

    finishDelayedRead();
    await delayedResponse;
    await page.getByRole('button', { name: 'Refresh board', exact: true }).click();
    await page.waitForFunction(() => {
      const button = document.querySelector<HTMLElement>('[aria-label="Refresh board"]');

      return button instanceof HTMLButtonElement && !button.disabled;
    });

    assert.equal(
      await page.getByRole('heading', { name: 'Edit task', exact: true }).count(),
      0,
      'Late task lookup cannot reopen a departed link',
    );

    assert.equal(
      await page.getByRole('alert').count(),
      0,
      'A departed link cannot leave stale failure feedback',
    );

    assert.deepEqual(mutations, [], 'Opening, Back, Forward and reload cannot save tasks');
    assert.deepEqual(unexpected, [], 'Every API read must have an explicit fixture');

    assert.equal(
      reads.has('/api/v1/workspaces/7/tasks/61'),
      false,
      'Unavailable workspaces cannot fetch tasks',
    );

    await page.getByTestId('kanban-card-61').click();
    await page.getByRole('textbox', { name: 'Description', exact: true }).waitFor();

    assert.equal(
      await page.getByRole('textbox', { name: 'Description', exact: true }).inputValue(),
      task.description,
      'Editing a card reads authoritative complete detail, never its preview',
    );

    await page.goto(`${origin}/boards?workspaceId=6&taskId=65&boardId=22`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Unarchive', exact: true }).click();
    await page
      .getByText(community ? 'This action exceeds a limit set by your server administrator.' : 'Task limit reached. Free Cloud allows 75 tasks.', { exact: false })
      .waitFor()
      .catch(async (error) => {
        console.error(await page.locator('body').innerText());
        console.error(JSON.stringify({ restoreRequests, unexpected }));

        throw error;
      });

    if (community) {
      const dialog = page.getByRole('dialog', { name: 'Server limit reached' });
      await dialog.getByRole('button', { name: 'Close' }).waitFor();
      assert.equal(await dialog.getByRole('button', { name: /plan|subscribe/i }).count(), 0);
    }

    assert.equal(restored, false, 'Quota denial leaves the fixture archived');
    assert.equal(restoreRequests.length, 1, 'One click produces one restore request');
    assert.equal(restoreRequests[0].isArchived, false);

    assert.equal(restoreRequests[0].archivedAt, null, 'Restoration must clear both archive fields');

    assert.equal(restoreRequests[0].title, 'Archived quota fixture');
    assert.equal(restoreRequests[0].id, 65);
    assert.equal(restoreRequests[0].boardId, 22);

    restoreAllowed = true;
    await page.reload();
    await page.getByRole('button', { name: 'Unarchive', exact: true }).click();
    await page
      .getByRole('heading', { name: 'Edit task', exact: true })
      .waitFor({ state: 'hidden' });

    assert.equal(restored, true);
    assert.equal(restoreRequests.length, 2);
    assert.equal(restoreRequests[1].archivedAt, null);

    // Older server responses may expose an active task with a retained timestamp.
    // Archive -> snackbar Undo must clear it just like direct restoration.
    legacyActiveArchiveTime = true;
    await page.goto(`${origin}/boards?workspaceId=6&taskId=65&boardId=22`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page
      .getByRole('button', { name: 'Undo', exact: true })
      .click()
      .catch(async (error) => {
        console.error(JSON.stringify({ width, theme, archiveRequests, unexpected, errors }));
        console.error(await page.locator('body').innerText());

        throw error;
      });
    await page.getByText('Restored "Archived quota fixture"', { exact: true }).waitFor();

    assert.equal(archiveRequests, 1);
    assert.equal(restored, true);
    assert.equal(restoreRequests.length, 3);

    assert.equal(
      restoreRequests[2].archivedAt,
      null,
      'Snackbar Undo clears a retained archive timestamp',
    );

    assert.equal(restoreRequests[2].isArchived, false);
    assert.equal(restoreRequests[2].id, 65);
    assert.deepEqual(unexpected, [], 'Restore uses only the expected task and workspace routes');

    await page.goto(`${origin}/boards?workspaceId=6&taskId=61&boardId=22`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const editor = page.getByRole('dialog', { name: 'Edit task', exact: true });
    const title = editor.getByRole('textbox', { name: 'Title', exact: true });

    await title.fill('Retained stale content draft');
    // Another client has acknowledged this move after this editor captured its baseline.
    currentTask = {
      ...currentTask,
      category: 'Closed',
      column: 'Closed',
      updatedAt: '2026-10-09T18:01:00Z',
    };
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor
      .getByRole('alert')
      .filter({
        hasText:
          'The task changed after this editor opened. Refresh it before changing its location.',
      })
      .waitFor();

    assert.equal(
      await title.inputValue(),
      'Retained stale content draft',
      'A move conflict retains unsaved content',
    );

    assert.equal(await editor.isVisible(), true, 'A rejected save cannot close the editor');
    assert.equal(editorSaves.length, 1, 'There is no implicit save retry after a conflict');
    assert.equal(editorSaves[0].category, 'Backlog');

    assert.equal(
      editorSaves[0].updatedAt,
      '2026-10-09T18:00:00Z',
      'The captured baseline is submitted unchanged',
    );

    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.reload();
    await page.evaluate(() =>
      window.navigateTaskFixture('/boards?workspaceId=6&taskId=61&boardId=22'),
    );
    await editor.waitFor();

    assert.equal(
      await title.inputValue(),
      task.title,
      'Reopening explicitly reads the acknowledged server task',
    );

    // An acknowledged legacy destination outside the catalog must not silently become Backlog.
    await editor.getByRole('button', { name: 'Column: Closed', exact: true }).waitFor();

    assert.equal(editorSaves.length, 1, 'Refresh/reopen performs reads only');

    otherTaskChanging = true;
    await title.fill('Confirmed edit during another task change');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    assert.equal(editorSaves.length, 2, 'Exactly one additional mutation was sent');
    assert.equal(currentTask.title, 'Confirmed edit during another task change');
    otherTaskChanging = false;

    if (theme === 'dark') {
      await page.evaluate(() => window.navigateTaskFixture('/workspaces'));
      await page.getByRole('button', { name: 'New workspace', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Create workspace', exact: true });

      await dialog
        .getByRole('textbox', { name: 'Workspace name', exact: true })
        .fill('Saved once despite refresh failure');
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await dialog
        .getByRole('alert')
        .filter({ hasText: 'Workspace name rejected by fixture' })
        .waitFor();

      assert.equal(
        await dialog.getByRole('textbox', { name: 'Workspace name', exact: true }).inputValue(),
        'Saved once despite refresh failure',
      );

      workspaceCreateMode = 'success';
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page
        .getByRole('alert')
        .filter({ hasText: 'Workspace saved. The list could not be refreshed' })
        .waitFor();

      assert.equal(
        workspaceCreates.length,
        2,
        'Only rejected attempt plus confirmed create; refresh never creates again',
      );

      workspaceRefreshFailure = false;
      workspaceCreateMode = 'unknown';
      await page.getByRole('button', { name: 'New workspace', exact: true }).click();
      await dialog
        .getByRole('textbox', { name: 'Workspace name', exact: true })
        .fill('Uncertain outcome');
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await dialog
        .getByRole('alert')
        .filter({ hasText: 'creation result is not confirmed' })
        .waitFor();

      assert.equal(
        await dialog.getByRole('button', { name: 'Create', exact: true }).isDisabled(),
        true,
      );

      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('button', { name: 'New workspace', exact: true }).click();
      await dialog
        .getByRole('textbox', { name: 'Workspace name', exact: true })
        .fill('Still blocked until reviewed');

      assert.equal(
        await dialog.getByRole('button', { name: 'Create', exact: true }).isDisabled(),
        true,
      );

      assert.equal(
        workspaceCreates.length,
        3,
        'Unknown create cannot be repeated by reopening the editor',
      );
    }

    assert.deepEqual(errors, []);
  });
}
