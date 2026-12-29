import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HomePage } from '../../src/features/home/HomePage';
import type { TodayOverviewRead } from '../../src/models/agendaPaging';
import type { AgendaTaskDto } from '../../src/models/kanban';
import type { CollectionPage } from '../../src/models/paging';
import { apiDouble, deferred } from '../support/transport';

const emptyPage: CollectionPage<AgendaTaskDto> = {
  items: [], totalCount: 0, nextCursor: null, collectionVersion: 'v1',
};
const emptyOverview: TodayOverviewRead = {
  kind: 'paged',
  summary: {
    dueTodayCount: 0, overdueCount: 0, highPriority: [], upcoming: [],
    listItemsDueToday: [], collectionVersion: 'v1',
  },
};
const props = {
  agendaAllWorkspaces: false, boards: [], columnsByBoard: new Map(),
  onOpenListItem: vi.fn(), onOpenTask: vi.fn(), onStartTask: vi.fn(),
  selectedWorkspaceId: 0, tagCatalog: [], taskLists: [], tasks: [],
};

it('shows loading continuously from workspace discovery through both initial task pages', async () => {
  const summary = deferred<TodayOverviewRead>();
  const due = deferred<CollectionPage<AgendaTaskDto>>();
  const overdue = deferred<CollectionPage<AgendaTaskDto>>();
  const read = vi.fn(() => summary.promise);
  const api = apiDouble({
    getTodayOverview: read,
    getAgendaTasksPage: section => section === 'today-due' ? due.promise : overdue.promise,
  });
  const { rerender } = render(<HomePage {...props} api={api} workspaceReady={false} />);

  expect(screen.getByRole('status').textContent).toContain("Loading today's agenda");
  expect(screen.getByRole('status').closest('[aria-busy="true"]')).toBeNull();
  expect(document.querySelector('.today-layout')?.getAttribute('aria-busy')).toBe('true');
  expect(screen.queryByText(/all caught up/)).toBeNull();
  expect(read).not.toHaveBeenCalled();

  rerender(<HomePage {...props} api={api} workspaceReady selectedWorkspaceId={6} />);
  await act(async () => summary.resolve(emptyOverview));

  expect(screen.getByRole('status', { name: "Loading today's agenda" }).textContent).toContain("Loading today's agenda");
  expect(screen.queryByText(/all caught up/)).toBeNull();

  await act(async () => due.resolve(emptyPage));
  expect(screen.getByText("Loading today's agenda...")).toBeTruthy();

  await act(async () => overdue.resolve(emptyPage));
  await waitFor(() => expect(screen.queryByText("Loading today's agenda...")).toBeNull());
  expect(screen.getByText(/all caught up/)).toBeTruthy();
});

it('distinguishes an empty workspace catalog from pending discovery', () => {
  const open = vi.fn();
  render(<HomePage {...props} api={apiDouble({})} workspaceReady onOpenWorkspaces={open} />);

  expect(screen.queryByText(/all caught up/)).toBeNull();
  expect(screen.queryByText("Loading today's agenda...")).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open workspaces' }));
  expect(open).toHaveBeenCalledOnce();
});

it('shows discovery failure and a retry without claiming an empty agenda', () => {
  const retry = vi.fn();
  render(<HomePage {...props} api={apiDouble({})} workspaceReady={false}
    workspaceError="Workspaces unavailable" onRetryWorkspace={retry} />);

  expect(screen.queryByText(/all caught up/)).toBeNull();
  expect(screen.queryByText("Loading today's agenda...")).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry workspaces' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('ends loading on an initial section failure without showing all caught up', async () => {
  const api = apiDouble({
    getTodayOverview: async () => emptyOverview,
    getAgendaTasksPage: async () => { throw new Error('Task pages unavailable'); },
  });
  render(<HomePage {...props} api={api} selectedWorkspaceId={6} />);

  await screen.findByText('Your agenda is unavailable. Retry to check what needs your attention.');
  expect(screen.queryByText("Loading today's agenda...")).toBeNull();
  expect(screen.queryByText(/all caught up/)).toBeNull();
});

it('keeps a failed section and its recovery visible while its sibling is pending', async () => {
  const sibling = deferred<CollectionPage<AgendaTaskDto>>();
  const api = apiDouble({
    getTodayOverview: async () => emptyOverview,
    getAgendaTasksPage: async section => {
      if (section === 'today-due') throw new Error('Due page unavailable');
      return sibling.promise;
    },
  });
  render(<HomePage {...props} api={api} selectedWorkspaceId={6} />);

  await screen.findByText('Due page unavailable');
  expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
  expect(screen.queryByText(/all caught up/)).toBeNull();
  await act(async () => sibling.resolve(emptyPage));
  expect(screen.getByText('Due page unavailable')).toBeTruthy();
});
