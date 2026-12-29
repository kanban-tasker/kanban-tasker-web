import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTodayAgenda } from '../../src/features/home/useTodayAgenda';
import type { TodayOverviewRead } from '../../src/models/agendaPaging';
import { apiDouble, deferred } from '../support/transport';
import { agendaTask } from '../support/models';

const readAnchor = () => null;

function overview(): TodayOverviewRead {
  return {
    kind: 'paged',
    summary: {
      dueTodayCount: 1000,
      overdueCount: 0,
      upcoming: [],
      highPriority: [],
      listItemsDueToday: [],
      collectionVersion: 'v1',
    },
  };
}

it('uses authoritative counts with one bounded initial read per section, then explicit continuation', async () => {
  const pages = vi.fn(async (section: string, _query: unknown, cursor: string | null) => ({
    items:
      section === 'today-due'
        ? Array.from({ length: 50 }, (_, i) => agendaTask({ id: i + (cursor ? 51 : 1) }))
        : [],
    totalCount: section === 'today-due' ? 1000 : 0,
    collectionVersion: 'v1',
    nextCursor: section === 'today-due' ? (cursor ? 'next-2' : 'next') : null,
  }));

  const api = apiDouble({ getTodayOverview: async () => overview(), getAgendaTasksPage: pages });
  const { result } = renderHook(() => useTodayAgenda(api, false, 3, 0, readAnchor));

  await waitFor(() => expect(result.current.dueToday).toHaveLength(50));

  expect(result.current.dueTodayCount).toBe(1000);
  expect(pages).toHaveBeenCalledTimes(2);

  await act(async () => {
    await result.current.duePage.more();
  });

  expect(result.current.dueToday).toHaveLength(100);
  expect(pages).toHaveBeenCalledTimes(3);
  expect(pages.mock.calls[0][1]).toMatchObject({ scope: 'current', workspaceId: 3 });
});

it('cannot publish a held old-workspace summary into the replacement owner', async () => {
  const held = deferred<TodayOverviewRead>();

  const api = apiDouble({
    getTodayOverview: (query) =>
      query.workspaceId === 3 ? held.promise : Promise.resolve(overview()),
    getAgendaTasksPage: async (section) => ({
      items: section === 'today-due' ? [agendaTask({ id: 99, workspaceId: 4 })] : [],
      totalCount: section === 'today-due' ? 1000 : 0,
      collectionVersion: 'v1',
      nextCursor: null,
    }),
  });

  const { result, rerender } = renderHook(
    ({ owner }) => useTodayAgenda(api, false, owner, 0, readAnchor),
    { initialProps: { owner: 3 } },
  );

  rerender({ owner: 4 });
  await waitFor(() => expect(result.current.dueToday[0]?.id).toBe(99));
  await act(async () => held.resolve(overview()));

  expect(result.current.dueToday[0]?.workspaceId).toBe(4);
});

it('does not show mismatched counts as a completed empty agenda', async () => {
  const api = apiDouble({
    getTodayOverview: async () => overview(),
    getAgendaTasksPage: async () => ({
      items: [],
      totalCount: 0,
      nextCursor: null,
      collectionVersion: 'v1',
    }),
  });

  const { result } = renderHook(() => useTodayAgenda(api, false, 3, 0, readAnchor));

  await waitFor(() => expect(result.current.duePage.state?.error).toMatch(/counts did not match/));

  expect(result.current.dueTodayCount).toBe(1000);
});

it('reports dependency failure without falling back to a loaded workspace subset', async () => {
  const pages = vi.fn();

  const api = apiDouble({
    getTodayOverview: async () => {
      throw new Error('Summary unavailable');
    },
    getAgendaTasksPage: pages,
  });

  const { result } = renderHook(() => useTodayAgenda(api, false, 3, 0, readAnchor));

  await waitFor(() => expect(result.current.error).toBe('Summary unavailable'));

  expect(result.current.summary).toBeUndefined();
  expect(result.current.dueTodayCount).toBeUndefined();
  expect(pages).not.toHaveBeenCalled();
});
