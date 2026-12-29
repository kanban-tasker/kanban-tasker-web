import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { test, type Route } from '../../support/playwright';

test.use({ timezoneId: 'America/New_York' });

for (const width of [390, 1280]) {
  test(`scheduler filters (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/fixture',
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>',
    );

    await page.setViewportSize({ width, height: 900 });

    await context.addInitScript((base) => {
      window._env_ = {
        VITE_AUTH_MODE: 'local-dev',
        VITE_API_BASE_URL: base,
        VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
      };
    }, origin);

    const requests: string[] = [];
    const errors: string[] = [];
    const pending: (() => Promise<void>)[] = [];
    const pendingSchedule: (() => Promise<void>)[] = [];
    let holdSchedule = false;
    let holdDetails = false;
    let holdBoard = false;
    let capability = 'modern';
    let wrongDetail = false;
    let detailFailure = false;
    let boardFailure = false;
    let incomplete = false;

    const pageResult = (
      items:
        | {
            id: string;
            projectionOrdinal: number;
            taskId: number;
            boardId: number;
            workspaceId: number;
            title: string;
            workspaceName: string;
            boardName: string;
            columnName: string;
            descriptionPreview: string;
            tags: string;
            priority: string;
            colorKey: string;
            kind: string;
            startsAt: string;
            endsAt: string;
            isAllDay: boolean;
            isCompleted: boolean;
            isArchived: boolean;
            isOverdue: boolean;
            isRecurring: boolean;
            recurrenceKind: string;
            recurrenceInterval: number;
          }[]
        | { id: number; workspaceId: number; name: string }[]
        | { id: number; boardId: number; name: string; position: number }[],
      nextCursor: string | null = null,
    ) => ({ items, nextCursor, collectionVersion: 'v1', totalCount: 2 });

    await context.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) return route.abort();

      if (route.request().resourceType() === 'document')
        return route.fulfill({ body: html, contentType: 'text/html' });

      if (!url.pathname.startsWith('/api/')) return route.continue();

      assert.equal(route.request().method(), 'GET');

      requests.push(url.pathname + url.search);

      const json = (value: {
        version?: number;
        defaultPageSize?: number;
        maxPageSize?: number;
        collections?: string[];
        items?:
          | {
              id: string;
              projectionOrdinal: number;
              taskId: number;
              boardId: number;
              workspaceId: number;
              title: string;
              workspaceName: string;
              boardName: string;
              columnName: string;
              descriptionPreview: string;
              tags: string;
              priority: string;
              colorKey: string;
              kind: string;
              startsAt: string;
              endsAt: string;
              isAllDay: boolean;
              isCompleted: boolean;
              isArchived: boolean;
              isOverdue: boolean;
              isRecurring: boolean;
              recurrenceKind: string;
              recurrenceInterval: number;
            }[]
          | { id: number; workspaceId: number; name: string }[]
          | { id: number; boardId: number; name: string; position: number }[];
        nextCursor?: string | null;
        collectionVersion?: string;
        totalCount?: number;
        id?: number;
        workspaceId?: number;
        name?: string;
        selected?: { id: number; boardId: number; name: string; position: number };
        defaultCategory?: string;
        projectionId?: string;
        boardId?: number;
        title?: string;
        description?: string;
      }) => route.fulfill({ json: value });

      if (url.pathname.endsWith('/paging/capabilities')) {
        if (capability === 'legacy') return route.fulfill({ status: 404, json: {} });

        if (capability === 'unavailable')
          return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });

        return json({
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: [
            'schedule',
            'schedule-occurrence-ordinals',
            'schedule-occurrence-anchors',
            'schedule-occurrence-before-anchors',
            'boards',
            'configured-columns',
            'tasks',
            ...(capability === 'missing-tags' ? [] : ['tags', 'tag-catalog-anchors']),
          ],
        });
      }

      const workspace = Number(url.pathname.match(/workspaces\/(\d+)/)?.[1] ?? 1);

      if (url.pathname.endsWith('/boards'))
        return json(
          url.searchParams.has('cursor') || url.searchParams.get('query')
            ? pageResult([{ id: 77, workspaceId: workspace, name: 'Off-page board' }])
            : pageResult([{ id: 7, workspaceId: workspace, name: 'First board' }], 'boards-next'),
        );

      if (/\/boards\/\d+\/metadata$/.test(url.pathname)) {
        if (boardFailure)
          return route.fulfill({
            status: 400,
            json: { message: 'Private previous-owner filter error', code: 'fixture_error' },
          });

        const id = Number(url.pathname.match(/boards\/(\d+)/)![1]);
        const finish = () =>
          json({ id, workspaceId: workspace, name: id === 77 ? 'Off-page board' : 'First board' });

        if (holdBoard) {
          pending.push(finish);

          return;
        }

        return finish();
      }

      if (url.pathname.endsWith('/configured-columns'))
        return json(
          url.searchParams.has('cursor')
            ? pageResult([{ id: 42, boardId: 77, name: 'Off-page column', position: 1 }])
            : pageResult(
                [{ id: 41, boardId: 77, name: 'First column', position: 0 }],
                'columns-next',
              ),
        );

      if (url.pathname.endsWith('/configured-columns/selection'))
        return json({
          selected: {
            id: 42,
            boardId: Number(url.pathname.match(/boards\/(\d+)/)![1]),
            name: url.searchParams.get('name') ?? 'First column',
            position: 1,
          },
          collectionVersion: 'v1',
          defaultCategory: 'First column',
        });

      if (url.pathname.endsWith('/tags')) {
        assert.equal(url.searchParams.get('pageSize'), '50');

        return json(
          url.searchParams.has('cursor') || url.searchParams.get('q')
            ? pageResult([{ id: 92, workspaceId: workspace, name: 'Off-page tag' }])
            : pageResult([{ id: 91, workspaceId: workspace, name: 'First tag' }], 'tags-next'),
        );
      }

      if (url.pathname.endsWith('/agenda/schedule')) {
        const start = new Date(
          Date.parse(url.searchParams.get('from')!) + 10 * 3600000,
        ).toISOString();

        const finish = () => json({
          ...pageResult(
            [1, 2].map((id) => ({
              id: `event${id}`,
              projectionOrdinal: id,
              taskId: id,
              boardId: 7,
              workspaceId: Number(url.searchParams.get('workspaceId')),
              title: `Event ${id}`,
              workspaceName: 'Fixture',
              boardName: 'First board',
              columnName: 'Open',
              descriptionPreview: '',
              tags: '',
              priority: 'None',
              colorKey: 'None',
              kind: 'Due',
              startsAt: new Date(Date.parse(start) + id * 3600000).toISOString(),
              endsAt: new Date(Date.parse(start) + id * 3600000).toISOString(),
              isAllDay: false,
              isCompleted: false,
              isArchived: false,
              isOverdue: false,
              isRecurring: false,
              recurrenceKind: 'None',
              recurrenceInterval: 0,
            })),
          ),
          nextCursor: incomplete ? 'private-continuation' : null,
          projectionId: '00000000-0000-4000-8000-000000000001',
          totalCount: incomplete ? 8765 : 2,
        });

        if (holdSchedule && url.searchParams.get('columnName') === 'Off-page column') {
          pendingSchedule.push(finish);
          return;
        }

        return finish();
      }

      if (/\/tasks\/\d+\/metadata$/.test(url.pathname)) {
        if (detailFailure)
          return route.fulfill({
            status: 400,
            json: { message: 'Private previous-owner detail error', code: 'fixture_error' },
          });

        const id = Number(url.pathname.match(/tasks\/(\d+)/)![1]);

        const finish = () =>
          json({
            id: wrongDetail ? 999 : id,
            boardId: 7,
            workspaceId: workspace,
            title: `Complete ${id}`,
            description: 'Complete editable notes',
          });

        if (holdDetails) {
          pending.push(finish);

          return;
        }

        return finish();
      }

      throw new Error(`Unexpected synthetic request ${url.pathname}`);
    });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/fixture`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.getByText('Event 1', { exact: true }).first().waitFor();

    const filters = async () => {
      if (width < 600) await page.getByRole('button', { name: 'Filters', exact: true }).click();
    };

    const closeFilters = async () => {
      if (width < 600)
        await page.getByRole('button', { name: 'Close filters', exact: true }).click();
    };

    await filters();
    await page.getByRole('button', { name: 'Board: All boards', exact: true }).last().click();
    await page.getByRole('button', { name: 'Load more destinations', exact: true }).click();
    holdBoard = true;
    await page.getByRole('button', { name: 'Off-page board', exact: true }).click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 1);

    await page
      .getByRole('textbox', { name: 'Search', exact: true })
      .last()
      .fill('Keep my current search');
    holdBoard = false;
    await pending.shift()!();
    await page.getByRole('button', { name: 'Board: Off-page board', exact: true }).last().waitFor();

    assert.equal(
      await page.getByRole('textbox', { name: 'Search', exact: true }).last().inputValue(),
      'Keep my current search',
      'late selection preserves newer search text',
    );

    await page.getByRole('button', { name: 'Column: All columns', exact: true }).last().click();
    await page.getByRole('button', { name: 'Load more destinations', exact: true }).click();
    holdSchedule = width >= 600;
    await page.getByRole('button', { name: 'Off-page column', exact: true }).click();
    await page
      .getByRole('button', { name: 'Column: Off-page column', exact: true })
      .last()
      .waitFor();
    const tagButton = page.getByRole('button', { name: 'Tag: All tags', exact: true }).last();

    if (holdSchedule) {
      await expect.poll(() => pendingSchedule.length).toBe(1);
      const before = await tagButton.boundingBox();
      assert(before);
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
      await page.mouse.down();
      holdSchedule = false;
      await pendingSchedule.shift()!();
      await expect(page.getByLabel('Schedule entry window')).toBeVisible();
      const after = await tagButton.boundingBox();
      await page.mouse.up();
      assert(after);
      assert.equal(after.y, before.y, 'schedule completion must not move a pressed filter');
    } else {
      await tagButton.click();
    }
    await page
      .getByRole('textbox', { name: 'Search tag destinations', exact: true })
      .fill('Off-page');

    const combinedResponse = page.waitForResponse(
      (response) => {
        const url = new URL(response.url());

        return (
          url.pathname === '/api/v1/agenda/schedule' &&
          url.searchParams.get('boardId') === '77' &&
          url.searchParams.get('columnName') === 'Off-page column' &&
          url.searchParams.get('tag') === 'Off-page tag'
        );
      },
      { timeout: 8000 },
    );

    await page.getByRole('button', { name: 'Off-page tag', exact: true }).click();
    await closeFilters();
    await page.waitForFunction(() =>
      document
        .querySelector<HTMLElement>('.scheduler-filter-summary')
        ?.textContent.includes('Tag: Off-page tag'),
    );
    await combinedResponse;

    assert(requests.some((value) => value?.includes('/tags?') && value?.includes('q=Off-page')));

    assert(
      requests.some(
        (value) =>
          value?.includes('/agenda/schedule?') &&
          value?.includes('boardId=77') &&
          new URL(value, origin).searchParams.get('timeZoneId') === 'America/New_York' &&
          value?.includes('columnName=Off-page') &&
          value?.includes('tag=Off-page'),
      ),
    );

    assert(
      requests
        .filter((value) => /\/(boards|tags)(?:\?|$)/.test(value))
        .every((value) => new URL(value, origin).searchParams.get('pageSize') === '50'),
      'Collection routes use bounded page queries, never array catalogs',
    );

    assert.equal(await page.getByText('Stale startup board', { exact: true }).count(), 0);

    holdDetails = true;
    await page.getByText('Event 1', { exact: true }).first().click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 1);

    await page.evaluate(() => window.schedulerFixture.replaceOwner());
    await pending.shift()!();
    await page.waitForTimeout(100);

    assert.equal(
      await page.evaluate(() => window.schedulerFixture.opened.length),
      0,
      'late previous-account detail is discarded',
    );

    assert.equal(
      await page.locator('.scheduler-filter-summary').count(),
      0,
      'previous owner filters are hidden/reset',
    );

    await page.getByText('Event 1', { exact: true }).first().click();
    await page.waitForTimeout(40);
    await page.getByText('Event 2', { exact: true }).first().click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 2);

    await pending.pop()!();
    await page.waitForTimeout(80);
    await pending.pop()!();
    await page.waitForTimeout(80);

    assert.deepEqual(
      await page.evaluate(() => window.schedulerFixture.opened.map((task) => task.id)),
      [2],
      'older click cannot replace the latest draft',
    );

    holdDetails = false;
    wrongDetail = true;
    await page.getByText('Event 1', { exact: true }).first().click();
    await page.getByText(/does not match this scheduled entry/).waitFor();

    assert.equal(await page.evaluate(() => window.schedulerFixture.opened.length), 1);

    wrongDetail = false;

    holdDetails = true;
    await page.getByText('Event 1', { exact: true }).first().click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 1);

    await page
      .getByRole('button', { name: /^Create task / })
      .first()
      .click();
    await page.waitForFunction(() => window.schedulerFixture.drafts.length === 1);
    await pending.shift()!();
    await page.waitForTimeout(80);

    assert.equal(
      await page.evaluate(() => window.schedulerFixture.opened.length),
      1,
      'late detail cannot replace a newer create draft',
    );

    holdDetails = false;
    holdBoard = true;
    await page
      .getByRole('button', { name: /^Create task / })
      .first()
      .click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 1);

    await page.getByText('Event 2', { exact: true }).first().click();
    await page.waitForFunction(() => window.schedulerFixture.opened.length === 2);
    holdBoard = false;
    await pending.shift()!();
    await page.waitForTimeout(80);

    assert.equal(
      await page.evaluate(() => window.schedulerFixture.drafts.length),
      1,
      'late creation cannot replace the newer opened task',
    );

    await filters();
    holdBoard = true;
    await page.getByRole('button', { name: 'Board: All boards', exact: true }).last().click();
    await page.getByRole('button', { name: 'First board', exact: true }).click();
    await page.waitForTimeout(40);

    assert.equal(pending.length, 1);

    await page.evaluate(() => window.schedulerFixture.setWorkspace(2));
    await pending.shift()!();
    await page.waitForTimeout(100);
    holdBoard = false;
    await page.getByRole('button', { name: 'Board: All boards', exact: true }).last().waitFor();

    assert.equal(
      await page.locator('.scheduler-filter-summary').count(),
      0,
      'late old-workspace selection cannot replace current filters',
    );

    await closeFilters();

    detailFailure = true;
    await page.getByText('Event 1', { exact: true }).first().click();
    await page.getByText(/Private previous-owner detail error/).waitFor();
    detailFailure = false;
    await page.evaluate(() => window.schedulerFixture.replaceOwner());

    let immediate = await page.evaluate(() => window.schedulerFixture.immediateSnapshots.at(-1));

    assert(
      !immediate!.text!.includes('Private previous-owner detail error'),
      'old private detail error hidden in replacement DOM before passive effects',
    );

    assert(
      !immediate!.actions.some((value: string | null) => value?.includes('Check schedule again')),
      'old retry action hidden immediately',
    );

    await page.getByText('Event 1', { exact: true }).first().waitFor();

    incomplete = true;
    await page.evaluate(() => window.schedulerFixture.replaceOwner());
    await page
      .getByRole('button', { name: 'Continue loading scheduled entries', exact: true })
      .waitFor();
    incomplete = false;
    await page.evaluate(() => window.schedulerFixture.setWorkspace(3));
    immediate = await page.evaluate(() => window.schedulerFixture.immediateSnapshots.at(-1));

    assert(
      !immediate!.text!.includes('8765') &&
        !immediate!.text!.includes('This calendar is incomplete'),
      'old count/continuation hidden immediately',
    );

    assert(
      !immediate!.actions.some((value: string | null) =>
        value?.includes('Continue loading scheduled entries'),
      ),
      'old continuation control hidden immediately',
    );

    await page.getByText('Event 1', { exact: true }).first().waitFor();

    await filters();
    boardFailure = true;
    await page.getByRole('button', { name: 'Board: All boards', exact: true }).last().click();
    await page.getByRole('button', { name: 'First board', exact: true }).click();
    await page
      .getByText(/Private previous-owner filter error/)
      .last()
      .waitFor();
    boardFailure = false;
    await page.evaluate(() => window.schedulerFixture.replaceOwner());
    immediate = await page.evaluate(() => window.schedulerFixture.immediateSnapshots.at(-1));

    assert(
      !immediate!.text!.includes('Private previous-owner filter error'),
      'old filter error hidden immediately',
    );

    assert(
      !immediate!.text!.includes('Loading selected schedule filter'),
      'old filter busy message hidden immediately',
    );

    holdBoard = true;
    await page.getByRole('button', { name: 'Board: All boards', exact: true }).last().click();
    await page.getByRole('button', { name: 'First board', exact: true }).click();
    await page.getByText('Loading selected schedule filter...', { exact: true }).last().waitFor();

    assert.equal(pending.length, 1);

    await page.evaluate(() => window.schedulerFixture.replaceOwner());
    immediate = await page.evaluate(() => window.schedulerFixture.immediateSnapshots.at(-1));

    assert(
      !immediate!.text!.includes('Loading selected schedule filter'),
      'active previous-owner busy state hidden before passive cleanup',
    );

    holdBoard = false;
    await pending.shift()!();
    await closeFilters();

    for (const mode of ['missing-tags', 'unavailable', 'legacy']) {
      capability = mode;
      await page.evaluate(() => window.schedulerFixture.replaceOwner());
      await page.waitForTimeout(60);

      const result = await page.evaluate(async () => {
        try {
          return { items: (await window.schedulerFixture.tags('Legacy')).items };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      });

      assert(
        result.error,
        'Missing capability, retired server and dependency failures cannot fall back to array tags',
      );

      if (mode === 'legacy') {
        const before = requests.filter((value) => value?.includes('/agenda/schedule?')).length;

        const schedule = await page.evaluate(async () => {
          try {
            await window.schedulerFixture.schedule();

            return {};
          } catch (error) {
            return { error: error instanceof Error ? error.message : String(error) };
          }
        });

        assert(schedule.error, 'Retired servers cannot return a full-window schedule fallback');

        assert.equal(
          requests.filter((value) => value?.includes('/agenda/schedule?')).length,
          before,
          'Absent capability sends no schedule collection request',
        );
      }
    }

    assert.equal(requests.filter((value) => value.endsWith('/tags')).length, 0);

    assert.equal(
      await page.getByRole('textbox', { name: 'Existing task draft' }).inputValue(),
      'Keep my latest draft',
    );

    capability = 'modern';
    await page.goto(`${origin}/fixture?columnOwner=1`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Column: First column', exact: true }).waitFor();
    holdBoard = true;
    await page.evaluate(() => window.schedulerFixture.replaceColumn());
    immediate = await page.evaluate(() => window.schedulerFixture.immediateSnapshots.at(-1));

    assert(
      !immediate!.actions.some((value: string | null) => value?.includes('Column: First column')),
      'same-board replacement never renders the preceding column before effects',
    );

    await page.getByText('Loading selected schedule filter...', { exact: true }).waitFor();

    assert.equal(pending.length, 1);

    holdBoard = false;
    await pending.shift()!();
    await page.getByRole('button', { name: 'Column: Off-page column', exact: true }).waitFor();

    assert.deepEqual(errors, []);

    console.log(
      `Scheduler ${width}px: canonical pages, selected metadata, owner/click isolation and no retired-server fallback passed.`,
    );
  });
}
