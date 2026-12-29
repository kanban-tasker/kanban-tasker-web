import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { CalendarDayWindow } from '../../../src/features/calendar/CalendarDayWindow.ts';
import type { BoardWindowBookmark } from '../../../src/features/shared/BoundedBoardWindow';
import type { AgendaTaskDto } from '../../../src/models/kanban';
import { agendaTask as agendaFixture } from '../../support/models';

describe('calendar window', () => {
  test.each(['ascending', 'permuted'])(
    'traverses %s rows forward and backward within the window budget',
    async (order) => {
      await traversal(CalendarDayWindow, order);
    },
  );

  test('recovers stale or missing anchors and preserves access and cooldown rules', async () => {
    await recovery(CalendarDayWindow);
  });
  test('rejects late publication and new reads after owner disposal', async () => {
    await retiredOwner(CalendarDayWindow);
  });

  function fixture(Window: typeof CalendarDayWindow, rows: AgendaTaskDto[]) {
    let state!: import('../../../src/features/calendar/CalendarDayWindow.ts').CalendarDayWindowState;
    let bookmark: BoardWindowBookmark | null = null;
    let revision = 'one';
    let mode = 'ready';
    let serial = 0;

    const cursors: Map<
      string,
      {
        offset: number;
        revision: string;
        anchorId: number | undefined;
        beforeId: number | undefined;
      }
    > = new Map();

    const calls: { cursor: string | null; anchorId?: number; beforeId?: number }[] = [];

    const window = new Window(
      async (query, signal: { throwIfAborted: () => void }) => {
        signal.throwIfAborted();
        calls.push({ ...query });

        if (mode === 'denied') throw { status: 403 };

        if (mode === 'offline') throw { status: 503 };

        if (mode === 'cooldown') throw { status: 429, retryAfterMs: 60_000 };

        if (mode === 'missing' && (query.anchorId !== undefined || query.beforeId !== undefined))
          throw { status: 404, code: 'paging_resource_not_found' };

        let offset = 0;

        if (query.cursor) {
          const issued = cursors.get(query.cursor);

          assert.ok(issued);
          assert.equal(issued.anchorId, query.anchorId);
          assert.equal(issued.beforeId, query.beforeId);

          if (issued.revision !== revision)
            throw { status: 409, code: 'paging_collection_changed' };

          offset = issued.offset;
        } else if (query.anchorId !== undefined) {
          offset = rows.findIndex((row) => row.id === query.anchorId);

          assert.ok(offset >= 0);
        } else if (query.beforeId !== undefined) {
          const end = rows.findIndex((row) => row.id === query.beforeId);

          assert.ok(end >= 0);

          const start = Math.max(0, end - 50);

          return {
            items: rows.slice(start, end),
            nextCursor: start ? `older-${++serial}` : null,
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
            anchorId: query.anchorId,
            beforeId: query.beforeId,
          });

        return {
          items: rows.slice(offset, offset + 50),
          nextCursor,
          collectionVersion: revision,
          totalCount: rows.length,
          isAnchoredWindow: query.anchorId !== undefined,
        };
      },
      () => bookmark,
      (next, restore) => {
        assert.ok(next.items.length <= 300);
        assert.equal(new Set(next.items.map((row) => row.id)).size, next.items.length);

        if (restore) {
          assert.equal(restore.id, bookmark!.id);
          assert.equal(restore.offset, bookmark!.offset);
        }

        state = next;
      },
    );

    return {
      window,
      calls,
      get state() {
        return state;
      },
      set bookmark(value: BoardWindowBookmark | null) {
        bookmark = value;
      },
      set revision(value: string) {
        revision = value;
      },
      set mode(value: string) {
        mode = value;
      },
    };
  }

  async function traversal(Window: typeof CalendarDayWindow, order: string) {
    const rows = Array.from({ length: 10_000 }, (_, index) => agendaFixture({ id: index + 1 }));

    if (order === 'permuted')
      rows.sort((left, right) => ((left.id * 7919) % 10_000) - ((right.id * 7919) % 10_000));

    const f = fixture(Window, rows);

    await f.window.refresh();

    for (const reverse of [false, true, false]) {
      const seen = new Set(f.state.items.map((row) => row.id));
      let gestures = 0;

      while (reverse ? f.state.hasPrevious : f.state.hasMore) {
        assert.ok(++gestures < 400);

        const anchor = reverse ? f.state.items[5] : f.state.items.at(-10);

        f.bookmark = { id: anchor!.id, offset: reverse ? 13 : -7 };
        await (reverse ? f.window.loadPrevious() : f.window.loadMore());

        assert.equal(f.state.error, null);
        assert.ok(f.state.items.some((row) => row.id === anchor!.id));

        f.state.items.forEach((row) => seen.add(row.id));

        const indices = f.state.items.map((row: { id: number }) =>
          rows.findIndex((value) => value.id === row.id),
        );

        assert.ok(
          indices.every((value, index: number) => !index || value === indices[index - 1] + 1),
        );
      }

      assert.equal(seen.size, rows.length);
      assert.equal(f.state.totalCount, rows.length);

      assert.equal(
        reverse ? f.state.items[0].id : f.state.items.at(-1)!.id,
        reverse ? rows[0].id : rows.at(-1)!.id,
      );
    }

    f.window.dispose();
  }

  async function recovery(Window: typeof CalendarDayWindow) {
    const f = fixture(
      Window,
      Array.from({ length: 1000 }, (_, index) => agendaFixture({ id: index + 1 })),
    );

    await f.window.refresh();

    for (let index = 0; index < 8; index++) {
      f.bookmark = { id: f.state.items.at(-10)!.id, offset: -4 };
      await f.window.loadMore();
    }

    const before = f.state.items.map((row) => row.id);

    f.revision = 'two';

    const staleReads = f.calls.length;

    await f.window.loadMore();

    assert.ok(f.calls.length - staleReads <= 7);
    assert.equal(f.state.collectionVersion, 'two');

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      before,
    );

    f.mode = 'offline';
    await f.window.loadMore();

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      before,
    );

    f.mode = 'cooldown';

    const cooldownReads = f.calls.length;

    await f.window.loadMore();
    await f.window.refresh();
    await f.window.loadMore();
    await f.window.loadPrevious();

    assert.equal(f.calls.length - cooldownReads, 1);

    assert.deepEqual(
      f.state.items.map((row) => row.id),
      before,
    );

    f.window.dispose();

    const missing = fixture(
      Window,
      Array.from({ length: 1000 }, (_, index) => agendaFixture({ id: index + 1 })),
    );

    await missing.window.refresh();

    for (let index = 0; index < 8; index++) {
      missing.bookmark = { id: missing.state.items.at(-10)!.id, offset: -4 };
      await missing.window.loadMore();
    }

    missing.mode = 'missing';
    missing.bookmark = { id: missing.state.items[5].id, offset: 13 };

    const missingReads = missing.calls.length;

    await missing.window.loadPrevious();

    assert.equal(
      missing.calls.length - missingReads,
      2,
      'One failed anchor plus one unanchored authority read, never a catalog drain',
    );

    assert.deepEqual(missing.calls.at(-1), { cursor: null, anchorId: undefined });
    assert.equal(missing.state.items.length, 50);
    assert.equal(missing.state.accessDenied, undefined);

    missing.mode = 'denied';
    await missing.window.refresh();

    assert.equal(missing.state.items.length, 0);
    assert.equal(missing.state.accessDenied, true);

    missing.window.dispose();
  }

  async function retiredOwner(Window: typeof CalendarDayWindow) {
    let release!: (
      value:
        | import('../../../src/models/paging.ts').CollectionPage<
            import('../../../src/models/kanban.ts').AgendaTaskDto
          >
        | PromiseLike<
            import('../../../src/models/paging.ts').CollectionPage<
              import('../../../src/models/kanban.ts').AgendaTaskDto
            >
          >,
    ) => void;

    let publications = 0;

    const window = new Window(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      () => null,
      () => publications++,
    );

    const held = window.refresh();
    const before = publications;

    window.dispose();
    release({
      items: [agendaFixture({ id: 1 })],
      nextCursor: null,
      collectionVersion: 'one',
      totalCount: 1,
    });
    await held;

    assert.equal(publications, before);

    await window.loadMore();
    await window.refresh();

    assert.equal(publications, before);
  }
});
