import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { BoardTaskPageCoordinator } from '../../../src/features/boards/BoardTaskPageCoordinator.ts';
import type {
  BoardColumnPage,
  BoardScrollAnchor,
} from '../../../src/features/boards/useBoardTaskPages.ts';
import { apiDouble, deferred } from '../../support/transport';
import {
  column as columnFixture,
  taskSummary as summaryFixture,
  task as taskFixture,
} from '../../support/models';

describe('board task page coordinator', () => {
  test.each([false, true])('fences a column read around an unpreviewed save (late=%s)', async (late) => {
    const previous = { id: 2, taskId: 1, title: 'Review', isComplete: false, position: 4 };
    const saved = { ...previous, isComplete: true };
    const page = (completedStepCount: number) => ({
      items: [summaryFixture({ id: 1, stepCount: 5, completedStepCount, stepPreview: [] })],
      totalCount: 1, nextCursor: null, collectionVersion: 'retained',
    });
    const held = deferred<ReturnType<typeof page>>();
    let reads = 0;
    let state: Record<string, BoardColumnPage> = {};
    const coordinator = new BoardTaskPageCoordinator(
      apiDouble({ getBoardTaskPage: async () => {
        reads++;
        if (reads === 1) return page(0);
        if (reads === 2) return held.promise;
        throw new Error('Follow-up read unavailable');
      } }),
      { workspaceId: 9, boardId: 7, query: '', archive: 'active', sort: 'manual' },
      'checklist-race', () => null, value => { state = value; },
    );
    coordinator.configure([columnFixture({ id: 1 })]);
    coordinator.start();
    await coordinator.refresh([]);
    const concurrent = coordinator.refresh(['Open']);
    await Promise.resolve();
    const receipt = coordinator.beginStep(previous, { totalCount: 5, completedCount: 0 });
    if (!late) {
      held.resolve(page(1));
      await concurrent;
    }
    receipt.complete(saved);
    receipt.complete(saved);
    assert.equal(state.Open.items[0].completedStepCount, 1);
    receipt.release();
    if (late) {
      held.resolve(page(0));
      await concurrent;
    }
    await coordinator.refresh(['Open']);
    assert.equal(state.Open.items[0].completedStepCount, 1);
    assert.match(state.Open.error ?? '', /Follow-up read unavailable/);
    coordinator.dispose();
  });

  test.each([false, true])(
    'projects a confirmed checklist save with preview=%s without granting fresh paging authority',
    async (inPreview) => {
      const previous = { id: 2, taskId: 1, title: 'Review', isComplete: false, position: 0 };
      const saved = { ...previous, isComplete: true };
      let state: Record<string, BoardColumnPage> = {};
      const api = apiDouble({
        getBoardTaskPage: async () => ({
          items: [
            summaryFixture({
              id: 1,
              stepCount: 2,
              completedStepCount: 0,
              stepPreview: inPreview ? [previous] : [],
            }),
          ],
          totalCount: 1,
          nextCursor: null,
          collectionVersion: 'before-save',
        }),
      });
      const coordinator = new BoardTaskPageCoordinator(
        api,
        { workspaceId: 9, boardId: 7, query: '', archive: 'active', sort: 'manual' },
        'checklist-owner',
        () => null,
        (value) => {
          state = value;
        },
      );
      coordinator.configure([columnFixture({ id: 1 })]);
      coordinator.start();
      await coordinator.refresh([]);

      const rejected = coordinator.beginStep(previous, { totalCount: 2, completedCount: 0 });
      rejected.complete({ ...saved, taskId: 99 });
      rejected.release();
      assert.equal(state.Open.items[0].completedStepCount, 0);

      const save = coordinator.beginStep(previous, inPreview ? undefined : { totalCount: 2, completedCount: 0 });
      save.complete(saved);
      save.release();
      assert.equal(state.Open.items[0].completedStepCount, 1);
      assert.equal(state.Open.items[0].stepPreview?.length, inPreview ? 1 : 0);
      if (inPreview) assert.equal(state.Open.items[0].stepPreview?.[0].isComplete, true);
      assert.equal(state.Open.collectionVersion, 'before-save');

      const undo = coordinator.beginStep(saved, inPreview ? undefined : { totalCount: 2, completedCount: 1 });
      undo.complete(previous);
      undo.release();
      assert.equal(state.Open.items[0].completedStepCount, 0);

      coordinator.dispose();
      const disposed = coordinator.beginStep(previous, { totalCount: 2, completedCount: 0 });
      disposed.complete(saved);
      disposed.release();
      assert.equal(state.Open.items[0].completedStepCount, 0);
    },
  );

  const column = (id: number) =>
    columnFixture({
      id,
      columnName: `Column ${id}`,
      position: id,
    });

  const page = (id: number, cursor: string | null) => ({
    items: [
      summaryFixture({
        id: id * 100 + (cursor ? 2 : 1),
      }),
    ],
    nextCursor: cursor ? null : `next-${id}`,
    collectionVersion: 'one',
    totalCount: 2,
  });

  test('retains loaded windows, anchors and bounded source/target reads across discovery', async () => {
    const calls: {
      id: number;
      cursor: string | null;
      query: {
        query: string;
        archive: 'active' | 'archived';
        sort: string;
        timeZoneId: string;
        anchorTaskId?: number;
        beforeTaskId?: number;
      };
      signal: AbortSignal;
    }[] = [];

    let active = 0;
    let peak = 0;

    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let anchor: BoardScrollAnchor | null = null;

    const api = apiDouble({
      async getBoardTaskPage(workspace, board, id, query, cursor, signal) {
        assert.equal(workspace, 9);
        assert.equal(board, 7);

        calls.push({
          id,
          cursor,
          query,
          signal,
        });
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;

        return page(id, cursor);
      },
    });

    const coordinator = new BoardTaskPageCoordinator(
      api,
      {
        workspaceId: 9,
        boardId: 7,
        query: 'filter',
        archive: 'active',
        sort: 'manual',
      },
      'owner-a',
      () => anchor,
      (value) => {
        state = value;
      },
    );

    coordinator.configure([column(1)]);
    coordinator.start();
    await coordinator.refresh([]);
    await coordinator.more('Column 1');

    assert.deepEqual(
      state['Column 1'].items.map((item) => item.id),
      [101, 102],
    );

    const initialReads = calls.filter((call) => call.id === 1).length;

    coordinator.configure(
      Array.from(
        {
          length: 8,
        },
        (_, i) => column(i + 1),
      ),
    );
    coordinator.configure(
      Array.from(
        {
          length: 12,
        },
        (_, i) => column(i + 1),
      ),
    );
    await coordinator.refresh([]);

    assert.equal(
      calls.filter((call) => call.id === 1).length,
      initialReads,
      'Discovery must not restart a loaded task window',
    );

    assert.deepEqual(
      state['Column 1'].items.map((item) => item.id),
      [101, 102],
    );

    assert.ok(peak <= 4, `Overlapping column discoveries exceeded the request budget: ${peak}`);

    anchor = {
      taskId: 101,
      offset: 18,
    };
    await coordinator.refresh(['Column 1']);

    assert.equal(
      calls.at(-1)!.query.anchorTaskId,
      undefined,
      'A known head window stays unanchored rather than becoming a suffix',
    );

    assert.equal(state['Column 1'].scrollRestore!.offset, 18);

    assert.equal(
      state['Column 1'].scrollRestore!.taskId,
      101,
      'Viewport bookmark is independent from server page anchor',
    );

    const validRestore = state['Column 1'].scrollRestore;

    anchor = null;
    await coordinator.refresh(['Column 1']);

    assert.equal(
      state['Column 1'].scrollRestore,
      validRestore,
      'A transient unrendered viewport must not invent a new row-zero restoration during fast scrolling',
    );

    anchor = {
      taskId: 101,
      offset: 18,
    };
    await coordinator.beginning('Column 1');

    assert.equal(calls.at(-1)!.query.anchorTaskId, undefined);
    assert.equal(state['Column 1'].scrollRestore!.offset, 0);

    const beforeMove = calls.length;

    await coordinator.reconcileMove('Column 1', 'Column 2');

    assert.deepEqual(
      calls
        .slice(beforeMove)
        .map((call) => call.id)
        .sort(),
      [1, 2],
      'A move reconciles only its source and target',
    );

    const beforePrepare = calls.length;

    await coordinator.prepareMove('Column 3');

    assert.equal(
      calls.length,
      beforePrepare + 1,
      'An untouched stale destination gets one authorized preflight read',
    );

    await coordinator.prepareMove('Column 3');

    assert.equal(
      calls.length,
      beforePrepare + 2,
      'Non-publishing preflight must not promote retained rows to fresh authority',
    );

    coordinator.configure([column(2)]);

    assert.equal(state['Column 1'], undefined, 'Removed columns must lose their displayed rows');

    coordinator.dispose();

    const stopped = calls.length;

    await coordinator.more('Column 2');
    await coordinator.refresh();
    coordinator.configure([column(3)]);

    assert.equal(calls.length, stopped, 'Disposed owner must not dispatch more reads');
  });

  test('rejects a late response after its configured reader is removed', async () => {
    let resolveLate!: (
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

    let oldState: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    const late = new BoardTaskPageCoordinator(
      apiDouble({
        getBoardTaskPage: () =>
          new Promise((resolve) => {
            resolveLate = resolve;
          }),
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'old-owner',
      () => null,
      (value) => {
        oldState = value;
      },
    );

    late.configure([column(1)]);
    late.start();
    late.configure([]);
    resolveLate(page(1, null));
    await late.refresh([]);

    assert.deepEqual(oldState, {}, 'Removed reader cannot publish an ignored-abort late response');

    late.dispose();
  });

  test('reconciles acknowledged move receipts with retained windows', async () => {
    await receiptWindows(BoardTaskPageCoordinator);
  });
  test('bounds receipt windows without losing move ownership', async () => {
    await boundedReceiptWindows(BoardTaskPageCoordinator);
  });
  test('retains deep owned history across continuations', async () => {
    await deepOwnedHistory(BoardTaskPageCoordinator);
  });
  test('reads exact known columns rather than draining the catalog', async () => {
    await exactKnownColumnReads(BoardTaskPageCoordinator);
  });
  test('rejects continuations that no longer belong to the current owner', async () => {
    await rejectedOwnedContinuation(BoardTaskPageCoordinator);
  });
  test('admits viewport reads within retention and concurrency budgets', async () => {
    await viewportAdmission(BoardTaskPageCoordinator);
  });
  test('retains current windows while header discovery is held', async () => {
    await heldHeaderDiscovery(BoardTaskPageCoordinator);
  });
  test('recovers mixed revisions without publishing inconsistent memberships', async () => {
    await mixedRevisionConflictRecovery(BoardTaskPageCoordinator);
  });
  test('guards conflict recovery against repeated or retired reads', async () => {
    await guardedConflictRecovery(BoardTaskPageCoordinator);
  });
  test('schedules bounded recovery for an owned conflict', async () => {
    await scheduledConflictRecovery(BoardTaskPageCoordinator);
  });

  async function mixedRevisionConflictRecovery(Coordinator: typeof BoardTaskPageCoordinator) {
    const columns = [1, 2, 3].map((id) =>
      columnFixture({
        id,
        columnName: `Column ${id}`,
      }),
    );

    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let mode = 'initial';

    const calls: {
      id: number;
      query: {
        query: string;
        archive: 'active' | 'archived';
        sort: string;
        timeZoneId: string;
        anchorTaskId?: number;
        beforeTaskId?: number;
      };
      cursor: string | null;
      signal: AbortSignal;
    }[] = [];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number, query, cursor, signal) {
          calls.push({
            id,
            query,
            cursor,
            signal,
          });

          const moved = mode !== 'initial';

          return {
            items:
              id === 1 && moved
                ? []
                : [
                    summaryFixture({
                      id: id === 2 && moved ? 101 : id * 100 + 1,
                    }),
                  ],
            nextCursor: null,
            totalCount: id === 1 && moved ? 0 : 1,
            collectionVersion: moved ? 'v2' : 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'conflict-owner',
      () => ({
        taskId: 101,
        offset: 7,
      }),
      (value) => {
        state = value;
      },
    );

    try {
      coordinator.configure(columns);
      coordinator.start();
      await coordinator.refresh([]);
      mode = 'moved';
      await coordinator.refresh(['Column 2']);

      assert.equal(state['Column 1'].items[0].id, state['Column 2'].items[0].id);

      const before = calls.length;

      await coordinator.recoverMixedRevisionConflicts();

      assert.deepEqual(
        calls
          .slice(before)
          .map((call) => call.id)
          .sort(),
        [1, 2],
        'An external move refreshes only the two mixed-revision retained columns',
      );

      assert.equal(state['Column 1'].items.length, 0);
      assert.equal(state['Column 2'].scrollRestore!.taskId, 101);
      assert.equal(state['Column 2'].scrollRestore!.offset, 7);

      await coordinator.recoverMixedRevisionConflicts();

      assert.equal(calls.length, before + 2, 'Settled conflict recovery does not drain or loop');
    } finally {
      coordinator.dispose();
    }
  }

  async function guardedConflictRecovery(Coordinator: typeof BoardTaskPageCoordinator) {
    const columns = [1, 2, 3].map((id) =>
      columnFixture({
        id,
        columnName: `Column ${id}`,
      }),
    );

    const query: ConstructorParameters<typeof BoardTaskPageCoordinator>[1] = {
      workspaceId: 9,
      boardId: 7,
      query: '',
      archive: 'active',
      sort: 'manual',
    };

    async function fixture() {
      let state: Record<
        string,
        import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
      > = {};

      let mode = 'initial';
      let hold: Promise<void> | undefined;
      let failure: unknown;

      const calls: {
        id: number;
        request: {
          query: string;
          archive: 'active' | 'archived';
          sort: string;
          timeZoneId: string;
          anchorTaskId?: number;
          beforeTaskId?: number;
        };
        cursor: string | null;
        signal: AbortSignal;
      }[] = [];

      const coordinator = new Coordinator(
        apiDouble({
          async getBoardTaskPage(_workspace, _board, id: number, request, cursor, signal) {
            calls.push({
              id,
              request,
              cursor,
              signal,
            });

            if (hold) await hold;

            if (failure) throw failure;

            return {
              items: [
                summaryFixture({
                  id: id === 2 && mode !== 'initial' ? 101 : id * 100 + 1,
                }),
              ],
              totalCount: 1,
              nextCursor: null,
              collectionVersion:
                mode === 'churn' ? `churn-${id}` : mode === 'mixed' && id === 2 ? 'v2' : 'v1',
            };
          },
        }),
        query,
        'guarded-conflict',
        () => null,
        (value) => {
          state = value;
        },
      );

      coordinator.configure(columns);
      coordinator.start();
      await coordinator.refresh([]);

      return {
        coordinator,
        calls,
        state: () => state,
        mode: (value: string) => {
          mode = value;
        },
        hold: (value: Promise<void> | undefined) => {
          hold = value;
        },
        failure: (value: unknown) => {
          failure = value;
        },
      };
    }

    const malformed = await fixture();

    try {
      malformed.mode('same');
      await malformed.coordinator.refresh(['Column 2']);

      const before = malformed.calls.length;

      await malformed.coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        malformed.calls.length,
        before,
        'Same-revision duplicate membership is not auto-refreshed',
      );
    } finally {
      malformed.coordinator.dispose();
    }

    const pinned = await fixture();

    try {
      pinned.mode('mixed');
      await pinned.coordinator.refresh(['Column 2']);
      pinned.coordinator.pin(101, ['Column 1', 'Column 2']);

      const before = pinned.calls.length;

      await pinned.coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        pinned.calls.length,
        before,
        'A pending move retains its overlay and pins without recovery reads',
      );

      pinned.coordinator.unpin(101);

      let release!: (value?: void) => void;

      pinned.hold(
        new Promise((resolve) => {
          release = resolve;
        }),
      );

      const recovering = pinned.coordinator.recoverMixedRevisionConflicts();

      assert.deepEqual(
        pinned.calls
          .slice(before)
          .map((call) => call.id)
          .sort(),
        [1, 2],
      );

      await pinned.coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        pinned.calls.length,
        before + 2,
        'Held recovery publication cannot queue duplicate reads',
      );

      pinned.mode('churn');
      release();
      await recovering;

      for (let index = 0; index < 4; index++)
        await pinned.coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        pinned.calls.length,
        before + 2,
        'Persistent revision churn remains one unresolved recovery episode',
      );

      pinned.hold(undefined);
      pinned.mode('initial');
      await pinned.coordinator.refresh(['Column 1', 'Column 2']);
      await pinned.coordinator.recoverMixedRevisionConflicts();
      pinned.mode('mixed');
      await pinned.coordinator.refresh(['Column 2']);

      const next = pinned.calls.length;

      await pinned.coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        pinned.calls.length,
        next + 2,
        'Only a healthy conflict-free publication resets automatic admission',
      );
    } finally {
      pinned.coordinator.dispose();
    }

    for (const status of [403, 429, 503]) {
      const failing = await fixture();

      try {
        failing.mode('mixed');
        await failing.coordinator.refresh(['Column 2']);
        failing.failure({
          status,
          retryAfterMs: status === 429 ? 60000 : undefined,
        });

        const before = failing.calls.length;

        await failing.coordinator.recoverMixedRevisionConflicts();

        assert.equal(failing.calls.length, before + 2);

        await failing.coordinator.recoverMixedRevisionConflicts();

        assert.equal(
          failing.calls.length,
          before + 2,
          `Failure ${status} cannot automatically retry or bypass RetryAfter`,
        );

        assert.ok(failing.state()['Column 1'].error);

        if (status === 429) assert.ok(failing.state()['Column 1'].retryAt! > Date.now());

        if (status === 403)
          assert.equal(failing.state()['Column 1'].items.length, 0, 'Denial retires old rows');
      } finally {
        failing.coordinator.dispose();
      }
    }

    const retired = await fixture();

    retired.mode('mixed');
    await retired.coordinator.refresh(['Column 2']);

    let release!: (value?: void) => void;

    retired.hold(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const recovering = retired.coordinator.recoverMixedRevisionConflicts();
    const accepted = retired.state();

    retired.coordinator.dispose();
    release();
    await recovering;

    assert.equal(
      retired.state(),
      accepted,
      'An ignored-abort reply cannot publish after query-owner retirement',
    );

    assert.ok(retired.calls.slice(-2).every((call) => call.signal.aborted));
  }

  async function scheduledConflictRecovery(Coordinator: typeof BoardTaskPageCoordinator) {
    const columns = Array.from(
      {
        length: 8,
      },
      (_, index) =>
        columnFixture({
          id: index + 1,
          columnName: `Column ${index + 1}`,
        }),
    );

    let mode = 'initial';
    let active = 0;
    let peak = 0;
    const calls: number[] = [];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          calls.push(id);
          active++;
          peak = Math.max(peak, active);
          await Promise.resolve();
          active--;

          const target = id % 2 === 0;

          return {
            items:
              mode === 'recovered' && !target
                ? []
                : [
                    summaryFixture({
                      id: mode !== 'initial' && target ? (id - 1) * 100 + 1 : id * 100 + 1,
                    }),
                  ],
            nextCursor: null,
            totalCount: mode === 'recovered' && !target ? 0 : 1,
            collectionVersion:
              mode === 'recovered' ? 'v3' : mode === 'mixed' && target ? 'v2' : 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'scheduled-conflicts',
      () => null,
      () => {},
    );

    try {
      coordinator.configure(columns);
      coordinator.start();
      await coordinator.refresh([]);
      mode = 'mixed';
      await coordinator.refresh(
        columns.filter((column) => column.id % 2 === 0).map((column) => column.columnName),
      );

      const before = calls.length;

      mode = 'recovered';
      await coordinator.recoverMixedRevisionConflicts();

      assert.deepEqual(
        calls.slice(before).sort((left, right) => left - right),
        [1, 2, 3, 4, 5, 6, 7, 8],
      );

      assert.ok(peak <= 4, 'Affected-column recovery shares the existing four-slot read scheduler');

      await coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        calls.length,
        before + 8,
        'Resolved multi-conflict recovery does not drain subsequent pages',
      );
    } finally {
      coordinator.dispose();
    }
  }

  async function heldHeaderDiscovery(Coordinator: typeof BoardTaskPageCoordinator) {
    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let visible = [1];
    const calls: number[] = [];

    const columns = [1, 2, 3].map((id) =>
      columnFixture({
        id,
        columnName: `Column ${id}`,
        position: id,
        readKind: 'summary',
        taskCount: 0,
      }),
    );

    const proof = {
      version: 'v1',
      observation: columns,
    };

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id) {
          calls.push(id);

          return {
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'held-header-owner',
      () => null,
      (value) => {
        state = value;
      },
      () => visible,
    );

    try {
      coordinator.configure(columns.slice(0, 2), proof);
      coordinator.start();
      await coordinator.admitViewport();

      assert.equal(calls.length, 0);
      assert.equal(state['Column 1'].loaded, true);

      // A pending header continuation retains discovery rows but temporarily
      // withdraws its accepted proof. Horizontal input must not spend task reads.
      coordinator.configure(columns);
      await coordinator.admitViewport();
      visible = [2, 3];
      await coordinator.admitViewport();

      assert.equal(calls.length, 0, 'Cold summary readers wait for accepted header discovery');

      assert.equal(
        state['Column 2']?.loaded ?? false,
        false,
        'Waiting is not a false empty task page',
      );

      assert.equal(state['Column 3']?.loaded ?? false, false);

      coordinator.configure(columns, proof);
      await coordinator.admitViewport();

      assert.equal(
        calls.length,
        0,
        'Accepted empty metadata proves both newly visible first pages',
      );

      assert.equal(state['Column 2'].loaded, true);
      assert.equal(state['Column 3'].loaded, true);

      coordinator.configure(columns);
      await coordinator.refresh(['Column 2']);

      assert.deepEqual(
        calls,
        [2],
        'Explicit task refresh still obtains authority without header proof',
      );
    } finally {
      coordinator.dispose();
    }
  }

  async function viewportAdmission(Coordinator: typeof BoardTaskPageCoordinator) {
    let visible = [1, 2, 3];

    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let revision = 'v1';
    let failure: { status: number; message: string } | undefined;
    const calls: number[] = [];

    const columns = Array.from(
      {
        length: 50,
      },
      (_, index) =>
        columnFixture({
          id: index + 1,
          columnName: `Column ${index + 1}`,
          position: index,
          readKind: 'summary',
          taskCount: 1,
        }),
    );

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number, _query, _cursor) {
          calls.push(id);

          if (failure) throw failure;

          return {
            items: [
              summaryFixture({
                id: id * 100,
                category: `Column ${id}`,
              }),
            ],
            totalCount: 1,
            nextCursor: null,
            collectionVersion: revision,
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'viewport-owner',
      () => null,
      (value) => {
        state = value;
      },
      () => visible,
    );

    coordinator.configure(columns, {
      version: 'v1',
      observation: columns,
    });
    coordinator.start();
    await coordinator.refresh([]);

    assert.deepEqual(calls, [1, 2, 3], 'Cold discovery admits measured columns, not every header');

    assert.equal(
      state['Column 50'],
      undefined,
      'Offscreen columns remain unloaded, not falsely empty',
    );

    visible = [45, 46, 47];
    await coordinator.admitViewport();

    assert.deepEqual(calls.slice(3), visible);

    visible = [1, 2, 3];
    await coordinator.admitViewport();

    assert.equal(calls.length, 6, 'Revisiting retained windows does not re-read them');

    assert.equal(
      coordinator.hasSuccessfulPages(),
      true,
      'Unloaded far headers cannot block owned refresh completion',
    );

    coordinator.dispose();

    let emptyReads = 0;

    let emptyState!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    const emptyColumns = columns.map((column) => ({
      ...column,
      taskCount: 0,
    }));

    const empty = new Coordinator(
      apiDouble({
        async getBoardTaskPage() {
          emptyReads++;

          if (failure) throw failure;

          return {
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: revision,
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'empty-owner',
      () => null,
      (value) => {
        emptyState = value;
      },
      () => [1],
    );

    empty.configure(emptyColumns, {
      version: 'v1',
      observation: emptyColumns,
    });
    empty.start();
    await empty.refresh([]);

    assert.equal(
      emptyReads,
      0,
      'An authorized zero-task header proves the empty first page at its exact revision',
    );

    assert.equal(emptyState['Column 1'].loaded, true);
    assert.equal(emptyState['Column 1'].collectionVersion, 'v1');
    assert.equal(emptyState['Column 1'].totalCount, 0);

    failure = {
      status: 503,
      message: 'Task authority read unavailable',
    };
    await empty.refresh(['Column 1']);

    assert.equal(emptyReads, 1, 'Loaded refresh still performs a real task read');

    await empty.more('Column 1');

    assert.equal(emptyReads, 2, 'A failed read is never replaced by cached header emptiness');
    assert.equal(emptyState['Column 1'].error, failure.message);

    failure = {
      status: 403,
      message: 'Task authority removed',
    };
    await empty.refresh(['Column 1']);

    assert.equal(emptyState['Column 1'].accessDenied, true);

    failure = undefined;
    await empty.more('Column 1');

    assert.equal(emptyReads, 4, 'Explicit denied-owner retry requires real task authority');

    empty.dispose();

    const mismatchCalls: number[] = [];

    visible = [1];
    revision = 'v2';

    const mismatch = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          mismatchCalls.push(id);

          return {
            items: [
              summaryFixture({
                id: id * 100,
                category: `Column ${id}`,
              }),
            ],
            totalCount: 1,
            nextCursor: null,
            collectionVersion: revision,
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'mismatch-owner',
      () => null,
      () => {},
      () => visible,
    );

    mismatch.configure([columns[0], emptyColumns[1]], {
      version: 'v1',
      observation: columns,
    });
    mismatch.start();
    await mismatch.refresh([]);
    visible = [2];
    await mismatch.admitViewport();

    assert.deepEqual(
      mismatchCalls,
      [1, 2],
      'A different observed task revision invalidates header-empty admission',
    );

    mismatch.dispose();

    let legacyReads = 0;

    const legacy = new Coordinator(
      apiDouble({
        async getBoardTaskPage() {
          legacyReads++;

          return {
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'legacy-owner',
      () => null,
      () => {},
      () => [1],
    );

    legacy.configure(
      [
        columnFixture({
          id: 1,
          columnName: 'Column 1',
          taskCount: 0,
        }),
      ],
      {
        version: 'v1',
        observation: columns,
      },
    );
    legacy.start();
    await legacy.refresh([]);

    assert.equal(
      legacyReads,
      1,
      'Legacy or unsupported metadata never proves an empty task collection',
    );

    legacy.dispose();

    const receiptCalls: number[] = [];

    let receiptState!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    visible = [1, 2];

    const receipt = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          receiptCalls.push(id);

          return {
            items:
              id === 1
                ? [
                    summaryFixture({
                      id: 101,
                      category: 'Column 1',
                      positionKey: 1,
                    }),
                  ]
                : [],
            totalCount: Number(id === 1),
            nextCursor: null,
            collectionVersion: 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'receipt-empty-owner',
      () => null,
      (value) => {
        receiptState = value;
      },
      () => visible,
    );

    receipt.configure([columns[0], emptyColumns[1], emptyColumns[2]], {
      version: 'v1',
      observation: columns,
    });
    receipt.start();
    await receipt.refresh([]);

    assert.deepEqual(receiptCalls, [1]);

    assert.equal(
      receipt.acknowledgeMove(
        101,
        {
          category: 'Column 2',
          effectiveColumnId: 2,
        },
        {
          task: taskFixture({
            descriptionPreview: '',
            colorKey: 'None',
            tags: '',
            isTitleCollapsed: false,
            stepCount: 0,
            completedStepCount: 0,
            attachmentCount: 0,
            id: 101,
            category: 'Column 2',
            positionKey: 2,
            isArchived: false,
          }),
          affectedTasks: [],
        },
      ),
      true,
    );

    visible = [3];
    await receipt.admitViewport();

    assert.deepEqual(
      receiptCalls,
      [1, 3],
      'A committed receipt invalidates old empty-header authority for newly visible readers',
    );

    assert.equal(
      receiptState['Column 2'].items[0].id,
      101,
      'An unrelated discovery read preserves the acknowledged projection',
    );

    receipt.dispose();

    let heldResolve!: (value?: void) => void;
    let heldEntered!: (value?: void) => void;
    let peak = 0;
    let inFlight = 0;
    const entered = new Promise((resolve) => {
      heldEntered = resolve;
    });
    const heldCalls: number[] = [];

    visible = [1, 2, 3, 4, 5, 6];

    const held = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          heldCalls.push(id);
          inFlight++;
          peak = Math.max(peak, inFlight);

          if (id === 1) {
            heldEntered();
            await new Promise((resolve) => {
              heldResolve = resolve;
            });
          }

          inFlight--;

          return {
            items: [],
            totalCount: 0,
            nextCursor: null,
            collectionVersion: 'v1',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'held-viewport-owner',
      () => null,
      () => {},
      () => visible,
    );

    held.configure(columns, {
      version: 'v1',
      observation: columns,
    });
    held.start();
    await entered;
    visible = [44, 45];

    const latest = held.admitViewport();

    heldResolve();
    await latest;

    assert.deepEqual(
      heldCalls,
      [1, 2, 3, 4, 44, 45],
      'Queued offscreen reads retire before dispatch; latest measured columns alone continue',
    );

    assert.ok(peak <= 4);

    await held.admitViewport();

    assert.equal(heldCalls.length, 6, 'Neither retained nor in-flight admissions are duplicated');

    held.dispose();
  }

  async function receiptWindows(Coordinator: typeof BoardTaskPageCoordinator) {
    let snapshot!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    let revision = 1;
    const reads: number[] = [];
    const cursors: string[] = [];

    const rows: import('../../../src/models/collectionSummaries').TaskSummaryDto[][] = [
      Array.from(
        {
          length: 200,
        },
        (_, i) =>
          summaryFixture({
            id: i + 1,
            category: 'A',
            positionKey: i + 1,
            title: `A${i}`,
          }),
      ),
      Array.from(
        {
          length: 200,
        },
        (_, i) =>
          summaryFixture({
            id: i + 201,
            category: 'B',
            positionKey: i + 201,
            title: `B${i}`,
          }),
      ),
    ];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(workspace, board, column: number, _query, cursor: string | null) {
          assert.equal(workspace, 9);
          assert.equal(board, 7);

          reads.push(column);

          if (cursor) cursors.push(cursor);

          if (cursor && !cursor.startsWith(`${revision}:`))
            throw {
              status: 409,
              code: 'paging_collection_changed',
            };

          const offset = cursor ? Number(cursor.split(':')[1]) : 0;

          return {
            items: rows[column - 1].slice(offset, offset + 50),
            totalCount: rows[column - 1].length,
            nextCursor: offset + 50 < rows[column - 1].length ? `${revision}:${offset + 50}` : null,
            collectionVersion: String(revision),
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'receipt-owner',
      () => null,
      (value) => {
        snapshot = value;
      },
    );

    coordinator.configure([
      columnFixture({
        id: 1,
        columnName: 'A',
      }),
      columnFixture({
        id: 2,
        columnName: 'B',
      }),
    ]);
    coordinator.start();
    await coordinator.refresh([]);

    for (let index = 0; index < 3; index++) await coordinator.more('A');

    assert.equal(snapshot.A.items.length, 200);

    const originalCursor = snapshot.B.nextCursor;
    const originalVersion = snapshot.B.collectionVersion;
    const before = reads.length;

    const request = {
      category: 'B',
      effectiveColumnId: 2,
      collectionVersion: '1',
      clientMoveId: 'receipt',
    };

    const result = {
      task: taskFixture({
        descriptionPreview: '',
        colorKey: 'None',
        tags: '',
        isArchived: false,
        isTitleCollapsed: false,
        stepCount: 0,
        completedStepCount: 0,
        attachmentCount: 0,
        id: 1,
        category: 'B',
        positionKey: 201.5,
      }),
      affectedTasks: [
        {
          id: 201,
          category: 'B',
          positionKey: 201,
        },
      ],
      clientMoveId: 'receipt',
    };

    const beforeRebalance = snapshot;

    assert.equal(
      coordinator.acknowledgeMove(1, request, {
        ...result,
        requiresColumnRefresh: true,
      }),
      false,
    );

    assert.equal(
      snapshot,
      beforeRebalance,
      'Rebalance receipt must not publish stale ranks or half-move the retained windows',
    );

    assert.equal(
      reads.length,
      before,
      'Receipt refusal itself never dispatches reads or repeats the write',
    );

    assert.equal(coordinator.acknowledgeMove(1, request, result), true);
    assert.equal(reads.length, before, 'Acknowledgement does not issue source/target GETs');
    assert.equal(snapshot.A.items.length, 199);
    assert.equal(snapshot.A.totalCount, 199);
    assert.equal(snapshot.B.items.length, 51);
    assert.equal(snapshot.B.totalCount, 201);
    assert.equal(snapshot.B.nextCursor, originalCursor);

    assert.equal(
      snapshot.B.collectionVersion,
      originalVersion,
      'Never restamp a stale window with a made-up revision',
    );

    assert.deepEqual(
      snapshot.B.items.slice(0, 3).map((item) => item.id),
      [201, 1, 202],
    );

    const stateBeforeInvalid = snapshot;

    for (const invalid of [
      {
        ...result,
        task: {
          ...result.task,
          boardId: 999,
        },
      },
      {
        ...result,
        task: {
          ...result.task,
          id: 999,
        },
      },
      {
        ...result,
        clientMoveId: 'another-receipt',
      },
      {
        ...result,
        affectedTasks: [result.affectedTasks[0], result.affectedTasks[0]],
      },
      {
        ...result,
        task: {
          ...result.task,
          readKind: 'summary',
        },
      },
    ]) {
      assert.throws(() => coordinator.acknowledgeMove(1, request, invalid));
      assert.equal(snapshot, stateBeforeInvalid);
    }

    rows[0] = rows[0].filter((item) => item.id !== 1);
    rows[1].splice(1, 0, {
      ...result.task,
    });
    revision++;

    const cursorStart = cursors.length;

    await coordinator.more('B');

    assert.equal(
      cursors[cursorStart],
      originalCursor,
      'Old cursor goes to the server unchanged for proper stale validation',
    );

    assert.equal(snapshot.B.collectionVersion, '2');
    assert.equal(snapshot.B.items.filter((item: { id: number }) => item.id === 1).length, 1);

    const preflight = reads.length;

    await coordinator.prepareMove('A');

    assert.equal(reads.length, preflight + 1, 'Next stale destination is authorized afresh');

    coordinator.dispose();

    assert.equal(
      coordinator.acknowledgeMove(1, request, result),
      false,
      'Disposed owner cannot reuse a saved receipt',
    );
  }

  async function boundedReceiptWindows(Coordinator: typeof BoardTaskPageCoordinator) {
    let snapshot!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    let reads = 0;
    let bookmark: Record<string, BoardScrollAnchor> | null = null;

    const rows = [
      Array.from(
        {
          length: 300,
        },
        (_, index) =>
          summaryFixture({
            id: index + 1,
            category: 'A',
            positionKey: index + 1,
          }),
      ),
      Array.from(
        {
          length: 300,
        },
        (_, index) =>
          summaryFixture({
            id: index + 301,
            category: 'B',
            positionKey: index + 301,
          }),
      ),
    ];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, column: number, _query, cursor) {
          reads++;

          const offset = cursor ? Number(cursor) : 0;

          return {
            items: rows[column - 1].slice(offset, offset + 50),
            totalCount: 300,
            nextCursor: offset + 50 < 300 ? String(offset + 50) : null,
            collectionVersion: 'one',
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'bounded-receipt',
      (name: string) => bookmark?.[name] ?? null,
      (value) => {
        snapshot = value;
      },
    );

    coordinator.configure([
      columnFixture({
        id: 1,
        columnName: 'A',
      }),
      columnFixture({
        id: 2,
        columnName: 'B',
      }),
    ]);
    coordinator.start();
    await coordinator.refresh([]);

    for (let page = 1; page < 6; page++) {
      await coordinator.more('A');
      await coordinator.more('B');
    }

    bookmark = {
      A: {
        taskId: 290,
        offset: -8,
      },
      B: {
        taskId: 590,
        offset: -7,
      },
    };
    coordinator.pin(1);

    const before = reads;
    const restore = snapshot.B.scrollRestore?.sequence;

    assert.equal(
      coordinator.acknowledgeMove(
        1,
        {
          category: 'B',
          effectiveColumnId: 2,
          clientMoveId: 'bounded-move',
        },
        {
          task: taskFixture({
            descriptionPreview: '',
            colorKey: 'None',
            tags: '',
            isArchived: false,
            isTitleCollapsed: false,
            stepCount: 0,
            completedStepCount: 0,
            attachmentCount: 0,
            id: 1,
            category: 'B',
            positionKey: 301.5,
          }),
          affectedTasks: [],
          clientMoveId: 'bounded-move',
        },
      ),
      true,
    );

    assert.equal(reads, before, 'Bounded receipt does not add post-move GET fan-out');
    assert.equal(snapshot.A.items.length, 299);
    assert.equal(snapshot.B.items.length, 300);
    assert.equal(snapshot.B.totalCount, 301);

    assert.ok(
      snapshot.B.items.some((row: { id: number }) => row.id === 1),
      'Moved pinned card remains visible in the target window',
    );

    assert.equal(snapshot.B.hasPrevious, true);
    assert.equal(snapshot.B.isAnchoredWindow, true);
    assert.equal(snapshot.B.scrollRestore!.taskId, 590);
    assert.equal(snapshot.B.scrollRestore!.offset, -7);

    assert.notEqual(
      snapshot.B.scrollRestore!.sequence,
      restore,
      'Receipt-driven eviction restores the current target viewport atomically',
    );

    coordinator.unpin(1);
    coordinator.dispose();
  }

  async function exactKnownColumnReads(Coordinator: typeof BoardTaskPageCoordinator) {
    let snapshot!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    let wrong = false;
    let empty = false;
    let reads = 0;

    const makePage = (column: number, cursor: string | null) => ({
      items: empty
        ? []
        : [
            summaryFixture({
              id: cursor ? 3 : column,
              category: wrong && column === 1 ? 'B' : column === 1 ? 'Legacy unmapped' : 'B',
              positionKey: 1,
            }),
          ],
      nextCursor: cursor ? null : 'next',
      collectionVersion: 'one',
      totalCount: 2,
    });

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, column, _query, cursor) {
          reads++;

          return makePage(column, cursor);
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'exact-column-owner',
      () => null,
      (value) => {
        snapshot = value;
      },
    );

    coordinator.configure([
      columnFixture({
        id: 1,
        columnName: 'A',
      }),
      columnFixture({
        id: 2,
        columnName: 'B',
      }),
    ]);
    coordinator.start();
    await coordinator.refresh([]);

    assert.equal(
      snapshot.A.items[0].category,
      'Legacy unmapped',
      'First-column legacy orphan membership remains valid',
    );

    wrong = true;
    await coordinator.more('A');

    assert.equal(snapshot.A.items.length, 1);
    assert.ok(snapshot.A.error, 'A later page from another known column cannot append');

    await coordinator.refresh(['A']);

    assert.equal(snapshot.A.items.length, 1);
    assert.ok(snapshot.A.error, 'A wrong known-column head cannot replace retained rows');

    const before = reads;

    await assert.rejects(coordinator.prepareMove('A'), /destination read did not match/);
    assert.equal(reads, before + 1, 'Wrong-column preflight is not replayed');

    empty = true;
    await coordinator.refresh(['A']);

    assert.equal(snapshot.A.items.length, 1);

    assert.ok(
      snapshot.A.error,
      'Empty first page with a cursor cannot publish non-progressing history',
    );

    await assert.rejects(coordinator.prepareMove('A'), /destination read did not match/);
    coordinator.dispose();
  }

  async function deepOwnedHistory(Coordinator: typeof BoardTaskPageCoordinator) {
    let snapshot!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    let version = 1;
    let churn = false;
    let denied = false;
    let reads = 0;
    let bookmark: BoardScrollAnchor | null = null;
    const published: { count: number; version: string | null; loading: boolean }[] = [];

    const rows = Array.from(
      {
        length: 1100,
      },
      (_, index) =>
        summaryFixture({
          id: index + 1,
          category: 'A',
          positionKey: index + 1,
        }),
    );

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(
          workspace,
          board,
          id,
          query,
          cursor: string | null,
          signal: { throwIfAborted: () => void },
        ) {
          assert.equal(workspace, 9);
          assert.equal(board, 7);
          assert.equal(id, 1);

          signal.throwIfAborted();
          reads++;

          if (cursor && !cursor.startsWith(`${version}:`))
            throw {
              status: 409,
              code: 'paging_collection_changed',
            };

          if (query.beforeTaskId !== undefined) {
            const boundary = rows.findIndex((row) => row.id === query.beforeTaskId);
            const offset = Math.max(0, boundary - 50);

            return {
              items: rows.slice(offset, boundary),
              nextCursor: offset ? `before-${offset}` : null,
              collectionVersion: String(version),
              totalCount: rows.length,
              isAnchoredWindow: true,
            };
          }

          const offset = cursor
            ? Number(cursor.split(':')[1])
            : query.anchorTaskId === undefined
              ? 0
              : rows.findIndex((row) => row.id === query.anchorTaskId);

          if (denied && offset > 0)
            throw {
              status: 403,
              message: 'Protected board access was removed.',
            };

          return {
            items: rows.slice(offset, offset + 50),
            nextCursor: offset + 50 < rows.length ? `${version}:${offset + 50}` : null,
            collectionVersion: String(churn && cursor ? version + 1 : version),
            totalCount: rows.length,
            isAnchoredWindow: query.anchorTaskId !== undefined,
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'deep-owner',
      () => bookmark,
      (value) => {
        snapshot = value;

        if (value.A)
          published.push({
            count: value.A.items.length,
            version: value.A.collectionVersion,
            loading: value.A.loading,
          });
      },
    );

    coordinator.configure([
      columnFixture({
        id: 1,
        columnName: 'A',
      }),
    ]);
    coordinator.start();
    await coordinator.refresh([]);

    for (let page = 1; page < 20; page++) {
      bookmark = {
        taskId: snapshot.A.items.at(-10)!.id,
        offset: -7,
      };
      await coordinator.more('A');
    }

    assert.equal(snapshot.A.items.length, 300);
    assert.equal(snapshot.A.hasPrevious, true);

    const retained = snapshot.A.items.map((item) => item.id);
    const first = retained[0];

    bookmark = {
      taskId: snapshot.A.items.at(-10)!.id,
      offset: -7,
    };
    version++;
    published.length = 0;

    const staleStart = reads;

    await coordinator.more('A');

    assert.equal(
      reads - staleStart,
      7,
      'Only300 already-owned rows are staged; no whole-prefix rebuild',
    );

    assert.deepEqual(
      snapshot.A.items.map((item) => item.id),
      retained,
    );

    assert.equal(snapshot.A.items[0].id, first);
    assert.equal(snapshot.A.isAnchoredWindow, true);
    assert.equal(snapshot.A.hasPrevious, true);
    assert.equal(snapshot.A.scrollRestore!.taskId, bookmark.taskId);
    assert.equal(snapshot.A.scrollRestore!.index, 290);
    assert.equal(snapshot.A.scrollRestore!.offset, -7);

    assert.ok(
      published.every((state) => state.count === 300),
      'A staged refresh never publishes a partial prefix/empty window',
    );

    assert.ok(
      published.every((state) => state.version === '1' || state.version === '2'),
      'Only coherent owned revisions are displayed',
    );

    let backwardReads = 0;

    while (snapshot.A.hasPrevious) {
      bookmark = {
        taskId: snapshot.A.items[5].id,
        offset: 4,
      };

      const before = reads;

      await coordinator.previous('A');

      assert.equal(snapshot.A.error, null);
      assert.equal(reads - before, 1);
      assert.ok(++backwardReads < 30);
      assert.ok(snapshot.A.items.length <= 300);
    }

    assert.equal(
      snapshot.A.items[0].id,
      1,
      'Evicted earlier rows remain reachable by scroll, not a beginning reset',
    );

    churn = true;
    version++;

    const beforeChurn = reads;

    await coordinator.refresh(['A']);

    assert.equal(
      reads - beforeChurn,
      4,
      'Repeated mixed revisions get one automatic restart, not an infinite refresh loop',
    );

    assert.equal(snapshot.A.items.length, 300);
    assert.equal(snapshot.A.refreshRequired, true);

    churn = false;
    denied = true;
    await coordinator.refresh(['A']);

    assert.equal(snapshot.A.items.length, 0);

    assert.equal(
      snapshot.A.accessDenied,
      true,
      'Denial during a staged refresh clears the protected retained graph',
    );

    coordinator.dispose();
  }

  async function rejectedOwnedContinuation(Coordinator: typeof BoardTaskPageCoordinator) {
    let snapshot!: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >;

    let reads = 0;
    let clock = 0;
    let minted = 0;
    let mode = 'normal';
    const issued = new Map();

    const rows = Array.from(
      {
        length: 300,
      },
      (_, index) =>
        summaryFixture({
          id: index + 1,
          category: 'A',
          positionKey: index + 1,
        }),
    );

    const invalid = {
      status: 400,
      code: 'paging_cursor_invalid',
      message: 'The page cursor is invalid or expired. Refresh this collection.',
    };

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, _column, _query, cursor) {
          reads++;

          if (mode === 'initial') throw invalid;

          if (mode === 'denied' && !cursor)
            throw {
              status: 403,
              message: 'Access removed.',
            };

          if (mode === 'mixed' && cursor && issued.get(cursor)?.at === clock)
            throw {
              status: 409,
              code: 'paging_collection_changed',
            };

          if (cursor && clock - issued.get(cursor).at >= 15 * 60 * 1000) throw invalid;

          const offset = cursor ? issued.get(cursor).offset : 0;

          if (mode === 'malformed' && cursor)
            return {
              items: [],
              nextCursor: 'invalid-forward',
              collectionVersion: 'one',
            };

          const nextCursor = offset + 50 < rows.length ? `issued-${++minted}` : null;

          if (nextCursor)
            issued.set(nextCursor, {
              offset: offset + 50,
              at: clock,
            });

          return {
            items: rows.slice(offset, offset + 50),
            nextCursor,
            collectionVersion: 'one',
            totalCount: rows.length,
          };
        },
      }),
      {
        workspaceId: 9,
        boardId: 7,
        query: '',
        archive: 'active',
        sort: 'manual',
      },
      'issued-owner',
      () => ({
        taskId: 144,
        offset: -4,
      }),
      (value) => {
        snapshot = value;
      },
    );

    coordinator.configure([
      columnFixture({
        id: 1,
        columnName: 'A',
      }),
    ]);
    mode = 'initial';
    coordinator.start();
    await coordinator.refresh([]);

    assert.equal(reads, 1, 'Initial400 cannot automatically restart');

    mode = 'normal';
    await coordinator.refresh(['A']);
    await coordinator.more('A');
    await coordinator.more('A');

    assert.equal(snapshot.A.items.length, 150);

    clock += 15 * 60 * 1000 + 1;

    const beforeExpiry = reads;

    await coordinator.more('A');

    assert.equal(
      reads - beforeExpiry,
      4,
      'Invalid-or-expired issued cursor gets one150-row authorized prefix rebuild',
    );

    assert.equal(snapshot.A.items.length, 150);
    assert.equal(snapshot.A.items[0].id, 1);
    assert.equal(snapshot.A.scrollRestore!.taskId, 144);
    assert.equal(snapshot.A.error, null);
    assert.equal(snapshot.A.isAnchoredWindow, false);

    await coordinator.more('A');

    assert.equal(
      snapshot.A.items.length,
      200,
      'Actual fresh issued continuation remains reachable',
    );

    clock += 15 * 60 * 1000 + 1;

    const secondExpiry = reads;

    await coordinator.more('A');

    assert.equal(
      reads - secondExpiry,
      5,
      'A later independent gesture has a new bounded recovery budget, not a lifetime single recovery',
    );

    mode = 'malformed';

    const bad = reads;

    await coordinator.more('A');

    assert.equal(
      reads - bad,
      1,
      'Malformed returned page cannot acquire an owned server-rejection marker',
    );

    assert.equal(snapshot.A.items.length, 200);
    assert.equal(snapshot.A.refreshRequired, true);

    mode = 'normal';
    await coordinator.refresh(['A']);
    clock += 15 * 60 * 1000 + 1;
    mode = 'mixed';

    const combined = reads;

    await coordinator.more('A');

    assert.equal(reads - combined, 3, 'An issued400 then staged409 share one restart budget');
    assert.equal(snapshot.A.items.length, 200);
    assert.equal(snapshot.A.refreshRequired, true);

    mode = 'normal';
    await coordinator.refresh(['A']);
    clock += 15 * 60 * 1000 + 1;
    mode = 'denied';
    await coordinator.more('A');

    assert.equal(snapshot.A.items.length, 0);
    assert.equal(snapshot.A.accessDenied, true, 'Fresh read denial clears previously owned rows');

    coordinator.dispose();
  }
});
