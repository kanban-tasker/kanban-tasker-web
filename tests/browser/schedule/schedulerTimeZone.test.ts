import { expect } from '@playwright/test';
import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';
import { test } from '../../support/playwright';

test('changing timezone replaces the scheduler projection and rejects its old results', async ({ context, page, vite, origin }) => {
  const html = await vite.transformIndexHtml('/fixture',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/fixtures/schedulerFilters.tsx"></script></body></html>');
  await context.addInitScript(base => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: base, VITE_GOOGLE_SIGN_IN_ENABLED: 'false' };
  }, origin);
  const cdp = await context.newCDPSession(page);
  await page.clock.install({ time: new Date('2026-11-01T04:00:00Z') });
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Detroit' });
  const requests: URL[] = [];
  let releaseOld: (() => Promise<void>) | undefined;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/capabilities')) return route.fulfill({ json: {
      version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: ['schedule', 'schedule-occurrence-ordinals', 'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors'],
    } });
    if (url.pathname.endsWith('/schedule')) {
      requests.push(url);
      const detroit = url.searchParams.get('timeZoneId') === 'America/Detroit';
      const item: ScheduleOccurrenceDto = {
        id: detroit ? 'detroit' : 'los-angeles', taskId: detroit ? 1 : 2, projectionOrdinal: 1,
        title: detroit ? 'Detroit appointment' : 'Los Angeles appointment', workspaceId: 1, boardId: 1,
        sourceType: 'Task', workspaceName: 'Workspace', boardName: 'Board', columnName: 'Open',
        descriptionPreview: '', tags: '', priority: 'None', colorKey: '', kind: 'WorkBlock', isAllDay: false,
        isCompleted: false, isArchived: false, isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
        startsAt: '2026-11-03T18:00:00Z', endsAt: '2026-11-03T19:00:00Z',
      };
      const reply = () => route.fulfill({ json: { items: [item], nextCursor: null, collectionVersion: 'v1', totalCount: 1,
        projectionId: detroit ? '33333333-2222-1111-aaaa-777777777777' : '44444444-2222-1111-aaaa-777777777777' } });
      if (detroit) {
        releaseOld = reply;
        return;
      }
      return reply();
    }
    return route.fulfill({ json: { items: [], nextCursor: null, collectionVersion: 'v1' } });
  });
  await page.goto(`${origin}/fixture`);
  await expect.poll(() => requests.length).toBe(1);

  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => requests.length).toBe(2);
  const current = requests[1];
  expect(current.searchParams.get('timeZoneId')).toBe('America/Los_Angeles');
  expect(current.searchParams.get('projectionId')).toBeNull();
  expect(current.searchParams.get('cursor')).toBeNull();
  expect(current.searchParams.get('from')).toBe('2026-11-01T00:00:00-07:00');
  expect(current.searchParams.get('to')).toBe('2026-11-08T00:00:00-08:00');
  const visibleAppointments = page.locator('.scheduler-day-column .schedule-event strong');
  await expect(visibleAppointments).toHaveText(['Los Angeles appointment']);
  expect(releaseOld).toBeDefined();
  await releaseOld!();
  await page.clock.runFor(50);
  await expect(visibleAppointments).toHaveText(['Los Angeles appointment']);
  await expect(page.getByText('Loading schedule...', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
