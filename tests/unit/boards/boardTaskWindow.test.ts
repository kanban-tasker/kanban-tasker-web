import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  BoardTaskWindow,
  boardTaskWindowLimit,
} from '../../../src/features/boards/BoardTaskWindow.ts';
import type { BoardScrollAnchor } from '../../../src/features/boards/useBoardTaskPages';
import type { TaskSummaryDto } from '../../../src/models/collectionSummaries';
import { taskSummary as summaryFixture } from '../../support/models';

describe('board task window', () => {
  test.each(['ascending', 'descending', 'permuted'])(
    'traverses %s rows within the window budget',
    async (order) => {
      await traversal(BoardTaskWindow, boardTaskWindowLimit, order);
    },
  );

  test('fences retired owners and preserves pinned rows', async () => {
    await ownerAndPins(BoardTaskWindow, boardTaskWindowLimit);
  });
  test('recovers revision conflicts without replay or losing retained rows', async () => {
    await recovery(BoardTaskWindow, boardTaskWindowLimit);
  });

  function fixture(Window: typeof BoardTaskWindow, limit: number, rows: TaskSummaryDto[]) {
    let state!: import('../../../src/features/boards/BoardTaskWindow.ts').TaskWindowState;
    let bookmark: BoardScrollAnchor | null = null;
    let revision = 'one';
    let mode = 'normal';
    let readCount = 0;
    let serial = 0;
    let expiredThrough = 0;

    const cursors: Map<
      string,
      {
        offset: number;
        revision: string;
        issued: number;
        anchorTaskId: number | undefined;
        beforeTaskId: number | undefined;
      }
    > = new Map();

    const published: import('../../../src/features/boards/BoardTaskWindow.ts').TaskWindowState[] =
      [];
    const calls: { cursor: string | null; anchorTaskId?: number; beforeTaskId?: number }[] = [];

    const window = new Window(
      async (query, signal: { throwIfAborted: () => void }) => {
        signal.throwIfAborted();
        readCount++;
        calls.push({ ...query });

        if (mode === 'denied') throw { status: 403, message: 'Synthetic access removed.' };

        if (mode === 'cooldown') throw { status: 429, retryAfterMs: 60_000 };

        if (
          mode === 'expired' &&
          query.cursor &&
          cursors.get(query.cursor)?.issued! <= expiredThrough
        )
          throw { status: 400, code: 'paging_cursor_invalid' };

        if (mode === 'malformed')
          return { items: [], nextCursor: 'non-progress', collectionVersion: revision };

        if (mode === 'mixed' && query.cursor)
          throw { status: 409, code: 'paging_collection_changed' };

        let offset = 0;

        if (query.cursor) {
          const issued = cursors.get(query.cursor);

          assert.ok(issued, 'Only a server-issued cursor is ever sent');

          assert.equal(
            issued.anchorTaskId,
            query.anchorTaskId,
            'Continuation retains the original authorized anchor',
          );

          assert.equal(issued.beforeTaskId, query.beforeTaskId);

          if (issued.revision !== revision)
            throw { status: 409, code: 'paging_collection_changed' };

          offset = issued.offset;
        } else if (query.anchorTaskId !== undefined) {
          offset = rows.findIndex((row) => row.id === query.anchorTaskId);

          if (offset < 0) throw { status: 404, code: 'paging_resource_not_found' };
        } else if (query.beforeTaskId !== undefined) {
          const boundary = rows.findIndex((row) => row.id === query.beforeTaskId);

          if (boundary < 0) throw { status: 404, code: 'paging_resource_not_found' };

          const start = Math.max(0, boundary - 50);

          return {
            items: rows.slice(start, boundary),
            nextCursor: start ? `preceding-${++serial}` : null,
            collectionVersion: revision,
            totalCount: rows.length,
            isAnchoredWindow: true,
          };
        }

        const nextCursor = offset + 50 < rows.length ? `opaque-${++serial}` : null;

        if (nextCursor)
          cursors.set(nextCursor, {
            offset: offset + 50,
            revision,
            issued: serial,
            anchorTaskId: query.anchorTaskId,
            beforeTaskId: query.beforeTaskId,
          });

        return {
          items: rows.slice(offset, offset + 50),
          nextCursor,
          collectionVersion: revision,
          totalCount: rows.length,
          isAnchoredWindow: query.anchorTaskId !== undefined || query.beforeTaskId !== undefined,
        };
      },
      () => bookmark,
      (next, restoration) => {
        assert.ok(
          next.items.length <= limit,
          `Retained ${next.items.length} rows exceeds ${limit}`,
        );

        assert.equal(new Set(next.items.map((row) => row.id)).size, next.items.length);

        if (restoration && next.items.some((row) => row.id === restoration.taskId)) {
          assert.equal(
            restoration.offset,
            bookmark!.offset,
            'Task identity and pixel offset survive a window shift',
          );
        }

        state = next;
        published.push(next);
      },
    );

    return {
      window,
      calls,
      published,
      get state() {
        return state;
      },
      get reads() {
        return readCount;
      },
      set bookmark(value: BoardScrollAnchor | null) {
        bookmark = value;
      },
      set revision(value: string) {
        revision = value;
      },
      set mode(value: string) {
        mode = value;

        if (value === 'expired') expiredThrough = serial;
      },
    };
  }

  async function traversal(Window: typeof BoardTaskWindow, limit: number, order: string) {
    const rows = Array.from({ length: 10_000 }, (_, index) =>
      summaryFixture({ id: index + 1, category: 'A', positionKey: index + 1 }),
    );

    if (order === 'descending') rows.reverse();

    if (order === 'permuted')
      rows.sort((left, right) => ((left.id * 7919) % 10_000) - ((right.id * 7919) % 10_000));

    const f = fixture(Window, limit, rows);

    await f.window.refresh();

    const seen = new Set(f.state.items.map((row) => row.id));
    let gestures = 0;

    while (f.state.hasMore) {
      assert.ok(++gestures < 400, 'Forward traversal must progress');

      const anchor = f.state.items[Math.max(0, f.state.items.length - 10)];

      f.bookmark = { taskId: anchor.id, offset: -7 };
      await f.window.loadMore();

      assert.equal(f.state.error, null);
      assert.ok(f.state.items.some((row) => row.id === anchor.id));

      f.state.items.forEach((row) => seen.add(row.id));

      const positions = f.state.items.map((row: { id: number }) =>
        rows.findIndex((expected) => expected.id === row.id),
      );

      assert.ok(
        positions.every((value, index: number) => !index || value === positions[index - 1] + 1),
        'Every retained window is contiguous in server order',
      );
    }

    assert.equal(
      seen.size,
      rows.length,
      'Every forward card remains reachable, not just the final suffix',
    );

    assert.equal(f.state.items.at(-1)!.id, rows.at(-1)!.id);

    const reverseSeen = new Set(f.state.items.map((row) => row.id));

    gestures = 0;

    while (f.state.hasPrevious) {
      assert.ok(++gestures < 400, 'Backward traversal must progress');

      const anchor = f.state.items[5];

      f.bookmark = { taskId: anchor.id, offset: 13 };
      await f.window.loadPrevious();

      assert.equal(f.state.error, null);
      assert.ok(f.state.items.some((row) => row.id === anchor.id));

      f.state.items.forEach((row) => reverseSeen.add(row.id));
    }

    assert.equal(
      reverseSeen.size,
      rows.length,
      'All evicted earlier rows are reachable without a reset',
    );

    assert.equal(f.state.items[0].id, rows[0].id);
    assert.equal(f.state.hasPrevious, false);
    assert.ok(f.state.hasMore, 'Evicted later rows remain reachable after reversing');

    f.window.dispose();
  }

  async function ownerAndPins(Window: typeof BoardTaskWindow, limit: number) {
    const rows = Array.from({ length: 1000 }, (_, index) => summaryFixture({ id: index + 1 }));
    const interval = fixture(Window, limit, rows);

    await interval.window.refresh();
    interval.bookmark = { taskId: 70, offset: -3 };
    interval.window.pin(340);

    const incoming = rows.slice(0, 350);

    assert.equal(interval.window.canRetain(incoming), true);

    interval.window.updateRetainedItems(incoming, rows.length);

    assert.equal(interval.state.items.length, limit);
    assert.ok(interval.state.items.some((row: { id: number }) => row.id === 70));

    assert.ok(
      interval.state.items.some((row: { id: number }) => row.id === 340),
      'A feasible distant pin must remain inside the chosen retained interval',
    );

    interval.window.dispose();

    const f = fixture(Window, limit, rows);

    await f.window.refresh();

    for (let index = 0; index < 5; index++) await f.window.loadMore();

    assert.equal(f.state.items.length, limit);

    const reads = f.reads;

    await f.window.loadMore();

    assert.equal(f.reads, reads, 'Absent viewport proof cannot discard the retained head');

    f.bookmark = { taskId: 290, offset: -3 };
    f.window.pin(1);
    await f.window.loadMore();

    assert.equal(f.reads, reads, 'Dragged/focused head row prevents an unsafe shift');

    f.window.unpin(1);
    await f.window.loadMore();

    assert.ok(f.state.hasPrevious);
    assert.ok(f.state.items.some((row: { id: number }) => row.id === 290));

    const after = f.state.items;

    f.window.pin(after[0].id);
    f.window.pin(after.at(-1)!.id);

    assert.equal(
      f.window.canRetain([...after, summaryFixture({ id: 1001 })]),
      true,
      'Offscreen receipt tail can be evicted without removing either pinned row',
    );

    f.window.dispose();

    let resolve!: (
      value:
        | import('../../../src/models/paging.ts').CollectionPage<
            import('../../../src/models/collectionSummaries.ts').TaskSummaryDto
          >
        | PromiseLike<
            import('../../../src/models/paging.ts').CollectionPage<
              import('../../../src/models/collectionSummaries.ts').TaskSummaryDto
            >
          >,
    ) => void;

    let publications = 0;

    const late = new Window(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
      () => null,
      () => publications++,
    );

    const pending = late.refresh();
    const before = publications;

    late.dispose();
    resolve({ items: [summaryFixture({ id: 1 })], nextCursor: null, collectionVersion: 'one' });
    await pending;

    assert.equal(
      publications,
      before,
      'Ignored-abort response cannot publish into a disposed owner',
    );

    await late.refresh();
    await late.loadMore();
    await late.loadPrevious();
    await late.beginning();

    assert.equal(publications, before, 'Disposed owner cannot dispatch or publish future reads');

    let heldResolve!: (value?: void) => void;
    let heldReads = 0;
    let heldState!: import('../../../src/features/boards/BoardTaskWindow.ts').TaskWindowState;
    let currentBookmark: { taskId: number; offset: number } | null = null;

    const held = new Window(
      async () => {
        const offset = heldReads++ * 50;

        if (offset === 300)
          await new Promise<void>((done) => {
            heldResolve = done;
          });

        return {
          items: rows.slice(offset, offset + 50),
          nextCursor: `server-next-${offset}`,
          collectionVersion: 'one',
        };
      },
      () => currentBookmark,
      (next) => {
        heldState = next;
      },
    );

    await held.refresh();

    for (let index = 0; index < 5; index++) await held.loadMore();

    currentBookmark = { taskId: 290, offset: -3 };

    const heldRead = held.loadMore();

    currentBookmark = { taskId: 20, offset: 9 };
    held.pin(1);
    heldResolve();
    await heldRead;

    assert.equal(heldState.items[0].id, 1);

    assert.ok(
      heldState.items.some((row: { id: number }) => row.id === 20),
      'Late completion protects the CURRENT viewport, not the dispatch-time bookmark',
    );

    assert.equal(heldState.error, null);
    assert.ok(heldState.items.length <= limit);

    held.dispose();

    let deniedResolve!: (
      value:
        | import('../../../src/models/paging.ts').CollectionPage<
            import('../../../src/models/collectionSummaries.ts').TaskSummaryDto
          >
        | PromiseLike<
            import('../../../src/models/paging.ts').CollectionPage<
              import('../../../src/models/collectionSummaries.ts').TaskSummaryDto
            >
          >,
    ) => void;

    let deniedState!: import('../../../src/features/boards/BoardTaskWindow.ts').TaskWindowState;

    const deniedDuringRead = new Window(
      () =>
        new Promise((done) => {
          deniedResolve = done;
        }),
      () => null,
      (next) => {
        deniedState = next;
      },
    );

    const deniedRead = deniedDuringRead.refresh();

    await deniedDuringRead.recordReadFailure({
      status: 403,
      message: 'Synthetic permission removed.',
    });
    deniedResolve({
      items: [summaryFixture({ id: 1 })],
      nextCursor: null,
      collectionVersion: 'one',
    });
    await deniedRead;

    assert.equal(deniedState.items.length, 0);

    assert.equal(
      deniedState.accessDenied,
      true,
      'Concurrent authoritative denial fences an ignored-abort older successful read',
    );

    deniedDuringRead.dispose();
  }

  async function recovery(Window: typeof BoardTaskWindow, limit: number) {
    const rows = Array.from({ length: 1000 }, (_, index) => summaryFixture({ id: index + 1 }));
    const f = fixture(Window, limit, rows);

    await f.window.refresh();

    for (let index = 0; index < 9; index++) {
      f.bookmark = { taskId: f.state.items.at(-10)!.id, offset: -4 };
      await f.window.loadMore();
    }

    const first = f.state.items[0].id;
    const old = f.state.items.map((row) => row.id);

    f.revision = 'two';
    f.bookmark = { taskId: f.state.items.at(-10)!.id, offset: -4 };

    const start = f.reads;

    await f.window.loadMore();

    assert.ok(f.reads - start <= 7, 'Stale continuation rehydrates only the bounded owned window');
    assert.equal(f.state.items[0].id, first);

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      old,
    );

    assert.equal(f.state.collectionVersion, 'two');
    assert.equal(f.state.error, null);

    f.mode = 'expired';

    const expiry = f.reads;

    await f.window.loadMore();

    assert.ok(f.reads - expiry <= 7);
    assert.equal(f.state.error, null);

    f.mode = 'malformed';

    const malformed = f.reads;

    await f.window.loadMore();

    assert.equal(
      f.reads - malformed,
      1,
      'Malformed local envelope does not gain stale-server replay authority',
    );

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      old,
    );

    f.mode = 'normal';
    await f.window.refresh();
    f.mode = 'mixed';
    f.revision = 'three';

    const churn = f.reads;

    await f.window.loadMore();

    assert.equal(f.reads - churn, 3, 'Staged churn gets one refresh attempt, not a retry loop');
    assert.equal(f.state.refreshRequired, true);

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      old,
    );

    f.mode = 'normal';
    await f.window.refresh();
    f.mode = 'cooldown';

    const throttled = f.reads;

    await f.window.loadMore();

    assert.equal(f.reads - throttled, 1);

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      old,
    );

    await f.window.loadMore();
    await f.window.loadPrevious();
    await f.window.refresh();

    assert.equal(
      f.reads - throttled,
      1,
      'Cooldown is preserved without automatic replay or load fan-out',
    );

    f.window.dispose();

    const denied = fixture(Window, limit, rows);

    await denied.window.refresh();
    denied.mode = 'denied';
    await denied.window.loadMore();

    assert.equal(denied.state.items.length, 0);
    assert.equal(denied.state.accessDenied, true);

    denied.window.dispose();
  }
});
