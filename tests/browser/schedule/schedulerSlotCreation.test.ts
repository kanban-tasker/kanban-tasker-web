import { expect } from '@playwright/test';
import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';
import { test } from '../../support/playwright';
import { deferred } from '../../support/transport';

test.use({ timezoneId: 'America/Detroit' });

function fallAppointments(): ScheduleOccurrenceDto[] {
  const appointment = (id: string, taskId: number, from: string, to: string): ScheduleOccurrenceDto => ({
    id, taskId, title: id, boardId: 1, workspaceId: 1, workspaceName: 'Workspace', boardName: 'Board',
    projectionOrdinal: taskId, sourceType: 'Task', descriptionPreview: '', columnName: 'Open', tags: '',
    priority: 'None', colorKey: '', kind: 'WorkBlock', isAllDay: false, isCompleted: false,
    isArchived: false, isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
    startsAt: `2026-11-01T${from}:00Z`, endsAt: `2026-11-01T${to}:00Z`,
  });
  return [appointment('Ends at rollback', 1, '05:30', '06:00'), appointment('Nearby', 2, '05:35', '05:45')];
}

for (const example of [
  { date: '2026-03-08', time: '3:30 AM', slots: 46, start: '07:30', end: '08:00', keyboard: false },
  { date: '2026-11-01', time: '1:30 AM', slots: 48, start: '05:30', end: '06:00', keyboard: false },
  { date: '2026-11-15', time: '10:00 AM', slots: 48, start: '15:00', end: '15:30', keyboard: true },
]) {
  test(`creating a task from the ${example.time} slot on ${example.date}`, async ({ context, page, vite, origin }) => {
    const html = await vite.transformIndexHtml('/fixture',
      '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>');
    await context.addInitScript(base => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base };
    }, origin);
    await page.clock.setFixedTime(new Date(`${example.date}T18:00:00Z`));
    let pauseRefresh = false;
    const release = deferred<void>();
    await page.route('**/*', async route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
      if (!pathname.startsWith('/api/')) return route.continue();
      if (pauseRefresh && pathname.endsWith('/schedule')) await release.promise;
      if (pathname.endsWith('/capabilities')) return route.fulfill({ json: {
        version: 1, defaultPageSize: 50, maxPageSize: 100,
        collections: ['boards', 'configured-columns', 'schedule', 'schedule-occurrence-ordinals',
          'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors'],
      } });
      const board = { id: 1, workspaceId: 1, name: 'Board' };
      if (pathname.endsWith('/boards/1/metadata')) return route.fulfill({ json: board });
      if (pathname.endsWith('/configured-columns/selection')) return route.fulfill({ json: {
        selected: null, defaultCategory: 'Open', collectionVersion: 'v1',
      } });
      const items = pathname.endsWith('/boards') ? [board]
        : pathname.endsWith('/schedule') && example.date === '2026-11-01' ? fallAppointments() : [];
      return route.fulfill({ json: { items, totalCount: items.length, nextCursor: null, collectionVersion: 'v1',
        projectionId: '33333333-2222-1111-aaaa-777777777777' } });
    });
    await page.goto(`${origin}/fixture`);

    const day = page.locator('.scheduler-day-column.today');
    await expect(day.getByRole('button', { name: /^Create task / })).toHaveCount(example.slots);
    await expect(page.locator('.scheduler-hour-slot[tabindex="0"]')).toHaveCount(1);
    if (example.date === '2026-03-08') {
      const beforeClockChange = day.getByRole('button', { name: /, 1:30 AM$/ });
      await beforeClockChange.press('ArrowDown');
      await expect(day.getByRole('button', { name: /, 3:00 AM$/ })).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(beforeClockChange).toBeFocused();
    }
    const slot = day.getByRole('button', { name: new RegExp(`, ${example.time}$`) });
    if (example.keyboard) {
      await page.setViewportSize({ width: 390, height: 844 });
      const scroll = page.locator('.scheduler-time-scroll');
      await scroll.evaluate(element => { element.scrollLeft = element.scrollWidth; });
      expect(await scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
      const bounds = await scroll.boundingBox();
      for (const label of ['.scheduler-time-gutter', '.scheduler-time-corner']) {
        const pinned = await scroll.locator(label).boundingBox();
        expect(Math.abs(pinned!.x - bounds!.x)).toBeLessThan(2);
      }

      await slot.focus();
      await expect(slot).toBeInViewport();
      await expect(page.getByText('No scheduled tasks in this range.')).toBeVisible();
      await expect(page.locator('.scheduler-empty-state')).toHaveCSS('position', 'static');
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.scheduler-day-column').nth(1).getByRole('button', { name: /, 10:00 AM$/ })).toBeFocused();
      await page.keyboard.press('ArrowLeft');
      await expect(slot).toBeFocused();
      await expect(slot).toHaveAttribute('tabindex', '0');
      await expect(page.locator('.scheduler-hour-slot[tabindex="0"]')).toHaveCount(1);
      expect(await page.evaluate(() => window.schedulerFixture.drafts)).toHaveLength(0);
      await page.setViewportSize({ width: 320, height: 568 });
      await page.keyboard.press('End');
      const last = day.getByRole('button', { name: /, 11:30 PM$/ });
      await expect(last).toBeFocused();
      await last.click({ trial: true, timeout: 4000 });
      await page.keyboard.press('Home');
      const first = day.getByRole('button', { name: /, 12:00 AM$/ });
      await expect(first).toBeFocused();
      await first.click({ trial: true, timeout: 4000 });
      await page.setViewportSize({ width: 390, height: 844 });
      await slot.focus();
      await page.keyboard.press('ArrowRight');
      const readPosition = () => scroll.evaluate(el => [el.scrollLeft, el.scrollTop]);
      const position = await readPosition();
      expect(position.every(offset => offset > 0)).toBe(true);
      pauseRefresh = true;
      await page.evaluate(() => window.schedulerFixture.refreshAgenda());
      try {
        await expect(page.locator('.scheduler-loading')).toBeVisible();
        await expect(page.locator('.scheduler-grid-content')).toHaveAttribute('inert', '');
        await expect(page.getByRole('button', { name: /^Create task / })).toHaveCount(0);
      } finally {
        release.resolve();
      }
      await expect(page.locator('.scheduler-loading')).toBeHidden();
      expect(await readPosition()).toEqual(position);
      await expect(page.locator('.scheduler-day-column').nth(1).getByRole('button', { name: /, 10:00 AM$/ })).toHaveAttribute('tabindex', '0');
      await slot.focus();
      await page.keyboard.press('Enter');
    } else {
      await slot.click({ position: { x: 2, y: 2 } });
    }

    const start = `${example.date}T${example.start}:00.000Z`;
    const end = `${example.date}T${example.end}:00.000Z`;
    await expect.poll(() => page.evaluate(() =>
      window.schedulerFixture.drafts.map(({ dueAt, startAt, endAt }) => ({ dueAt, startAt, endAt })),
    )).toEqual([{ dueAt: start, startAt: start, endAt: end }]);

    if (example.date === '2026-11-01') {
      const first = day.locator('.schedule-event').filter({ hasText: 'Ends at rollback' });
      const nearby = day.locator('.schedule-event').filter({ hasText: 'Nearby' });
      await expect(first.locator('.schedule-event-time')).toHaveText(/1:30 AM GMT-4.*1:00 AM GMT-5/);
      await expect(first).toHaveCSS('height', '28px');
      const left = await first.boundingBox();
      const right = await nearby.boundingBox();
      expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
      await first.click({ trial: true });
      await nearby.click({ trial: true });
    }
  });
}
