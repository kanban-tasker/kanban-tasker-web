import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTaskCreation } from '../../src/features/shared/useTaskCreation';
import type { BoardDto, TaskDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';

it.each(['Current column', ''])(
  'prepares the current date draft for an exact off-page destination with column %j',
  async (category) => {
    const boards = vi.fn();
    const metadata = vi.fn(async (id: number) => ({ id, workspaceId: 1, name: 'Selected board' }));
    const selection = vi.fn(async () => ({ selected: { id: 3, boardId: 77, name: category } }));
    const startTask = vi.fn();
    const prepare = vi.fn((task: TaskDto) => ({ ...task, title: 'replacement date' }));
    const api = apiDouble({
      getBoardsPage: boards,
      getBoardMetadata: metadata,
      getConfiguredColumnSelection: selection,
    });
    const { result, rerender } = renderHook(
      ({ date }) => useTaskCreation(api, 1, startTask, date),
      { initialProps: { date: 'first date' } },
    );

    rerender({ date: 'replacement date' });
    await act(() => result.current.start(prepare, 77));

    expect(boards).not.toHaveBeenCalled();
    expect(metadata).toHaveBeenCalledExactlyOnceWith(77, 1, expect.any(AbortSignal));
    expect(selection).toHaveBeenCalledExactlyOnceWith(1, 77, undefined, expect.any(AbortSignal));
    expect(prepare).toHaveBeenCalledOnce();
    expect(startTask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ boardId: 77, category, title: 'replacement date' }),
    );
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe('');
  },
);

it.each(['workspace', 'api', 'date'] as const)(
  'does not open a stale draft after the %s owner changes',
  async (replacement) => {
    const held = deferred<BoardDto>();
    const metadata = vi.fn(() => held.promise);
    const selection = vi.fn(async () => ({ selected: { id: 3, boardId: 7, name: 'Open' } }));
    const startTask = vi.fn();
    const api = apiDouble({ getBoardMetadata: metadata, getConfiguredColumnSelection: selection });
    const initialProps = { api, workspaceId: 1, contextKey: 'first date' };

    const { result, rerender } = renderHook(
      ({ api, workspaceId, contextKey }) =>
        useTaskCreation(api, workspaceId, startTask, contextKey),
      { initialProps },
    );

    let pending!: Promise<void>;

    act(() => {
      pending = result.current.start(undefined, 7);
    });
    await waitFor(() => expect(metadata).toHaveBeenCalledOnce());

    expect(result.current.busy).toBe(true);

    rerender({
      api: replacement === 'api' ? apiDouble({ ...api }) : api,
      workspaceId: replacement === 'workspace' ? 2 : 1,
      contextKey: replacement === 'date' ? 'replacement date' : 'first date',
    });

    await act(async () => {
      held.resolve({ id: 7, workspaceId: 1, name: 'Original board' });
      await pending;
    });

    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe('');
    expect(startTask).not.toHaveBeenCalled();
    expect(selection).not.toHaveBeenCalled();
  },
);
