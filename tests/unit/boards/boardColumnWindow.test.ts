import assert from 'node:assert/strict';
import { test } from 'vitest';
import { boardColumnWindowLimit as limit } from '../../../src/features/boards/useRenderedBoardColumns.ts';
import {
  BoundedBoardWindow,
  type BoardWindowBookmark,
} from '../../../src/features/shared/BoundedBoardWindow.ts';

test('uses a 100-column rendered window budget', () => {
  assert.equal(limit, 100);
});

test.each(['ascending', 'descending', 'permuted'])(
  'traverses %s columns with bounded retention, anchor recovery and cooldown',
  async (order) => {
    const rows = Array.from({ length: 10_000 }, (_, index) => ({ id: index + 1 }));

    if (order === 'descending') rows.reverse();

    if (order === 'permuted')
      rows.sort((a, b) => ((a.id * 7919) % 10_000) - ((b.id * 7919) % 10_000));

    const positions = new Map(rows.map((row, index) => [row.id, index]));
    let state!: import('../../../src/features/shared/BoundedBoardWindow.ts').BoardWindowState<{
      id: number;
    }>;
    let bookmark: BoardWindowBookmark | null = null;
    let reads = 0;
    let serial = 0;
    let revision = 'v1';
    let mode = 'normal';
    const cursors: Map<string, { start: number; anchorId: number | undefined; revision: string }> =
      new Map();

    const window = new BoundedBoardWindow(
      async (request, signal) => {
        signal.throwIfAborted();
        reads++;

        if (mode === 'throttled') throw { status: 429, retryAfterMs: 125_000 };

        let start = 0;
        let end: number | undefined;

        if (request.cursor) {
          const cursor = cursors.get(request.cursor);

          assert.ok(cursor, 'Only server-issued cursors may be replayed');
          assert.equal(cursor.anchorId, request.anchorId);

          if (cursor.revision !== revision)
            throw { status: 409, code: 'paging_collection_changed' };

          start = cursor.start;
        } else if (request.beforeId !== undefined) {
          end = positions.get(request.beforeId);

          assert.ok(end !== undefined);

          start = Math.max(0, end - 50);
        } else if (request.anchorId !== undefined) {
          start = positions.get(request.anchorId)!;

          assert.ok(start !== undefined);
        }

        const backward = request.beforeId !== undefined;

        const nextCursor = backward
          ? start
            ? `before-${++serial}`
            : null
          : start + 50 < rows.length
            ? `after-${++serial}`
            : null;

        if (nextCursor && !backward)
          cursors.set(nextCursor, { start: start + 50, anchorId: request.anchorId, revision });

        return {
          items: rows.slice(start, end ?? start + 50),
          nextCursor,
          collectionVersion: revision,
          totalCount: rows.length,
          boardColumnCounts: { matchedTaskCount: 2500 },
          isAnchoredWindow: request.anchorId !== undefined || backward,
        };
      },
      () => bookmark,
      (next, restore) => {
        assert.ok(next.items.length <= limit);
        assert.equal(new Set(next.items.map((row) => row.id)).size, next.items.length);

        if (restore)
          assert.deepEqual(restore, bookmark, 'Current column identity/offset owns restoration');

        state = next;
      },
      limit,
    );

    await window.refresh();
    await window.loadMore();

    assert.equal(state.items.length, limit);
    assert.equal(state.boardColumnCounts!.matchedTaskCount, 2500);

    const beforeBlocked = reads;

    await window.loadMore();

    assert.equal(reads, beforeBlocked, 'Unproven viewport cannot evict visible columns');

    bookmark = { id: state.items.at(-10)!.id, offset: -9 };
    window.pin(state.items[0].id);
    await window.loadMore();

    assert.equal(reads, beforeBlocked);

    window.unpin(state.items[0].id);

    const forwardSeen = new Set(state.items.map((row) => row.id));
    let gestures = 0;

    while (state.hasMore) {
      assert.ok(++gestures < 400);

      bookmark = { id: state.items.at(-10)!.id, offset: -9 };
      await window.loadMore();

      assert.equal(state.error, null);
      assert.ok(state.items.some((row) => row.id === bookmark!.id));

      state.items.forEach((row) => forwardSeen.add(row.id));

      const indices = state.items.map((row: { id: number }) => positions.get(row.id));

      assert.ok(indices.every((index, i: number) => !i || index === indices[i - 1]! + 1));
    }

    assert.equal(forwardSeen.size, rows.length);

    const backwardSeen = new Set(state.items.map((row) => row.id));

    gestures = 0;

    while (state.hasPrevious) {
      assert.ok(++gestures < 400);

      bookmark = { id: state.items[5].id, offset: 13 };
      await window.loadPrevious();

      assert.equal(state.error, null);
      assert.ok(state.items.some((row) => row.id === bookmark!.id));

      state.items.forEach((row) => backwardSeen.add(row.id));
    }

    assert.equal(backwardSeen.size, rows.length);
    assert.equal(state.items[0].id, rows[0].id);

    const retained = state.items.map((row) => row.id);

    revision = 'v2';
    bookmark = { id: state.items.at(-10)!.id, offset: -9 };

    const recoveryReads = reads;

    await window.loadMore();

    assert.ok(
      reads - recoveryReads <= 3,
      'Revision repair is capped at the two-page retained header window',
    );

    assert.deepEqual(
      state.items.map((row) => row.id),
      retained,
    );

    assert.equal(state.collectionVersion, revision);
    assert.equal(state.boardColumnCounts!.matchedTaskCount, 2500);

    mode = 'throttled';
    await window.loadMore();

    const cooldownReads = reads;

    await window.refresh();
    await window.loadMore();
    await window.loadPrevious();

    assert.equal(reads, cooldownReads);

    assert.deepEqual(
      state.items.map((row) => row.id),
      retained,
    );

    window.dispose();
    await window.refresh();

    assert.equal(reads, cooldownReads);
  },
);
