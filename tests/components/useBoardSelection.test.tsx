import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBoardSelection } from '../../src/features/boards/useBoardSelection';
import type { BoardDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';

function setup() {
  const metadata = vi.fn(
    async (id: number): Promise<BoardDto> => ({
      id,
      workspaceId: 6,
      name: `Authorized board ${id}`,
      notes: 'Complete notes, not a discovery preview.',
    }),
  );
  const taskPaging = vi.fn(async () => true);
  const columnPaging = vi.fn(async () => true);
  const api = apiDouble({
    supportsTaskPaging: taskPaging,
    supportsRenderedColumnPaging: columnPaging,
    getBoardMetadata: metadata,
  });
  const publish = vi.fn();
  const initialProps = { api, workspaceId: 6, accountKey: 'owner-a' };
  const hook = renderHook(
    ({ api, workspaceId, accountKey }) => useBoardSelection(api, workspaceId, accountKey, publish),
    { initialProps },
  );

  return { ...hook, api, metadata, taskPaging, columnPaging, publish, initialProps };
}

it('publishes exact editable metadata while the board owns its paged columns', async () => {
  const { result, metadata, publish } = setup();

  await act(() => result.current.select(24));

  expect(metadata).toHaveBeenCalledExactlyOnceWith(24, 6, expect.any(AbortSignal));
  expect(publish).toHaveBeenCalledExactlyOnceWith({
    board: {
      id: 24,
      workspaceId: 6,
      name: 'Authorized board 24',
      notes: 'Complete notes, not a discovery preview.',
    },
    columns: [],
  });
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBe('');
});

it.each(['tasks', 'columns'] as const)(
  'refuses unsupported %s without reading metadata',
  async (collection) => {
    const { result, metadata, taskPaging, columnPaging, publish } = setup();
    (collection === 'tasks' ? taskPaging : columnPaging).mockResolvedValue(false);

    await act(() => result.current.select(24));

    expect(result.current.error).toMatch(/does not support the required board/);
    expect(result.current.loading).toBe(false);
    expect(metadata).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  },
);

it.each(['denied', 'wrong board', 'wrong workspace'] as const)(
  'preserves selection for %s metadata',
  async (failure) => {
    const { result, metadata, publish } = setup();
    if (failure === 'denied') metadata.mockRejectedValue(new Error('No longer authorized'));
    else
      metadata.mockResolvedValue({
        id: failure === 'wrong board' ? 25 : 24,
        workspaceId: failure === 'wrong workspace' ? 7 : 6,
        name: 'Wrong selection',
      });

    await act(() => result.current.select(24));

    expect(result.current.error).toBe(
      failure === 'denied'
        ? 'No longer authorized'
        : 'Board details did not match the selected board.',
    );
    expect(result.current.loading).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  },
);

it('does not let a delayed older choice replace a newer board', async () => {
  const { result, metadata, publish } = setup();
  const held = deferred<BoardDto>();
  metadata.mockImplementationOnce(() => held.promise);
  let older!: Promise<void>;

  act(() => {
    older = result.current.select(26);
  });
  await waitFor(() => expect(metadata).toHaveBeenCalledOnce());
  expect(result.current.loading).toBe(true);
  await act(() => result.current.select(27));
  await act(async () => {
    held.resolve({ id: 26, workspaceId: 6, name: 'Older board' });
    await older;
  });

  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish.mock.calls[0][0].board.id).toBe(27);
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBe('');
});

it.each(['api', 'workspace', 'account'] as const)(
  'fences held metadata after the %s owner changes',
  async (replacement) => {
    const { result, rerender, metadata, publish, initialProps } = setup();
    const held = deferred<BoardDto>();
    metadata.mockImplementationOnce(() => held.promise);
    let pending!: Promise<void>;

    act(() => {
      pending = result.current.select(28);
    });
    await waitFor(() => expect(metadata).toHaveBeenCalledOnce());
    rerender({
      api: replacement === 'api' ? apiDouble({}) : initialProps.api,
      workspaceId: replacement === 'workspace' ? 7 : 6,
      accountKey: replacement === 'account' ? 'owner-b' : 'owner-a',
    });
    await act(async () => {
      held.resolve({ id: 28, workspaceId: 6, name: 'Former owner' });
      await pending;
    });

    expect(publish).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe('');
  },
);

it('does not publish a held selection after unmount', async () => {
  const { result, unmount, metadata, publish } = setup();
  const held = deferred<BoardDto>();
  metadata.mockImplementationOnce(() => held.promise);
  let pending!: Promise<void>;

  act(() => {
    pending = result.current.select(28);
  });
  await waitFor(() => expect(metadata).toHaveBeenCalledOnce());
  unmount();
  held.resolve({ id: 28, workspaceId: 6, name: 'Unmounted owner' });
  await pending;

  expect(publish).not.toHaveBeenCalled();
});
