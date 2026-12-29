import { apiDouble, wireValue, failure } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { loadWorkspaceDataSeed } from '../../../src/features/workspaces/workspaceDataBootstrap.ts';

describe('workspace data startup', () => {
  const summaries = Array.from({ length: 50 }, (_, index) => ({
    id: index + 1,
    workspaceId: 9,
    name: `Board ${index + 1}`,
    readKind: 'summary' as const,
    notesPreview: 'Truncated preview',
  }));

  function fixture() {
    const calls: ('discovery' | string)[] = [];

    const api = apiDouble({
      async supportsTaskPaging() {
        return true;
      },
      async supportsRenderedColumnPaging(signal: { throwIfAborted: () => void }) {
        signal.throwIfAborted();

        return true;
      },
      async supportsTagPaging(signal: { throwIfAborted: () => void }) {
        signal.throwIfAborted();

        return true;
      },
      async getBoardsPage(workspaceId, filters, cursor, signal: { throwIfAborted: () => void }) {
        assert.equal(workspaceId, 9);
        assert.deepEqual(filters, { query: '', archive: 'active' });
        assert.equal(cursor, null);

        signal.throwIfAborted();
        calls.push('discovery');

        return {
          items: summaries,
          totalCount: 50000,
          nextCursor: 'unread-continuation',
          collectionVersion: 'v1',
        };
      },
      async getBoardMetadata(
        id: number,
        workspaceId,
        signal: { throwIfAborted: () => void } | undefined,
      ) {
        signal!.throwIfAborted();

        assert.equal(workspaceId, 9);

        calls.push(`metadata:${id}`);

        return { id, workspaceId, name: `Board ${id}`, notes: `Complete editable notes ${id}` };
      },
      async getColumns() {
        throw Error('The complete configured-column catalog belongs to its own consumer.');
      },
      async getTags() {
        throw Error('Complete tags belong to local mode only.');
      },
      async getBoards() {
        throw Error('Do not enumerate boards at startup.');
      },
      async getTasks() {
        throw Error('Tasks belong to their paged consumer.');
      },
      async getLists() {
        throw Error('List discovery belongs to its paged consumer, never startup.');
      },
    });

    const signal = new AbortController().signal;
    return { api, summaries, calls, signal };
  }

  test('publishes exact editable metadata without enumerating other collections', async () => {
    const { api, calls, signal } = fixture();
    const modern = await loadWorkspaceDataSeed(api, 9, signal);

    assert.equal(modern.boards.length, 1);
    assert.equal(modern.boards[0].notes, 'Complete editable notes 1');

    assert.equal(
      modern.columnsByBoard.size,
      0,
      'Hosted header discovery is independent, not an authoritative empty-column snapshot',
    );

    assert.deepEqual(modern.tasks, []);
    assert.deepEqual(modern.tags, [], 'Compatibility data is not a complete hosted tag snapshot');
    assert.deepEqual(calls, ['discovery', 'metadata:1']);
  });

  test('selects the first valid remembered board by exact identity', async () => {
    const { api, calls, signal } = fixture();
    const remembered = await loadWorkspaceDataSeed(api, 9, signal, [49999, 123]);

    assert.equal(remembered.boards[0].id, 49999);
    assert.deepEqual(calls, ['discovery', 'metadata:49999']);
  });

  test('skips missing and archived remembered boards with bounded fallback', async () => {
    const { api, calls, signal } = fixture();

    const recovered = await loadWorkspaceDataSeed(
      {
        ...api,
        getBoardMetadata: async (id, ...args) => {
          if (id === 49999) {
            calls.push(`missing:${id}`);

            throw { status: 404 };
          }

          if (id === 123) {
            calls.push(`archived:${id}`);

            return { id, name: 'Archived', workspaceId: 9, archivedAt: '2026-01-01' };
          }

          return api.getBoardMetadata(id, ...args);
        },
      },
      9,
      signal,
      [49999, 49999, 123, 456],
    );

    assert.equal(recovered.boards[0].id, 1);
    assert.deepEqual(calls, ['discovery', 'missing:49999', 'archived:123', 'metadata:1']);
  });

  test('returns an empty seed for an empty authorized catalog', async () => {
    const { api, signal } = fixture();

    const empty = await loadWorkspaceDataSeed(
      {
        ...api,
        getBoardsPage: async () =>
          wireValue({
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: 'empty',
          }),
      },
      9,
      signal,
    );

    assert.deepEqual(empty.boards, []);
    assert.equal(empty.columnsByBoard.size, 0);
  });

  test.each([401, 403, 429, 503])('does not fall back after metadata HTTP %s', async (status) => {
    const { api, calls, signal } = fixture();
    const previous = calls.length;

    await assert.rejects(
      loadWorkspaceDataSeed(
        {
          ...api,
          getBoardMetadata: async () => {
            throw { status };
          },
        },
        9,
        signal,
        [49999],
      ),
      (error) => failure(error).status === status,
    );

    assert.deepEqual(
      calls.slice(previous),
      ['discovery'],
      'Failures cannot trigger catalog fallback',
    );
  });

  test('rejects malformed discovery windows', async () => {
    const { api, summaries, signal } = fixture();

    for (const invalid of [
      { items: [], totalCount: 1, nextCursor: 'next', collectionVersion: 'v1' },
      { items: summaries, totalCount: 1, nextCursor: null, collectionVersion: 'v1' },
      {
        items: [summaries[0], summaries[0]],
        totalCount: 2,
        nextCursor: null,
        collectionVersion: 'v1',
      },
      {
        items: [{ ...summaries[0], workspaceId: 10 }],
        totalCount: 1,
        nextCursor: null,
        collectionVersion: 'v1',
      },
      { items: [], totalCount: 0, nextCursor: 'next', collectionVersion: 'v1' },
      { items: [summaries[0]], totalCount: 2, nextCursor: ' ', collectionVersion: 'v1' },
    ])
      await assert.rejects(
        loadWorkspaceDataSeed({ ...api, getBoardsPage: async () => wireValue(invalid) }, 9, signal),
        /invalid initial window/,
      );
  });

  test.each([{ id: 1, workspaceId: 10 }, { id: 7, workspaceId: 9 }, summaries[0]])(
    'rejects mismatched or summary-only exact metadata %j',
    async (board) => {
      const { api, signal } = fixture();

      await assert.rejects(
        loadWorkspaceDataSeed(
          { ...api, getBoardMetadata: async () => wireValue(board) },
          9,
          signal,
        ),
        /do not match/,
      );
    },
  );

  test('requires task paging before discovery', async () => {
    const { api, signal } = fixture();

    await assert.rejects(
      loadWorkspaceDataSeed({ ...api, supportsTaskPaging: async () => false }, 9, signal),
      /required task collection/,
    );
  });

  test('requires rendered-column and tag paging before discovery', async () => {
    const { api, calls, signal } = fixture();
    const beforeUnsupported = calls.length;

    await assert.rejects(
      loadWorkspaceDataSeed({ ...api, supportsRenderedColumnPaging: async () => false }, 9, signal),
      /required board column paging/,
    );

    assert.equal(
      calls.length,
      beforeUnsupported,
      'Missing only header capability cannot publish a seed or fall back to full columns',
    );

    await assert.rejects(
      loadWorkspaceDataSeed({ ...api, supportsTagPaging: async () => false }, 9, signal),
      /required reversible tag catalog/,
    );

    assert.equal(
      calls.length,
      beforeUnsupported,
      'Unsupported tag discovery cannot claim an authoritative empty catalog',
    );
  });

  test.each([401, 403, 429, 503])(
    'does not discover data after capability HTTP %s',
    async (status) => {
      const { api, calls, signal } = fixture();
      const beforeUnsupported = calls.length;
      await assert.rejects(
        loadWorkspaceDataSeed(
          {
            ...api,
            supportsRenderedColumnPaging: async () => {
              throw { status };
            },
          },
          9,
          signal,
        ),
        (error) => failure(error).status === status,
      );

      assert.equal(calls.length, beforeUnsupported, 'Capability failure cannot dispatch seed data');
    },
  );

  test('fences capability completion after cancellation', async () => {
    const { api, calls } = fixture();
    const beforeUnsupported = calls.length;
    const cancelledCapability = new AbortController();

    await assert.rejects(
      loadWorkspaceDataSeed(
        {
          ...api,
          supportsRenderedColumnPaging: async () => {
            cancelledCapability.abort();

            return true;
          },
        },
        9,
        cancelledCapability.signal,
      ),
      (error) => failure(error).name === 'AbortError',
    );

    assert.equal(calls.length, beforeUnsupported);
  });

  test('rejects exact metadata that completes after cancellation', async () => {
    const { api } = fixture();
    const cancelled = new AbortController();

    await assert.rejects(
      loadWorkspaceDataSeed(
        {
          ...api,
          getBoardMetadata: async (...args) => {
            const board = await api.getBoardMetadata(...args);

            cancelled.abort();

            return board;
          },
        },
        9,
        cancelled.signal,
      ),
      (error) => failure(error).name === 'AbortError',
    );
  });
});
