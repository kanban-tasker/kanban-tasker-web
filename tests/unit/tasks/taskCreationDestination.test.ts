import { apiDouble, wireValue } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { readTaskCreationDestination } from '../../../src/features/shared/taskCreationDestination.ts';
import type { DiscoveryPageFilters } from '../../../src/models/paging.ts';

describe('task creation destination', () => {
  function fixture() {
    const calls: (
      | string
      | number
      | AbortSignal
      | DiscoveryPageFilters
      | { anchorBoardId?: number; beforeBoardId?: number }
      | null
      | undefined
    )[][] = [];

    const api = apiDouble({
      getBoardsPage: async (...args) => {
        calls.push(['boards', ...args.slice(0, 3)]);

        return {
          items: [{ id: 71 }],
          collectionVersion: 'v1',
          nextCursor: 'more',
          totalCount: 500,
        };
      },
      getBoardMetadata: async (id, workspace) => {
        calls.push(['metadata', id, workspace]);

        return { id, workspaceId: workspace, name: 'Exact board', archivedAt: undefined };
      },
      getConfiguredColumnSelection: async (workspace, board, name) => {
        calls.push(['column', workspace, board, name]);

        return { selected: { id: 9, boardId: board, name: name ?? 'Server first' } };
      },
    });

    return { api, calls, signal: new AbortController() };
  }

  it('uses one bounded discovery page for the default destination', async () => {
    const f = fixture();

    assert.deepEqual(await readTaskCreationDestination(f.api, 3, f.signal.signal), {
      boardId: 71,
      boardName: 'Exact board',
      category: 'Server first',
    });

    assert.deepEqual(f.calls, [
      ['boards', 3, { query: '', archive: 'active' }, null],
      ['metadata', 71, 3],
      ['column', 3, 71, undefined],
    ]);

    assert.equal(
      f.calls.filter((row) => row[0] === 'boards').length,
      1,
      'No deep traversal to find a default',
    );
  });
  it('resolves the selected off-page board without falling back', async () => {
    const f = fixture();

    assert.equal(
      (await readTaskCreationDestination(f.api, 3, f.signal.signal, 999, 'Chosen')).boardId,
      999,
    );

    assert.deepEqual(
      f.calls,
      [
        ['metadata', 999, 3],
        ['column', 3, 999, 'Chosen'],
      ],
      'A selected off-page board never falls back to the first board',
    );
  });

  for (const workspace of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    it(`rejects invalid workspace ${workspace} before dispatch`, async () => {
      const f = fixture();

      await assert.rejects(
        readTaskCreationDestination(f.api, workspace, f.signal.signal),
        /Select a workspace/,
      );

      assert.equal(f.calls.length, 0);
    });

  for (const board of [0, -1, 1.5])
    it(`rejects invalid board ${board} before dispatch`, async () => {
      const f = fixture();

      await assert.rejects(
        readTaskCreationDestination(f.api, 3, f.signal.signal, board),
        /unavailable/,
      );

      assert.equal(f.calls.length, 0);
    });

  it('does not create from an empty board catalog', async () => {
    const f = fixture();

    f.api.getBoardsPage = async () => wireValue({ items: [] });

    await assert.rejects(readTaskCreationDestination(f.api, 3, f.signal.signal), /Create a board/);
  });

  for (const patch of [{ id: 999 }, { workspaceId: 4 }, { archivedAt: '2026-09-29T00:00:00Z' }])
    it(`rejects mismatched or archived board metadata ${JSON.stringify(patch)}`, async () => {
      const f = fixture();

      f.api.getBoardMetadata = async (id) => wireValue({ id, workspaceId: 3, ...patch });

      await assert.rejects(readTaskCreationDestination(f.api, 3, f.signal.signal), /unavailable/);

      assert.equal(
        f.calls.some((row) => row[0] === 'column'),
        false,
      );
    });

  for (const selected of [
    { id: 9, boardId: 999, name: 'Bad' },
    { id: 0, boardId: 71, name: 'Bad' },
  ])
    it(`rejects invalid column ownership ${JSON.stringify(selected)}`, async () => {
      const f = fixture();

      f.api.getConfiguredColumnSelection = async () => wireValue({ selected });

      await assert.rejects(
        readTaskCreationDestination(f.api, 3, f.signal.signal),
        /does not belong/,
      );
    });

  it('only uses Open when no column is selected and no explicit column was requested', async () => {
    const f = fixture();

    f.api.getConfiguredColumnSelection = async () => wireValue({ selected: null });

    assert.equal((await readTaskCreationDestination(f.api, 3, f.signal.signal)).category, 'Open');

    await assert.rejects(
      readTaskCreationDestination(f.api, 3, f.signal.signal, 71, 'Deleted'),
      /column changed/,
    );
  });
  it('preserves a real blank first-column name', async () => {
    const f = fixture();

    f.api.getConfiguredColumnSelection = async () =>
      wireValue({ selected: { id: 9, boardId: 71, name: '' } });

    assert.equal(
      (await readTaskCreationDestination(f.api, 3, f.signal.signal)).category,
      '',
      'Blank true-first names are not fabricated as Open',
    );
  });
  it('stops after cancellation instead of reading columns', async () => {
    const f = fixture();

    f.api.getBoardMetadata = async (id) => {
      f.signal.abort();

      return wireValue({ id, workspaceId: 3 });
    };

    await assert.rejects(readTaskCreationDestination(f.api, 3, f.signal.signal), {
      name: 'AbortError',
    });

    assert.equal(
      f.calls.some((row) => row[0] === 'column'),
      false,
    );
  });
  it('does not fall back to cached data after discovery failure', async () => {
    const f = fixture();

    f.api.getBoardsPage = async () => {
      throw new Error('503 unavailable');
    };

    await assert.rejects(readTaskCreationDestination(f.api, 3, f.signal.signal), /503 unavailable/);

    assert.equal(
      f.calls.length,
      0,
      'Dependency failure cannot choose a cached or legacy destination',
    );
  });
});
