import { expect } from '@playwright/test';
import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';
import { test, type Page } from '../../support/playwright';
import type { ViteDevServer } from 'vite';

test.use({ timezoneId: 'America/Detroit' });

async function openSchedule(page: Page, vite: ViteDevServer, origin: string, now: string, items: ScheduleOccurrenceDto[]) {
  const html = await vite.transformIndexHtml('/fixture',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>');
  await page.addInitScript(base => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base };
  }, origin);
  await page.clock.setFixedTime(new Date(now));
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname.endsWith('/capabilities')) return route.fulfill({ json: {
      version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: ['schedule', 'schedule-occurrence-ordinals', 'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors'],
    } });
    const pageItems = pathname.endsWith('/schedule') ? items : [];
    return route.fulfill({ json: { items: pageItems, totalCount: pageItems.length, nextCursor: null, collectionVersion: 'v1',
      projectionId: '33333333-2222-1111-aaaa-777777777777' } });
  });
  await page.goto(`${origin}/fixture`);
}

test.describe('Kathmandu Month', () => {
  test.use({ timezoneId: 'Asia/Kathmandu' });
  test('23:45 Due and Start stay on Thursday while overnight work spans Friday', async ({ page, vite, origin }) => {
    const due: ScheduleOccurrenceDto = {
      id: 'late-due', taskId: 1, projectionOrdinal: 1, title: 'Late due', kind: 'Due', workspaceId: 1, boardId: 1,
      sourceType: 'Task', descriptionPreview: '', workspaceName: 'Workspace', boardName: 'Board', columnName: 'Open',
      tags: '', priority: 'None', colorKey: '', isAllDay: false, isCompleted: false, isArchived: false,
      isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
      startsAt: '2026-11-12T18:00:00Z', endsAt: '2026-11-12T18:30:00Z',
    };
    const start = { ...due, id: 'late-start', taskId: 2, projectionOrdinal: 2, title: 'Late start', kind: 'Start' as const };
    const work = { ...due, id: 'night', taskId: 3, projectionOrdinal: 3, title: 'Overnight work', kind: 'WorkBlock' as const,
      isAllDay: true, taskStartAt: due.startsAt, taskEndAt: due.endsAt,
      startsAt: '2026-11-11T18:15:00Z', endsAt: '2026-11-13T18:15:00Z' };
    await openSchedule(page, vite, origin, due.startsAt, [due, start, work]);
    await page.getByRole('combobox', { name: 'View' }).click();
    await page.getByRole('option', { name: 'Month', exact: true }).click();
    const cell = (date: string) => page.locator('.scheduler-month-cell').filter({
      has: page.getByRole('button', { name: `Create task on ${date}`, exact: true }),
    });
    for (const marker of [due, start]) {
      await expect(cell('Thursday, November 12, 2026').getByText(marker.title, { exact: true })).toBeVisible();
      await expect(page.getByText(marker.title, { exact: true })).toHaveCount(1);
    }
    await expect(cell('Friday, November 13, 2026').locator('.scheduler-month-appointments')).toBeEmpty();
    await expect(page.locator('.scheduler-month-range').filter({ hasText: work.title })).toHaveCSS('grid-column', '5 / 7');
  });
});

for (const scenario of [
  { zone: 'America/Detroit', start: '2026-11-01T05:45:00Z', minute: 105, rollback: 60 },
  { zone: 'Europe/Berlin', start: '2026-10-25T00:45:00Z', minute: 165, rollback: 120 },
  { zone: 'Australia/Lord_Howe', start: '2026-04-04T14:45:00Z', minute: 105, rollback: 90 },
]) {
  test.describe(scenario.zone, () => {
    test.use({ timezoneId: scenario.zone });
    for (const kind of ['Due', 'Start'] as const) {
      test(`rollback anchors one ${kind} marker and splits a work block`, async ({ page, vite, origin }) => {
        const start = Date.parse(scenario.start);
        const marker: ScheduleOccurrenceDto = {
          id: 'marker', projectionOrdinal: 1, taskId: 1, workspaceId: 1, boardId: 1, title: 'Marker',
          sourceType: 'Task', descriptionPreview: '', workspaceName: 'Workspace', boardName: 'Board', columnName: 'Open',
          tags: '', priority: 'None', colorKey: '', kind, isAllDay: false, isCompleted: false, isArchived: false,
          isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
          startsAt: scenario.start, endsAt: new Date(start + 30 * 60_000).toISOString(),
        };
        const work: ScheduleOccurrenceDto = { ...marker, id: 'work', projectionOrdinal: 2, taskId: 2,
          title: 'Shift', kind: 'WorkBlock', endsAt: new Date(start + 20 * 60_000).toISOString() };
        await openSchedule(page, vite, origin, scenario.start, [marker, work]);

        const cards = page.locator('.scheduler-day-column .schedule-event');
        const point = cards.filter({ hasText: marker.title });
        const segments = cards.filter({ hasText: work.title });
        const top = (minute: number) => `${minute * 64 / 60 + 2}px`;
        await expect(point).toHaveCount(1);
        await expect(point).toHaveCSS('top', top(scenario.minute));
        await expect(segments).toHaveCount(2);
        await expect(segments.nth(0)).toHaveCSS('top', top(scenario.rollback));
        await expect(segments.nth(1)).toHaveCSS('top', top(scenario.minute));
        await point.click({ trial: true });
      });
    }
  });
}

test.describe('overnight work on Lord Howe Island', () => {
  test.use({ timezoneId: 'Australia/Lord_Howe', locale: 'en-US' });

  test('distinguishes both 1:45 AM endpoints after the half-hour rollback', async ({ page, vite, origin }) => {
    const items = ['2026-04-04T14:45:00Z', '2026-04-04T15:15:00Z'].map((end, index): ScheduleOccurrenceDto => ({
      id: `overnight-${index}`, title: `Overnight shift ${index + 1}`, projectionOrdinal: index + 1, taskId: index + 1,
      workspaceId: 1, boardId: 1, workspaceName: 'Workspace', boardName: 'Board', columnName: 'Open',
      kind: 'WorkBlock', sourceType: 'Task', isAllDay: true, priority: 'None', tags: '', descriptionPreview: '', colorKey: '',
      isCompleted: false, isArchived: false, isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
      startsAt: '2026-04-04T13:00:00Z', endsAt: '2026-04-05T13:30:00Z',
      taskStartAt: '2026-04-04T12:00:00Z', taskEndAt: end,
    }));
    await openSchedule(page, vite, origin, '2026-04-05T01:30:00Z', items);

    for (const [index, endOffset] of ['GMT+11', 'GMT+10:30'].entries()) {
      const card = page.getByRole('button').filter({ hasText: items[index].title });
      const label = `Work Apr 4, 11:00 PM GMT+11-Apr 5, 1:45 AM ${endOffset}`;
      await expect(card.locator('.schedule-event-time')).toHaveText(label);
      await expect(card).toHaveAccessibleName(`${label} ${items[index].title}`);
    }
  });
});

for (const date of ['2026-03-08', '2026-11-01']) {
  test(`Detroit scheduler grid uses wall time on ${date}`, async ({ context, page, vite, origin }) => {
    const html = await vite.transformIndexHtml('/fixture',
      '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>');
    await context.addInitScript(base => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base };
    }, origin);
    await page.clock.setFixedTime(new Date(`${date}T17:00:00Z`));
    const fall = date === '2026-11-01';
    const base: ScheduleOccurrenceDto = {
      id: 'nine', projectionOrdinal: 1, taskId: 1, workspaceId: 1, boardId: 1, title: 'Nine o’clock appointment',
      sourceType: 'Task', descriptionPreview: '', workspaceName: 'Workspace', boardName: 'Board', columnName: 'Open',
      tags: '', priority: 'None', colorKey: '', kind: 'WorkBlock', isAllDay: false,
      isCompleted: false, isArchived: false, isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
      startsAt: `${date}T${fall ? '14' : '13'}:00:00Z`, endsAt: `${date}T${fall ? '15' : '14'}:00:00Z`,
    };
    const items = [base];
    if (fall) {
      for (const [index, utcHour] of ['05', '06'].entries()) {
        items.push({ ...base, id: `fold-${index}`, taskId: 3 + index, projectionOrdinal: 3 + index,
          title: `Repeated appointment ${index}`, startsAt: `${date}T${utcHour}:15:00Z`, endsAt: `${date}T${utcHour}:45:00Z` });
      }
    }
    if (fall) items.push({ ...base, id: 'mon-tue', projectionOrdinal: 2, taskId: 2, title: 'Monday and Tuesday',
      isAllDay: true, startsAt: '2026-11-02T05:00:00Z', endsAt: '2026-11-04T05:00:00Z',
      taskStartAt: '2026-11-02T05:00:00Z', taskEndAt: '2026-11-04T05:00:00Z' });
    const nightShift: ScheduleOccurrenceDto = {
      ...base, id: 'night-shift', taskId: 9, projectionOrdinal: 9, title: 'Overnight handoff',
      isAllDay: true, startsAt: '2026-11-01T04:00:00Z', endsAt: '2026-11-03T05:00:00Z',
      taskStartAt: '2026-11-02T04:00:00Z', taskEndAt: '2026-11-02T06:00:00Z',
    };
    const previousNight = {
      ...nightShift, id: 'previous-night', taskId: 10, projectionOrdinal: 10, title: 'Previous night',
      startsAt: '2026-10-31T04:00:00Z', endsAt: '2026-11-02T05:00:00Z',
      taskStartAt: '2026-11-01T03:00:00Z', taskEndAt: '2026-11-01T05:00:00Z',
    };
    await page.route('**/*', async route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
      if (!pathname.startsWith('/api/')) return route.continue();
      if (pathname.endsWith('/capabilities')) return route.fulfill({ json: {
        version: 1, defaultPageSize: 50, maxPageSize: 100,
        collections: ['schedule', 'schedule-occurrence-ordinals', 'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors'],
      } });
      const result = pathname.endsWith('/schedule') ? [...items] : [];
      if (fall && pathname.endsWith('/schedule')) {
        const params = new URL(route.request().url()).searchParams;
        const from = params.get('from');
        const to = params.get('to');
        result.push({ ...previousNight, startsAt: from && Date.parse(from) > Date.parse(previousNight.startsAt) ? from : previousNight.startsAt });
        result.push({ ...nightShift, endsAt: to && Date.parse(to) < Date.parse(nightShift.endsAt) ? to : nightShift.endsAt });
      }
      return route.fulfill({ json: { items: result, nextCursor: null, totalCount: result.length, collectionVersion: 'v1',
        projectionId: '33333333-2222-1111-aaaa-777777777777' } });
    });
    await page.goto(`${origin}/fixture`);
    const appointment = page.locator('.scheduler-day-column .schedule-event').filter({ hasText: base.title });
    await expect(page.locator('.scheduler-time-gutter span').filter({ hasText: /^9\s*AM$/i })).toHaveCSS('top', '576px');
    await expect(appointment.locator('.schedule-event-time')).toHaveText('Work 9:00 AM-10:00 AM');
    await expect(appointment).toHaveCSS('top', '578px');
    await expect(appointment).toHaveCSS('height', '60px');
    if (fall) {
      const cards = page.locator('.scheduler-day-column .schedule-event').filter({ hasText: 'Repeated appointment' });
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0).locator('.schedule-event-time')).toHaveText(/1:15 AM GMT-4.*1:45 AM GMT-4/);
      await expect(cards.nth(1).locator('.schedule-event-time')).toHaveText(/1:15 AM GMT-5.*1:45 AM GMT-5/);
      const first = await cards.nth(0).boundingBox();
      const second = await cards.nth(1).boundingBox();
      expect(first!.y).toBe(second!.y);
      expect(first!.x + first!.width).toBeLessThanOrEqual(second!.x + 1);
      for (const card of await cards.all()) await card.click({ trial: true });
      const clippedCard = page.locator('.scheduler-all-day-lane .schedule-event').filter({ hasText: previousNight.title });
      const clippedTitle = clippedCard.locator('strong');
      const timeBounds = await clippedCard.locator('.schedule-event-time').boundingBox();
      const titleBounds = await clippedTitle.boundingBox();
      const cardBounds = await clippedCard.boundingBox();
      expect(titleBounds!.y).toBeGreaterThanOrEqual(timeBounds!.y + timeBounds!.height - 1);
      expect(titleBounds!.x + titleBounds!.width).toBeLessThanOrEqual(cardBounds!.x + cardBounds!.width + 1);
      const label = 'Work Nov 1, 11:00 PM-Nov 2, 1:00 AM';
      await expect(page.locator('.scheduler-all-day-range').filter({ hasText: nightShift.title }).locator('.schedule-event-time')).toHaveText(label);
      await expect(page.locator('.scheduler-all-day-range').filter({ hasText: 'Monday and Tuesday' })).toHaveCSS('grid-column', '3 / 5');
      await page.getByRole('combobox', { name: 'View' }).click();
      await page.getByRole('option', { name: 'Month', exact: true }).click();
      await expect(page.locator('.scheduler-month-range').filter({ hasText: 'Monday and Tuesday' })).toHaveCSS('grid-column', '2 / 4');
      await expect(page.locator('.scheduler-month-range').filter({ hasText: nightShift.title }).locator('.schedule-event-time')).toHaveText(label);
      await page.getByRole('combobox', { name: 'View' }).click();
      await page.getByRole('option', { name: 'Day', exact: true }).click();
      await expect(page.locator('.scheduler-all-day-lane .schedule-event').filter({ hasText: nightShift.title }).locator('.schedule-event-time')).toHaveText(label);
    }
  });
}
