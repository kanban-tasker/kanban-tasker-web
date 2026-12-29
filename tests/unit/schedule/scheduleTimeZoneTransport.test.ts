import { expect, test, vi } from 'vitest';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../../src/services/kanbanApi';

test('schedule creation and continuation carry the same named timezone and per-date offsets', async () => {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    const body = url.pathname.endsWith('/capabilities')
      ? { version: 1, defaultPageSize: 50, maxPageSize: 100, collections: ['schedule'] }
      : { items: [], collectionVersion: 'v1', nextCursor: null };
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  }));
  const api = new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'timezone-owner');
  const query = { scope: 'current' as const, workspaceId: 31, timeZoneId: 'America/Detroit',
    from: '2026-11-01T00:00:00-04:00', to: '2026-12-13T00:00:00-05:00' };

  await api.getSchedulePage(query, null, null, new AbortController().signal);
  await api.getSchedulePage(query, 'next', 'owned-projection', new AbortController().signal);

  const schedule = requests.filter(url => url.pathname.endsWith('/schedule'));
  expect(schedule).toHaveLength(2);
  for (const url of schedule) {
    expect(url.searchParams.get('timeZoneId')).toBe('America/Detroit');
    expect(url.searchParams.get('from')).toBe(query.from);
    expect(url.searchParams.get('to')).toBe(query.to);
  }
  expect(schedule[1].searchParams.get('projectionId')).toBe('owned-projection');
  expect(schedule[1].searchParams.get('cursor')).toBe('next');
});
