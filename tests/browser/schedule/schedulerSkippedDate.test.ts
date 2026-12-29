import { expect } from '@playwright/test';
import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';
import { test } from '../../support/playwright';

test.use({ timezoneId: 'Pacific/Apia' });

test('a skipped date keeps its column, has no appointments, and can be crossed both ways', async ({ context, page, vite, origin }) => {
  const html = await vite.transformIndexHtml('/fixture',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>');
  await context.addInitScript(base => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base };
  }, origin);
  await page.clock.setFixedTime(new Date('2011-12-30T20:00:00Z')); // Saturday, December 31 in Apia.
  const appointment: ScheduleOccurrenceDto = {
    id: 'saturday', projectionOrdinal: 1, taskId: 1, boardId: 1, workspaceId: 1, title: 'Saturday appointment',
    sourceType: 'Task', descriptionPreview: '', workspaceName: '', boardName: '', columnName: 'Open', tags: '',
    priority: 'None', colorKey: '', kind: 'WorkBlock', isAllDay: false, isCompleted: false, isArchived: false,
    isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
    startsAt: '2011-12-30T19:00:00Z', endsAt: '2011-12-30T20:00:00Z',
  };
  const span = { ...appointment, id: 'span', projectionOrdinal: 2, taskId: 2, title: 'Across the date line',
    isAllDay: true, startsAt: '2011-12-29T10:00:00Z', endsAt: '2011-12-31T10:00:00Z' };
  const nextSpan = { ...span, id: 'new-year', projectionOrdinal: 3, taskId: 3, title: 'New Year planning',
    startsAt: '2011-12-30T10:00:00Z', endsAt: '2012-01-02T10:00:00Z', isRecurring: true };
  const otherAppointments = [4, 5, 6].map(taskId => ({
    ...appointment, id: `short-${taskId}`, taskId, projectionOrdinal: taskId, title: `Saturday item ${taskId}`,
  }));
  const requests: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: {
      version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: ['schedule', 'schedule-occurrence-ordinals', 'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors'],
    } });
    const isSchedule = url.pathname.endsWith('/schedule');
    if (isSchedule) requests.push(url.search);
    const items = isSchedule ? [appointment, span, nextSpan, ...otherAppointments] : [];
    return route.fulfill({ json: { items, totalCount: items.length, nextCursor: null, collectionVersion: 'v1',
      projectionId: '33333333-2222-1111-aaaa-777777777777' } });
  });
  await page.goto(`${origin}/fixture`);

  const columns = page.locator('.scheduler-day-column');
  await expect(columns).toHaveCount(7);
  await expect(columns.nth(5).getByRole('button')).toHaveCount(0);
  await expect(columns.nth(6).getByText(appointment.title)).toHaveCount(1);
  const weekSpans = page.locator('.scheduler-all-day-range').filter({ hasText: span.title });
  await expect(weekSpans).toHaveCount(2);
  await expect(weekSpans.nth(0)).toHaveCSS('grid-column', '6 / 7');
  await expect(weekSpans.nth(1)).toHaveCSS('grid-column', '8 / 9');

  const view = page.getByRole('combobox', { name: 'View' });
  await view.click();
  await page.getByRole('option', { name: 'Month', exact: true }).click();
  const lastFriday = page.locator('.scheduler-month-cell').filter({ has: page.getByRole('button', { name: 'Friday, December 30, 2011', exact: true }) });
  await expect(lastFriday.getByRole('button')).toBeDisabled();
  await expect(lastFriday.getByRole('button')).toHaveText('30');
  await expect(page.getByRole('button', { name: 'Create task on Saturday, December 31, 2011', exact: true })).toHaveText('31');
  await expect(page.locator('.scheduler-month-date').filter({ hasText: /^31$/ })).toHaveCount(1);
  const month = page.locator('.scheduler-month-view');
  const saturdayTask = month.getByRole('button', { name: new RegExp(appointment.title) });
  const monthSpans = month.locator('.scheduler-month-range').filter({ hasText: span.title });
  await expect(saturdayTask).toHaveCount(1);
  await expect(monthSpans).toHaveCount(2);

  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 800 });
    const misplacedDates = await month.evaluate(grid => {
      const headers = Array.from(grid.querySelectorAll('.scheduler-month-weekday'), el => el.getBoundingClientRect().left);
      const cells = Array.from(grid.querySelectorAll('.scheduler-month-cell'));
      return cells.filter((cell, index) => {
        const rect = cell.getBoundingClientRect();
        const weekStart = cells[index - index % 7].getBoundingClientRect();
        return Math.abs(rect.left - headers[index % 7]) > 1 || Math.abs(rect.top - weekStart.top) > 1;
      }).map(cell => cell.querySelector('button')?.textContent);
    });
    expect(misplacedDates).toEqual([]);
    for (const bar of await monthSpans.getByRole('button').all()) await bar.click({ trial: true });
    const newYear = month.getByRole('button', { name: new RegExp(nextSpan.title) }).first();
    await newYear.click({ trial: true });
    await saturdayTask.click({ trial: true });
    const titleFits = await saturdayTask.evaluate(button => {
      const title = button.querySelector('strong')!.getBoundingClientRect();
      return title.width > 20 && title.right <= button.getBoundingClientRect().right;
    });
    expect(titleFits).toBe(true);
    const bars = [await monthSpans.last().boundingBox(), await newYear.boundingBox()];
    const taskBox = await saturdayTask.boundingBox();
    expect(bars[0]!.y + bars[0]!.height).toBeLessThanOrEqual(bars[1]!.y + 1);
    expect(bars[1]!.y + bars[1]!.height).toBeLessThanOrEqual(taskBox!.y + 1);
  }
  await month.getByRole('button', { name: '+1 more', exact: true }).click();
  await expect(page.locator('.scheduler-overflow-list').getByText('Saturday item 6')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 800 });

  await view.click();
  await page.getByRole('option', { name: 'Day', exact: true }).click();
  await expect(columns.getByText(appointment.title)).toHaveCount(1);
  const previous = page.getByRole('button', { name: 'Previous', exact: true });
  const next = page.getByRole('button', { name: 'Next', exact: true });
  const beforeSkip = requests.length;
  await previous.click();
  await expect(page.getByRole('heading', { name: 'Friday, December 30, 2011' })).toBeVisible();
  await expect(page.getByText('No scheduled tasks in this range.')).toBeVisible();
  await expect(columns.getByRole('button')).toHaveCount(0);
  expect(requests).toHaveLength(beforeSkip);
  await previous.click();
  await expect(page.getByRole('heading', { name: 'Thursday, December 29, 2011' })).toBeVisible();
  await next.click();
  await expect(page.getByRole('heading', { name: 'Friday, December 30, 2011' })).toBeVisible();
  await next.click();
  await expect(page.getByRole('heading', { name: 'Saturday, December 31, 2011' })).toBeVisible();
  await expect(columns.getByText(appointment.title)).toHaveCount(1);

  await view.click();
  await page.getByRole('option', { name: 'Month', exact: true }).click();
  await next.click();
  await expect(page.getByRole('heading', { name: 'January 2012' })).toBeVisible();
  await next.click();
  await expect(page.getByRole('heading', { name: 'February 2012' })).toBeVisible();
  await view.click();
  await page.getByRole('option', { name: 'Day', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Wednesday, February 29, 2012' })).toBeVisible();
});
