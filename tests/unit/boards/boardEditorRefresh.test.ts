import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import {
  BoardTaskPageCoordinator,
  BoardTaskPageCoordinator as Coordinator,
} from '../../../src/features/boards/BoardTaskPageCoordinator.ts';
import type { BoardColumnPage } from '../../../src/features/boards/useBoardTaskPages';
import { apiDouble } from '../../support/transport';
import {
  column as columnFixture,
  taskSummary as summaryFixture,
  task as taskFixture,
} from '../../support/models';

describe('board editor refresh', () => {
  test.each([
    ['warm', 'source'],
    ['warm', 'target'],
    ['cold', 'source'],
    ['cold', 'target'],
  ])('keeps editor membership coherent with %s cache and held %s read', async (cache, held) => {
    await editorRoundtrip(Coordinator, cache, held);
  });

  test.each([
    'duplicate',
    'failure',
    'denied',
    'removed',
    'replaced',
    'disposed',
    'overlap',
    'receipt',
  ])('guards refresh against %s', async (outcome) => {
    await refreshGuards(Coordinator, outcome);
  });

  test('refreshes the maximum retained windows without exceeding read or row budgets', async () => {
    await maximumWindows(Coordinator);
  });

  async function editorRoundtrip(
    Coordinator: typeof BoardTaskPageCoordinator,
    cache: string,
    held: string,
  ) {
    const columns = Array.from({ length: 12 }, (_, index) =>
      columnFixture({
        id: index + 1,
        boardId: 22,
        columnName: index === 0 ? 'Closed' : `QA Column ${String(index).padStart(3, '0')}`,
      }),
    );

    let category = 'Closed';
    let revision = 1;
    let visible = [1];

    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let hold: number | null = null;
    let release: ((value?: void) => void) | undefined;
    const calls: { id: number; revision: number }[] = [];
    const publications: Record<string, BoardColumnPage>[] = [];

    const retention: {
      warmWindows: number;
      retainedRows: number;
      protectedWindows: number;
      protectedOverflow: number;
      inFlightWindows: number;
      inFlightReads: number;
      queuedReads: number;
      stagedRows: number;
      residentColumnIds: number[];
      protectedColumnIds: number[];
      pendingColumnIds: number[];
    }[] = [];

    const moved = () =>
      summaryFixture({
        id: 1,
        boardId: 22,
        category,
        title: 'KT column paging task QA Column 001',
        positionKey: 1,
        stepCount: 1,
        attachmentCount: 1,
        stepPreview: [{ id: 71, title: 'Keep unchecked', position: 0, isComplete: false }],
      });

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          calls.push({ id, revision });

          const items: import('../../../src/models/collectionSummaries').TaskSummaryDto[] = [
            summaryFixture({
              id: id + 100,
              boardId: 22,
              category: columns[id - 1].columnName,
              positionKey: 2,
            }),
          ];

          if (columns[id - 1].columnName === category) items.unshift(moved());

          const page = {
            items,
            totalCount: items.length,
            nextCursor: null,
            collectionVersion: `v${revision}`,
          };

          if (hold === id)
            await new Promise<void>((resolve) => {
              release = resolve;
            });

          return page;
        },
      }),
      { workspaceId: 6, boardId: 22, query: '', archive: 'active', sort: 'manual' },
      cache,
      () => null,
      (next) => {
        state = next;
        publications.push(next);

        if (coordinator) retention.push(coordinator.retention());
      },
      () => visible,
    );

    coordinator.configure(columns);
    coordinator.start();
    await coordinator.refresh([]);

    const refresh = () =>
      coordinator.refreshRetained ? coordinator.refreshRetained() : coordinator.refresh();

    try {
      // The editor can choose a configured destination that the board has never read.
      category = columns[5].columnName;
      revision++;
      await refresh();
      visible = [6];
      await coordinator.admitViewport();

      assert.equal(state[category].totalCount, 2);
      assert.equal(state[category].items[0].attachmentCount, 1);
      assert.equal(state[category].items[0].stepPreview![0].isComplete, false);

      if (cache === 'cold') {
        for (const id of [2, 3, 4, 5, 7, 8, 9, 10, 11, 12]) {
          visible = [id];
          await coordinator.admitViewport();
        }

        visible = [6];
        await coordinator.admitViewport();

        assert.equal(state.Closed.items.length, 0, 'Earlier source has actually been evicted');

        visible = [1, 6];
      }

      const start = publications.length;
      const before = calls.length;

      category = 'Closed';
      revision++;
      hold = held === 'source' ? 6 : 1;

      const pending = refresh();

      await until(() => Boolean(release));
      await new Promise((resolve) => setTimeout(resolve, 0));

      const intermediate = publications.slice(start);

      assert.ok(
        intermediate.some((pages) => Object.values(pages).some((page) => page.loading)),
        'Owned refresh remains visibly busy',
      );

      for (const pages of intermediate)
        assertCoherent(pages, 'Held source refresh cannot publish an editor-created duplicate');

      hold = null;
      release!();
      await pending;

      for (const pages of publications.slice(start))
        assertCoherent(pages, 'Each refresh publication stays coherent');

      assert.equal(state.Closed.totalCount, 2);
      assert.equal(state[columns[5].columnName].totalCount, 1);
      assert.equal(state.Closed.items[0].stepCount, 1);
      assert.equal(state.Closed.items[0].attachmentCount, 1);

      assert.ok(
        calls.length - before <= 9,
        'The refresh retains the existing warm-window/read scope',
      );

      assert.ok(
        retention.every(
          (value) =>
            value.warmWindows <= 8 + value.protectedOverflow &&
            value.protectedOverflow <= 1 &&
            value.inFlightReads <= 4,
        ),
        'Original cache/protected/read bounds remain',
      );

      assert.ok(
        retention.every((value) => value.stagedRows <= 16),
        'The baseline retains at most the previous bounded cache summaries',
      );

      assert.ok(
        retention.every((value) => value.retainedRows + value.stagedRows <= 20),
        'Aggregate distinct old/new row references remain finite',
      );

      for (const value of retention.filter((value) => value.warmWindows > 8)) {
        assert.equal(
          value.protectedWindows,
          value.warmWindows,
          'Every overflow resident has actual protection',
        );

        assert.ok(
          value.pendingColumnIds.length > 0,
          'The overflow occurs while forced refresh readers are queued',
        );

        assert.deepEqual(
          value.residentColumnIds,
          value.protectedColumnIds,
          'No unexplained resident escapes protection',
        );

        console.log(`${cache}/${held}: forced overflow=${JSON.stringify(value)}`);
      }

      assert.equal(
        coordinator.retention().stagedRows,
        0,
        'Settled publication releases every extra baseline row',
      );

      assert.ok(
        coordinator.retention().warmWindows <= 8,
        'Settled cache returns to its ordinary eight-window target',
      );

      console.log(
        `${cache}/${held}: peak warm=${Math.max(...retention.map((value) => value.warmWindows))}, staged=${Math.max(...retention.map((value) => value.stagedRows))}, aggregate=${Math.max(...retention.map((value) => value.retainedRows + value.stagedRows))}`,
      );
    } finally {
      release?.();
      coordinator.dispose();
    }
  }

  async function refreshGuards(Coordinator: typeof BoardTaskPageCoordinator, outcome: string) {
    const columns = [
      columnFixture({ id: 1, boardId: 22, columnName: 'Closed' }),
      columnFixture({ id: 2, boardId: 22, columnName: 'Offpage' }),
    ];

    let state: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    > = {};

    let mode = 'initial';
    let release: ((value?: void) => void) | undefined;
    let reads = 0;

    const publications: Record<
      string,
      import('../../../src/features/boards/useBoardTaskPages.ts').BoardColumnPage
    >[] = [];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number) {
          reads++;

          const capturedMode = mode;

          if (capturedMode !== 'initial' && id === 2)
            await new Promise<void>((resolve) => {
              release = resolve;
            });

          if (capturedMode !== 'initial' && id === 1 && ['failure', 'denied'].includes(outcome))
            throw { status: outcome === 'denied' ? 403 : 503, message: 'Explicit read failure' };

          const moved = capturedMode !== 'initial';
          const contains = moved ? id === 2 || outcome === 'duplicate' : id === 1;

          return {
            items: contains
              ? [summaryFixture({ id: 1, boardId: 22, category: columns[id - 1].columnName })]
              : [],
            totalCount: contains ? 1 : 0,
            collectionVersion: moved ? capturedMode : 'v1',
            nextCursor: null,
          };
        },
      }),
      { workspaceId: 6, boardId: 22, query: '', archive: 'active', sort: 'manual' },
      outcome,
      () => null,
      (next) => {
        state = next;
        publications.push(next);
      },
    );

    coordinator.configure(columns);
    coordinator.start();
    await coordinator.refresh([]);
    mode = 'v2';

    const pending = coordinator.refreshRetained();

    await until(() => Boolean(release));
    await new Promise((resolve) => setTimeout(resolve, 0));

    if (outcome === 'failure')
      assert.equal(
        state.Closed.error,
        'Explicit read failure',
        'A failure is visible before the remaining read settles',
      );

    if (outcome === 'denied') {
      assert.equal(state.Closed.accessDenied, true);

      assert.deepEqual(
        state.Closed.items,
        [],
        'Denial immediately withdraws baseline private rows',
      );
    }

    if (outcome === 'removed') coordinator.configure([columns[1]]);

    if (outcome === 'replaced') {
      coordinator.configure([{ ...columns[0], id: 3 }, columns[1]]);

      assert.deepEqual(
        state.Closed?.items ?? [],
        [],
        'Same-name replacement cannot render an old column identity baseline',
      );
    }

    if (outcome === 'receipt') {
      // A write already in flight may finish after the editor's revision refresh
      // begins. Use the existing saved-overlay/read-recovery path until it settles.
      assert.equal(
        coordinator.acknowledgeMove(
          1,
          { category: 'Offpage', effectiveColumnId: 2 },
          {
            task: taskFixture({
              descriptionPreview: '',
              colorKey: 'None',
              tags: '',
              isTitleCollapsed: false,
              stepCount: 0,
              completedStepCount: 0,
              attachmentCount: 0,
              id: 1,
              boardId: 22,
              category: 'Offpage',
              positionKey: 1,
              isArchived: false,
            }),
            affectedTasks: [],
          },
        ),
        false,
        'A pending retained refresh cannot accept a receipt its baseline would contradict',
      );
    }

    if (outcome === 'disposed') {
      coordinator.dispose();

      const before = publications.length;

      release!();
      await pending;

      assert.equal(
        publications.length,
        before,
        'Disposed old owner cannot commit its baseline or late completion',
      );

      assert.equal(coordinator.retention().stagedRows, 0);

      return;
    }

    let overlapping: Promise<void> | undefined;

    if (outcome === 'overlap') {
      mode = 'v3';
      overlapping = coordinator.refreshRetained();
    }

    const firstRelease = release;

    release = undefined;
    firstRelease!();

    if (overlapping) {
      await until(() => Boolean(release));
      await new Promise((resolve) => setTimeout(resolve, 0));

      assert.equal(
        state.Closed.collectionVersion,
        'v1',
        'An earlier cohort cannot commit over the queued newer revision',
      );

      release!();
    }

    await pending;
    await overlapping;

    if (outcome === 'duplicate') {
      assert.equal(
        Object.values(state)
          .flatMap((page) => page.items)
          .filter((item) => item.id === 1).length,
        2,
        'A genuine settled same-revision duplicate remains visible to the existing warning',
      );

      const before = reads;

      await coordinator.recoverMixedRevisionConflicts();

      assert.equal(
        reads,
        before,
        'Malformed same-revision data gains no automatic read permission',
      );
    }

    if (outcome === 'failure') assert.equal(state.Closed.error, 'Explicit read failure');

    if (outcome === 'removed')
      assert.equal(state.Closed, undefined, 'Removed column baseline cannot be restored at commit');

    if (outcome === 'overlap')
      assert.equal(state.Offpage.collectionVersion, 'v3', 'The latest bounded drain wins');

    assert.equal(coordinator.retention().stagedRows, 0, `${outcome} releases staged references`);

    coordinator.dispose();
  }

  async function maximumWindows(Coordinator: typeof BoardTaskPageCoordinator) {
    const columns = Array.from({ length: 9 }, (_, index) =>
      columnFixture({ id: index + 1, boardId: 22, columnName: `Column ${index + 1}` }),
    );
    let visible = columns.slice(0, 8).map((column) => column.id);
    let revision = 1;
    let hold = false;
    let release: ((value?: void) => void) | undefined;

    const samples: {
      warmWindows: number;
      retainedRows: number;
      protectedWindows: number;
      protectedOverflow: number;
      inFlightWindows: number;
      inFlightReads: number;
      queuedReads: number;
      stagedRows: number;
      residentColumnIds: number[];
      protectedColumnIds: number[];
      pendingColumnIds: number[];
    }[] = [];

    const coordinator = new Coordinator(
      apiDouble({
        async getBoardTaskPage(_workspace, _board, id: number, _query, cursor) {
          const offset = Number(cursor ?? 0);

          const page = {
            items: Array.from({ length: 50 }, (_, index) =>
              summaryFixture({
                id: id * 1000 + offset + index + 1,
                boardId: 22,
                category: `Column ${id}`,
                positionKey: offset + index,
                title: `Task ${index}`,
              }),
            ),
            nextCursor: offset + 50 < 300 ? String(offset + 50) : null,
            totalCount: 300,
            collectionVersion: `v${revision}`,
          };

          if (hold && id === 9 && offset === 0)
            await new Promise<void>((resolve) => {
              release = resolve;
            });

          return page;
        },
      }),
      { workspaceId: 6, boardId: 22, query: '', archive: 'active', sort: 'manual' },
      'maximum',
      () => null,
      () => {
        samples.push(coordinator.retention());
      },
      () => visible,
    );

    coordinator.configure(columns);
    coordinator.start();
    await coordinator.refresh([]);

    for (const column of columns.slice(0, 8))
      for (let page = 1; page < 6; page++) await coordinator.more(column.columnName);

    assert.equal(
      coordinator.retention().retainedRows,
      2400,
      'Eight full warm windows retain 2,400 rows',
    );

    visible = columns.map((column) => column.id);
    await coordinator.admitViewport();

    for (let page = 1; page < 6; page++) await coordinator.more('Column 9');

    assert.equal(
      coordinator.retention().retainedRows,
      2700,
      'One explicitly visible protected overflow adds one full window',
    );

    assert.equal(coordinator.retention().protectedOverflow, 1);

    revision++;
    hold = true;

    const pending = coordinator.refreshRetained();

    await until(() => Boolean(release));
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.ok(
      coordinator.retention().stagedRows > 0,
      'Actual old/new object references coexist while the last read is held',
    );

    hold = false;
    release!();
    await pending;

    for (const sample of samples) {
      assert.ok(sample.inFlightReads <= 4);
      assert.ok(sample.retainedRows <= 2700);
      assert.ok(sample.stagedRows <= 2700);

      assert.ok(
        sample.retainedRows + sample.stagedRows <= 5400,
        'Current bounded windows plus one bounded baseline cap aggregate distinct references',
      );
    }

    assert.equal(coordinator.retention().stagedRows, 0);

    visible = [1];
    await coordinator.admitViewport();

    assert.equal(coordinator.retention().retainedRows, 2400);
    assert.equal(coordinator.retention().warmWindows, 8);

    coordinator.dispose();

    assert.equal(coordinator.retention().stagedRows, 0);

    console.log(
      `Full windows: peak aggregate=${Math.max(...samples.map((sample) => sample.retainedRows + sample.stagedRows))}/5400, staged=${Math.max(...samples.map((sample) => sample.stagedRows))}/2700; settled extra references=0.`,
    );
  }

  function assertCoherent(pages: Record<string, BoardColumnPage>, message: string) {
    const memberships = Object.values(pages)
      .flatMap((page) => page.items)
      .filter((item) => item.id === 1);

    assert.ok(
      memberships.length <= 1,
      `${message}: ${memberships.map((item) => item.category).join(', ')}`,
    );
  }

  async function until(predicate: () => boolean) {
    await vi.waitFor(() => assert.ok(predicate(), 'Held source read was entered'), {
      timeout: 5000,
      interval: 5,
    });
  }
});
