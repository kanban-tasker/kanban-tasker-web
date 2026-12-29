import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTagWindow } from '../../src/features/tags/useTagWindow';
import { apiDouble } from '../support/transport';

const bookmark = () => null;

afterEach(() => vi.useRealTimers());

it('reopening a retired catalog with a new revision performs one initial read', async () => {
  vi.useFakeTimers();

  const read = vi.fn(async () => ({
    items: [{ id: 2, workspaceId: 1, name: 'Tag0002', colorHex: '#abcdef' }],
    totalCount: 1,
    collectionVersion: 'v1',
    nextCursor: null,
  }));
  const api = apiDouble({ supportsTagPaging: async () => true, getTagsPage: read });
  const { result, rerender } = renderHook(
    ({ enabled, revision }) => useTagWindow(api, 1, 'Tag0002', enabled, bookmark, revision),
    { initialProps: { enabled: true, revision: 0 } },
  );

  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(read).toHaveBeenCalledTimes(1);
  expect(result.current.state?.loaded).toBe(true);

  rerender({ enabled: false, revision: 0 });
  expect(result.current.state).toBeNull();
  rerender({ enabled: true, revision: 1 });
  await act(async () => vi.advanceTimersByTimeAsync(250));

  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.state?.items[0]?.id).toBe(2);

  // A later save in the same open catalog must still refresh its window.
  rerender({ enabled: true, revision: 2 });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(read).toHaveBeenCalledTimes(3);
});

it('changing query and revision together cancels the old startup and reads only the new query', async () => {
  vi.useFakeTimers();

  const read = vi.fn(async () => ({ items: [], totalCount: 0, collectionVersion: 'v1', nextCursor: null }));
  const api = apiDouble({ supportsTagPaging: async () => true, getTagsPage: read });
  const { result, rerender, unmount } = renderHook(
    ({ query, revision }) => useTagWindow(api, 1, query, true, bookmark, revision),
    { initialProps: { query: 'old', revision: 0 } },
  );

  rerender({ query: 'new', revision: 1 });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]).toEqual([1, 'new', null, expect.any(AbortSignal), { anchorTagId: undefined, beforeTagId: undefined }]);
  expect(result.current.state?.loaded).toBe(true);

  rerender({ query: 'obsolete', revision: 2 });
  unmount();
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(read).toHaveBeenCalledTimes(1);
});
