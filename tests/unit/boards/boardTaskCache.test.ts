import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import {
  BoardTaskPageCoordinator,
  boardWarmTaskWindowLimit,
} from '../../../src/features/boards/BoardTaskPageCoordinator.ts';
import type { TaskSummaryDto } from '../../../src/models/collectionSummaries';
import type { CollectionPage } from '../../../src/models/paging';
import { apiDouble } from '../../support/transport';
import { column as columnFixture, taskSummary as summaryFixture } from '../../support/models';

describe('board task cache', () => {
  const columns = Array.from(
    {
      length: 30,
    },
    (_, i) =>
      columnFixture({
        id: i + 1,
        columnName: `Column ${i + 1}`,
        position: i,
      }),
  );

  const response = (column: number, offset: number, anchored = false) => ({
    items: Array.from(
      {
        length: 50,
      },
      (_, i) =>
        summaryFixture({
          id: column * 100000 + offset + i + 1,
          category: `Column ${column}`,
        }),
    ),
    nextCursor: String(offset + 50),
    totalCount: 1000,
    collectionVersion: 'one',
    isAnchoredWindow: anchored,
  });

  const calls: {
    column: number;
    query: Parameters<import('../../../src/services/kanbanApi').KanbanApi['getBoardTaskPage']>[3];
    cursor: string | null;
    signal: AbortSignal;
  }[] = [];

  const bookmarks: Map<string | 'Column 1', { taskId: number; offset: number }> = new Map();
  let visible = [1];
  let protectedNames: string[] = [];

  let pages: Record<
    string,
    import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
  > = {};

  let intercept:
    | ((call: {
        column: number;
        cursor: string | null;
      }) => Promise<CollectionPage<TaskSummaryDto>> | null)
    | undefined;

  const api = apiDouble({
    async getBoardTaskPage(_workspace, _board, column: number, query, cursor, signal) {
      const call = {
        column,
        query,
        cursor,
        signal,
      };

      calls.push(call);

      const held = intercept?.(call);

      if (held) return held;

      return response(
        column,
        cursor ? Number(cursor) : query.anchorTaskId ? query.anchorTaskId - column * 100000 - 1 : 0,
        Boolean(query.anchorTaskId),
      );
    },
  });
  const owned: BoardTaskPageCoordinator[] = [];
  const create = (owner: string) => {
    const coordinator = new BoardTaskPageCoordinator(
      api,
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      owner,
      (name) => bookmarks.get(name) ?? null,
      (next) => {
        pages = next;
      },
      () => visible,
      () => protectedNames,
    );
    owned.push(coordinator);
    return coordinator;
  };

  beforeEach(() => {
    calls.length = 0;
    bookmarks.clear();
    visible = [1];
    protectedNames = [];
    pages = {};
    intercept = undefined;
  });

  afterEach(() => {
    owned.splice(0).forEach((coordinator) => coordinator.dispose());
  });

  test('retains bookmarks, protects held windows and fences late old-owner reads under cache pressure', async () => {
    const coordinator = create('cache-owner');

    coordinator.configure(columns);
    coordinator.start();
    await coordinator.refresh([]);

    for (let id = 1; id <= columns.length; id++) {
      visible = [id];
      await coordinator.admitViewport();

      for (let page = 1; page < 6; page++) await coordinator.more(`Column ${id}`);

      bookmarks.set(`Column ${id}`, {
        taskId: id * 100000 + 201,
        offset: -18,
      });

      const state = coordinator.retention();

      assert.ok(state.warmWindows <= boardWarmTaskWindowLimit);
      assert.ok(state.retainedRows <= 2400);
    }

    assert.equal(pages['Column 1'].items.length, 0);

    visible = [1];

    const before = calls.length;

    await coordinator.admitViewport();

    assert.equal(
      calls.length,
      before + 1,
      'Return makes one fresh real-ID seek, not a prefix drain',
    );

    assert.equal(calls.at(-1)!.query.anchorTaskId, 100201);
    assert.equal(pages['Column 1'].items[0].id, 100201);
    assert.equal(pages['Column 1'].scrollRestore!.taskId, 100201);

    assert.equal(
      pages['Column 1'].scrollRestore!.offset,
      -18,
      'Pixel bookmark survives offscreen cache eviction',
    );

    // Focus/drag pins use the existing admitted-column callback; move pins also protect the destination.
    protectedNames = columns.slice(0, 10).map((column) => column.columnName);

    for (let id = 1; id <= 10; id++) {
      visible = [id];
      await coordinator.admitViewport();
    }

    assert.equal(coordinator.retention().protectedWindows, 10);
    assert.equal(coordinator.retention().protectedOverflow, 2);

    assert.equal(
      coordinator.retention().warmWindows,
      10,
      'Only the ten protected windows exceed the ordinary eight-window target',
    );

    assert.ok(
      coordinator.retention().retainedRows <= 3000,
      'Protected overflow remains finite: ten windows of at most 300 rows',
    );

    protectedNames = [];
    visible = [10];
    coordinator.pin(pages['Column 1'].items[0].id, ['Column 1', 'Column 2']);
    await coordinator.admitViewport();

    assert.ok(pages['Column 1'].items.length && pages['Column 2'].items.length);

    coordinator.unpin(pages['Column 1'].items[0].id);

    assert.ok(coordinator.retention().warmWindows <= 8);

    let release!: (value: CollectionPage<TaskSummaryDto>) => void;

    visible = [3];
    await coordinator.admitViewport();

    intercept = (call) =>
      call.column === 3 && call.cursor
        ? new Promise((resolve) => {
            release = resolve;
          })
        : null;

    const pending = coordinator.more('Column 3');

    for (let id = 11; id <= 25; id++) {
      visible = [id];
      await coordinator.admitViewport();
    }

    assert.ok(
      pages['Column 3'].loading && pages['Column 3'].items.length,
      'Held read is pinned under cache pressure',
    );

    const oldPages = pages;

    coordinator.dispose();
    intercept = undefined;
    visible = [26];

    const replacement = create('replacement-owner');

    replacement.configure(columns);
    replacement.start();
    await replacement.refresh([]);
    release(response(3, 50));
    await pending;

    assert.equal(
      pages['Column 3'],
      undefined,
      'Late old completion cannot publish into the replacement owner',
    );

    assert.notEqual(pages, oldPages);

    // A missing retained bookmark fails closed: never invent row-zero restoration.
    bookmarks.set('Column 1', {
      taskId: 100201,
      offset: -18,
    });

    visible = [1];
    await replacement.admitViewport();

    for (let id = 2; id <= 12; id++) {
      visible = [id];
      await replacement.admitViewport();
    }

    const missingStart = calls.length;

    intercept = (call: { column: number }) =>
      call.column === 1
        ? Promise.reject({
            status: 404,
            code: 'paging_resource_not_found',
          })
        : null;

    visible = [1];
    await replacement.admitViewport();

    const missingReads = calls.slice(missingStart);

    assert.ok(missingReads.length > 0 && missingReads.length <= 2);
    assert.ok(
      missingReads.every((call) => call.query.anchorTaskId === 100201 && call.cursor === null),
    );
    assert.equal(pages['Column 1'].items.length, 0);
    assert.ok(pages['Column 1'].error);

    replacement.dispose();
  });

  test('shares four request slots across direct continuations', async () => {
    let active = 0;
    let peak = 0;

    visible = [];

    intercept = (call) =>
      new Promise((resolve) => {
        active++;
        peak = Math.max(peak, active);
        setTimeout(() => {
          active--;
          resolve(response(call.column, 0));
        }, 5);
      });

    const concurrent = create('bounded-direct-reads');

    concurrent.configure(columns);
    concurrent.start();
    await concurrent.refresh([]);
    await Promise.all(columns.slice(0, 12).map((column) => concurrent.more(column.columnName)));

    assert.equal(peak, 4, 'Direct continuations share the same four read slots as viewport reads');
    assert.equal(concurrent.retention().inFlightReads, 0);
    assert.equal(concurrent.retention().queuedReads, 0);

    concurrent.dispose();
  });

  test('disposes queued reads without dispatching waiting work', async () => {
    visible = [];

    const releases: (() => void)[] = [];

    intercept = (call) =>
      new Promise((resolve) => releases.push(() => resolve(response(call.column, 0))));

    const queuedOwner = create('cancel-queued-owner');

    queuedOwner.configure(columns);
    queuedOwner.start();
    await queuedOwner.refresh([]);

    const queuedStart = calls.length;
    const queued = Promise.all(
      columns.slice(0, 12).map((column) => queuedOwner.more(column.columnName)),
    );

    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(releases.length, 4);
    assert.equal(queuedOwner.retention().queuedReads, 8);

    queuedOwner.dispose();
    releases.forEach((release) => release());
    await queued;

    assert.equal(
      calls.length,
      queuedStart + 4,
      'Disposed queued owner must not dispatch its eight waiting reads',
    );

    assert.equal(queuedOwner.retention().queuedReads, 0);
    assert.equal(queuedOwner.retention().inFlightReads, 0);
  });
});
