import { expect, test } from '../../support/playwright';
import { deferred } from '../../support/transport';
import { taskSummary } from '../../support/models';
import type { TaskStepDto } from '../../../src/models/kanban';

for (const width of [390, 1280]) {
  test(`board checklist is optimistic without reloading the board header (${width})`, async ({
    page,
    context,
    vite,
    origin,
  }) => {
    test.setTimeout(120_000);

    const html = await vite.transformIndexHtml(
      '/boards',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/sessionStartup.tsx"></script></body></html>',
    );
    const workspace = { id: 6, name: 'Checklist fixture', role: 'Owner', archivedAt: null };
    const board = { id: 22, name: 'Checklist board', workspaceId: 6 };
    let step: TaskStepDto = {
      id: 71,
      taskId: 1,
      title: 'Review checklist',
      position: 0,
      isComplete: false,
    };
    let releaseWrite = deferred<void>();
    let releaseRead = deferred<void>();
    let holdRead = false;
    let rejectWrite = false;
    let rejectRead = false;
    let writes = 0;
    const reads = new Map<string, number>();
    const errors: string[] = [];
    const unexpected: string[] = [];
    const collection = (items: unknown[]) => ({
      items,
      nextCursor: null,
      collectionVersion: `v${writes}`,
      totalCount: items.length,
    });
    const fixtures: Record<string, unknown> = {
      '/api/v1/announcements/active': [],
      '/api/v1/paging/capabilities': {
        version: 1,
        defaultPageSize: 50,
        maxPageSize: 100,
        collections: [
          'task-step-field-mutations-v1',
          'workspaces',
          'boards',
          'tasks',
          'task-effective-columns',
          'task-effective-column-move',
          'task-before-anchors',
          'effective-board-columns',
          'tags',
          'tag-catalog-anchors',
        ],
      },
      '/api/v1/workspaces': {
        ...collection([workspace]),
        counts: { activeCount: 1, archivedCount: 0 },
      },
      '/api/v1/workspaces/6': workspace,
      '/api/v1/workspaces/6/boards': collection([board]),
      '/api/v1/workspaces/6/boards/22/metadata': board,
      '/api/v1/workspaces/6/boards/22/effective-columns': {
        ...collection(
          ['Open', 'Closed'].map((name, index) => ({
            id: index + 1,
            boardId: 22,
            name,
            groupKey: '',
            position: index,
            maxTaskLimit: 0,
            width: 320,
            colorHex: '',
            isArchive: false,
            isCompleted: false,
            isFuture: false,
            taskCount: index ? 0 : 1,
            defaultCategory: 'Open',
          })),
        ),
        boardColumnCounts: { matchedTaskCount: 1 },
      },
      '/api/v1/workspaces/6/tags': collection([]),
      '/api/v1/billing/overview': {
        status: { subscriptionStatus: 'disabled' },
        entitlements: { features: { workspace_access: true } },
        plans: [],
      },
    };

    await page.setViewportSize({ width, height: 900 });
    await context.addInitScript((value) => {
      window._env_ = {
        VITE_AUTH_MODE: '',
        VITE_API_BASE_URL: value,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== origin) return route.abort();
      if (request.resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });
      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname === '/api/v1/auth/browser/session') {
        return route.fulfill({
          json: {
            csrfToken: 'fixture-csrf',
            csrfExpiresAt: new Date(Date.now() + 3600000).toISOString(),
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
            user: { id: 1, email: 'fixture@example.test', displayName: 'Fixture', identities: [] },
          },
        });
      }
      if (url.pathname === '/api/v1/account/deletion/capabilities')
        return route.fulfill({ status: 404, json: {} });
      if (request.method() === 'PATCH' && url.pathname === '/api/v1/workspaces/6/tasks/1/steps/71/completion') {
        writes++;
        const body = request.postDataJSON();
        expect(Object.keys(body)).toEqual(['isComplete']);
        const draft = { ...step, isComplete: body.isComplete };
        await releaseWrite.promise;

        if (rejectWrite)
          return route.fulfill({ status: 503, json: { message: 'Step save unavailable' } });
        step = draft;
        holdRead = true;
        return route.fulfill({ json: step });
      }

      const key =
        url.pathname === '/api/v1/workspaces/6/tasks'
          ? `column-${url.searchParams.get('effectiveColumnId')}`
          : url.pathname;
      reads.set(key, (reads.get(key) ?? 0) + 1);
      if (request.method() === 'GET' && url.pathname === '/api/v1/workspaces/6/tasks') {
        if (holdRead) await releaseRead.promise;
        if (rejectRead)
          return route.fulfill({ status: 503, json: { message: 'Column refresh unavailable' } });
        return route.fulfill({
          json: collection(
            url.searchParams.get('effectiveColumnId') === '1'
              ? [
                  taskSummary({
                    id: 1,
                    boardId: 22,
                    stepCount: 1,
                    completedStepCount: Number(step.isComplete),
                    stepPreview: [step],
                  }),
                ]
              : [],
          ),
        });
      }
      if (request.method() === 'GET' && Object.hasOwn(fixtures, url.pathname)) {
        return route.fulfill({ json: fixtures[url.pathname] });
      }

      unexpected.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 404, json: {} });
    });
    page.on('pageerror', (error) => errors.push(error.message));

    try {
      await page.goto(origin + '/boards');
      const checkbox = page.getByRole('checkbox', { name: step.title, exact: true });
      const create = page.getByRole('button', { name: 'New task', exact: true });
      await expect(checkbox).toBeEnabled();
      await expect(create).toBeEnabled();
      const initialReads = new Map(reads);

      for (const checked of [true, false]) {
        releaseWrite = deferred<void>();
        releaseRead = deferred<void>();
        holdRead = false;
        const before = writes;
        const beforeColumn = reads.get('column-1') ?? 0;

        await checkbox.click();
        await expect.poll(() => writes).toBe(before + 1);
        await expect(checkbox).toBeChecked({ checked });
        await expect(page.getByLabel(`${Number(checked)} of 1 steps complete`)).toBeVisible();
        await expect(create).toBeEnabled();

        releaseWrite.resolve();
        await expect.poll(() => reads.get('column-1')).toBe(beforeColumn + 1);
        await expect(checkbox).toBeChecked({ checked });
        await expect(create).toBeEnabled();
        releaseRead.resolve();
        await expect(checkbox).toBeEnabled();
        await expect(checkbox).toBeChecked({ checked });
      }

      rejectWrite = true;
      releaseWrite = deferred<void>();
      const beforeFailure = reads.get('column-1');
      await checkbox.click();
      await expect(checkbox).toBeChecked();
      releaseWrite.resolve();
      await expect(checkbox).toBeEnabled();
      await expect(checkbox).not.toBeChecked();
      await expect(page.getByLabel('0 of 1 steps complete')).toBeVisible();
      await expect(
        page.getByRole('alert').filter({ hasText: 'Step save unavailable' }).first(),
      ).toBeVisible();

      expect(reads.get('column-1')).toBe(beforeFailure);
      for (const key of [
        '/api/v1/workspaces',
        '/api/v1/workspaces/6/boards/22/effective-columns',
        'column-2',
      ]) {
        expect(reads.get(key), key).toBe(initialReads.get(key));
      }
      expect(writes).toBe(3);

      // A successful write followed by a failed read is not a failed save.
      rejectWrite = false;
      rejectRead = true;
      releaseWrite = deferred<void>();
      releaseRead = deferred<void>();
      await checkbox.click();
      releaseWrite.resolve();
      releaseRead.resolve();
      await expect(
        page.getByText('Column refresh unavailable', { exact: true }).first(),
      ).toBeVisible();
      await expect(checkbox).toBeEnabled();
      await expect(checkbox).toBeChecked();
      await expect(page.getByLabel('1 of 1 steps complete')).toBeVisible();
      await expect(create).toBeEnabled();
      expect(writes).toBe(4);
      expect(unexpected).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      releaseWrite.resolve();
      releaseRead.resolve();
    }
  });
}
