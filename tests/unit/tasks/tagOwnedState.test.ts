import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import {
  BoundedBoardWindow,
  type BoardWindowBookmark,
  type BoardWindowState,
} from '../../../src/features/shared/BoundedBoardWindow.ts';
import { SelectedTagColors } from '../../../src/features/tags/SelectedTagColors.ts';

describe('owned tag state', () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  test('coalesces mounted colors and enforces ownership, cooldown and denial', async () => {
    let calls: { workspaceId: number; tags: string }[] = [];
    let held!: (value?: void) => void;
    let mode = 'ready';
    let now = 1000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);

    const reader = new SelectedTagColors(
      async (workspaceId, tags, signal) => {
        calls.push({ workspaceId, tags });

        assert.ok(tags.length <= 2000);

        if (mode === 'held')
          await new Promise((resolve) => {
            held = resolve;
          });

        if (mode === 'denied') throw { status: 403 };

        if (mode === 'throttled') throw { status: 429, retryAfterMs: 12000 };

        signal.throwIfAborted();

        return {
          collectionVersion: 'v1',
          items: tags.split(',').map((name) => ({
            name,
            selected:
              name === 'unknown'
                ? null
                : {
                    id: 9,
                    workspaceId,
                    name: 'Canonical server name',
                    colorHex: workspaceId === 1 ? '#123456' : '#abcdef',
                  },
          })),
        };
      },
      () => {},
    );

    try {
      const releases = Array.from({ length: 60 }, (_, index) =>
        reader.acquire(1, [`Tag${index}`, 'unknown', 'i', 'I']),
      );

      await settle();

      assert.equal(calls.length, 1, 'Mounted cards coalesce into one selection read, not sixty');
      assert.equal(reader.get(1, 'i')!.name, 'Canonical server name');

      assert.equal(
        reader.get(1, 'unknown'),
        null,
        'Unknown raw names remain distinct and unresolved',
      );

      const other = reader.acquire(2, ['Tag0']);

      await settle();

      assert.equal(reader.get(2, 'Tag0')!.colorHex, '#abcdef');
      assert.equal(reader.get(1, 'Tag0')!.colorHex, '#123456');

      const beforeRetirement = calls.length;

      reader.retireAuthority(1);
      await settle();

      assert.equal(
        reader.get(1, 'Tag0'),
        undefined,
        'Discovery denial retires shared same-workspace colors',
      );

      assert.equal(
        reader.get(2, 'Tag0')!.colorHex,
        '#abcdef',
        'Another authorized workspace retains its own colors',
      );

      assert.equal(calls.length, beforeRetirement, 'Authority loss cannot automatically retry');

      reader.retry();
      await settle();

      assert.equal(
        reader.get(1, 'Tag0')!.colorHex,
        '#123456',
        'Explicit Retry proves current metadata again',
      );

      releases.forEach((release) => release());
      other();
      await settle();

      assert.equal(reader.retainedCount(), 0);
      assert.equal(reader.ownedCount(), 0);

      const many = reader.acquire(
        1,
        Array.from({ length: 300 }, (_, index) => `${index}-${'long'.repeat(7)}`),
      );

      const before = calls.length;

      for (let turn = 0; turn < 20 && reader.retainedCount() < 300; turn++) await settle();

      assert.equal(reader.retainedCount(), 300);
      assert.ok(calls.length - before < 10, 'Reads are text-bounded batches');

      many();
      await settle();
      mode = 'held';

      const releaseHeld = reader.acquire(1, ['gone']);

      await settle();
      releaseHeld();
      held();
      await settle();

      assert.equal(reader.retainedCount(), 0, 'Late response cannot restore evicted chip metadata');

      mode = 'throttled';

      const cooldown = reader.acquire(1, ['cooldown']);

      await settle();

      const blocked = calls.length;

      reader.retry();
      await settle();

      assert.equal(calls.length, blocked);

      now += 12001;
      mode = 'ready';
      reader.retry();
      await settle();

      assert.equal(calls.length, blocked + 1);

      mode = 'denied';
      reader.invalidate(1);
      await settle();

      assert.equal(reader.retainedCount(), 0);
      assert.equal(reader.hasLostAuthority(1), true);

      cooldown();
      reader.dispose();
      reader.retry();
      await settle();

      assert.equal(reader.ownedCount(), 0);
    } finally {
      reader.dispose();
      clock.mockRestore();
    }
  });

  test('recovers selection revisions during repeated moves with bounded revalidation', async () => {
    let revision = 1;
    let selectionReads = 0;
    let conflicts = 0;

    const movingColors = new SelectedTagColors(
      async (workspaceId, tags) => {
        selectionReads++;

        if (conflicts-- > 0) throw { status: 409, code: 'paging_collection_changed' };

        return {
          collectionVersion: `move-${revision}`,
          items: tags.split(',').map((name) => ({
            name,
            selected: { id: name === 'stable' ? 1 : 2, workspaceId, name, colorHex: '#FFD43B' },
          })),
        };
      },
      () => {},
    );

    const stable = movingColors.acquire(1, ['stable']);

    await settle();

    try {
      for (let move = 0; move < 5; move++) {
        revision++;

        const release = movingColors.acquire(1, [`new-${move}`]);

        await settle();

        assert.equal(
          movingColors.error,
          null,
          'Successive valid selection revisions are not a lasting color failure',
        );

        assert.equal(movingColors.get(1, 'stable')?.colorHex, '#FFD43B');
        assert.equal(movingColors.get(1, `new-${move}`)?.colorHex, '#FFD43B');

        release();
      }

      conflicts = 1;

      const release = movingColors.acquire(1, ['concurrent-move']);

      await settle();

      assert.equal(
        movingColors.error,
        null,
        'A read-only optimistic conflict gets bounded automatic recovery',
      );

      assert.equal(movingColors.get(1, 'stable')?.colorHex, '#FFD43B');
      assert.equal(movingColors.get(1, 'concurrent-move')?.colorHex, '#FFD43B');
      assert.ok(selectionReads <= 14, 'Version churn must not create an automatic refresh loop');

      release();
    } finally {
      stable();
      movingColors.dispose();
    }
  });

  test('transfers colors across a same-commit card handoff until authority is lost', async () => {
    let handoffReads = 0;

    const handoffColors = new SelectedTagColors(
      async (workspaceId, names) => {
        handoffReads++;

        return {
          collectionVersion: 'handoff',
          items: names.split(',').map((name) => ({
            name,
            selected: { id: 1, workspaceId, name, colorHex: '#FFD43B' },
          })),
        };
      },
      () => {},
    );

    const leaveColumn = handoffColors.acquire(1, ['only-on-this-card']);

    await settle();
    leaveColumn();

    const enterColumn = handoffColors.acquire(1, ['only-on-this-card']);

    assert.equal(handoffColors.get(1, 'only-on-this-card')?.colorHex, '#FFD43B');

    await settle();

    assert.equal(
      handoffReads,
      1,
      'A same-commit card move transfers metadata ownership without a neutral flash or HTTP read',
    );

    enterColumn();
    handoffColors.retireAuthority(1);

    const deniedHandoff = handoffColors.acquire(1, ['only-on-this-card']);

    assert.equal(
      handoffColors.get(1, 'only-on-this-card'),
      undefined,
      'Authority loss must also retire same-commit handoff metadata',
    );

    deniedHandoff();
    await settle();

    assert.equal(handoffColors.retainedCount(), 0);

    handoffColors.dispose();
  });

  test('bounds revalidation even when every batch changes revision', async () => {
    let churnReads = 0;

    const churnColors = new SelectedTagColors(
      async (workspaceId, names) => ({
        collectionVersion: `churn-${++churnReads}`,
        items: names.split(',').map((name, index) => ({
          name,
          selected: { id: index + 1, workspaceId, name, colorHex: '#FFD43B' },
        })),
      }),
      () => {},
    );

    const releaseChurn = churnColors.acquire(
      1,
      Array.from({ length: 200 }, (_, index) => `${index}-${'long'.repeat(8)}`),
    );

    for (let turn = 0; turn < 20; turn++) await settle();

    assert.equal(churnColors.error, null);
    assert.equal(churnColors.retainedCount(), 200);
    assert.ok(churnReads <= 8, 'Even a new version on every batch has a finite revalidation wave');

    releaseChurn();
    await settle();

    assert.equal(churnColors.retainedCount(), 0);

    churnColors.dispose();
  });

  test('refreshes a saved tag without losing mounted colors or replaying denied reads', async () => {
    let created = false;
    let creationReads = 0;
    let completeCreationRead!: (value?: void) => void;

    const creationColors = new SelectedTagColors(
      async (workspaceId, names, signal) => {
        creationReads++;

        if (created)
          await new Promise((resolve) => {
            completeCreationRead = resolve;
          });

        signal.throwIfAborted();

        return {
          collectionVersion: created ? 'saved-tag' : 'unsaved-tag',
          items: names.split(',').map((name) => ({
            name,
            selected:
              name === 'draft-name' && !created
                ? null
                : { id: 1, workspaceId, name, colorHex: '#22A06B' },
          })),
        };
      },
      () => {},
    );

    const releaseExisting = creationColors.acquire(1, ['existing']);
    const releaseDraft = creationColors.acquire(1, ['draft-name']);

    await settle();

    assert.equal(
      creationColors.get(1, 'draft-name'),
      null,
      'An unsaved name legitimately has no catalog color yet',
    );

    created = true;
    creationColors.refresh();

    assert.equal(
      creationColors.get(1, 'existing')?.colorHex,
      '#22A06B',
      'Mutation refresh retains confirmed mounted colors',
    );

    assert.equal(
      creationColors.get(1, 'draft-name'),
      undefined,
      'A saved task must retire its cached missing-tag result',
    );

    await settle();
    completeCreationRead();
    await settle();

    assert.equal(
      creationColors.get(1, 'draft-name')?.colorHex,
      '#22A06B',
      'The saved color arrives before any move/remount',
    );

    assert.equal(
      creationReads,
      2,
      'The acknowledged mutation causes one bounded revalidation, not a read loop',
    );

    releaseDraft();

    const releaseSavedCard = creationColors.acquire(1, ['draft-name']);

    assert.equal(creationColors.get(1, 'draft-name')?.colorHex, '#22A06B');

    await settle();

    assert.equal(
      creationReads,
      2,
      'Moving the newly saved card does not discover a different color',
    );

    creationColors.retireAuthority(1);
    creationColors.refresh();
    await settle();

    assert.equal(
      creationColors.get(1, 'existing'),
      undefined,
      'Mutation refresh never overrides an authority denial',
    );

    assert.equal(creationReads, 2);

    releaseExisting();
    releaseSavedCard();
    creationColors.dispose();
  });

  test('traverses a bounded tag catalog forward and backward', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      id: index + 1,
      name: `Tag${index + 1}`,
      workspaceId: 1,
      colorHex: '#123456',
    }));

    let bookmark: BoardWindowBookmark | null = null;

    let state!: BoardWindowState<{
      id: number;
      name: string;
      workspaceId: number;
      colorHex: string;
    }>;

    const window = new BoundedBoardWindow(
      async ({ cursor, anchorId, beforeId }) => {
        const end = beforeId === undefined ? undefined : beforeId - 1;

        const start = cursor
          ? Number(cursor)
          : end !== undefined
            ? Math.max(0, end - 50)
            : (anchorId ?? 1) - 1;

        return {
          items: rows.slice(start, end ?? start + 50),
          collectionVersion: 'v1',
          totalCount: 1000,
          nextCursor:
            end !== undefined
              ? start
                ? String(start)
                : null
              : start + 50 < rows.length
                ? String(start + 50)
                : null,
          isAnchoredWindow: anchorId !== undefined || beforeId !== undefined,
        };
      },
      () => bookmark,
      (next) => {
        state = next;

        assert.ok(next.items.length <= 300);
      },
      300,
    );

    await window.refresh();

    const seen = new Set(state.items.map((row) => row.id));

    for (let gesture = 0; state.hasMore && gesture < 40; gesture++) {
      bookmark = { id: state.items.at(-10)!.id, offset: -7 };
      await window.loadMore();
      state.items.forEach((row) => seen.add(row.id));
    }

    assert.equal(seen.size, 1000);
    assert.equal(state.totalCount, 1000);

    const reverse = new Set(state.items.map((row) => row.id));

    for (let gesture = 0; state.hasPrevious && gesture < 40; gesture++) {
      bookmark = { id: state.items[5].id, offset: 7 };
      await window.loadPrevious();
      state.items.forEach((row) => reverse.add(row.id));
    }

    assert.equal(reverse.size, 1000);
    assert.equal(state.items[0].id, 1);

    window.dispose();
  });

  test('recovers a deleted origin from the surviving visible real identity', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      id: index + 1,
      name: `Tag${index + 1}`,
      workspaceId: 1,
      colorHex: '#123456',
    }));

    let bookmark: BoardWindowBookmark | null = null;

    let state!: BoardWindowState<{
      id: number;
      name: string;
      workspaceId: number;
      colorHex: string;
    }>;

    let deletedOrigin = false;

    let recoveryReads: {
      cursor: string | null;
      anchorId: number | undefined;
      beforeId: number | undefined;
    }[] = [];

    bookmark = null;

    const recovering = new BoundedBoardWindow(
      async ({ cursor, anchorId, beforeId }) => {
        recoveryReads.push({ cursor, anchorId, beforeId });

        if (deletedOrigin && anchorId === state.items[0]?.id && anchorId !== bookmark?.id)
          throw { status: 404, code: 'paging_resource_not_found' };

        const end = beforeId === undefined ? undefined : beforeId - 1;

        const start = cursor
          ? Number(cursor)
          : end !== undefined
            ? Math.max(0, end - 50)
            : (anchorId ?? 1) - 1;

        return {
          items: rows.slice(start, end ?? start + 50),
          collectionVersion: deletedOrigin ? 'v2' : 'v1',
          totalCount: 1000,
          nextCursor:
            end !== undefined
              ? start
                ? String(start)
                : null
              : start + 50 < rows.length
                ? String(start + 50)
                : null,
          isAnchoredWindow: anchorId !== undefined || beforeId !== undefined,
        };
      },
      () => bookmark,
      (next) => {
        state = next;
      },
      300,
    );

    await recovering.refresh();

    for (let gesture = 0; state.items.at(-1)!.id < 700; gesture++) {
      assert.ok(gesture < 20);

      bookmark = { id: state.items.at(-10)!.id, offset: -7 };
      await recovering.loadMore();
    }

    bookmark = { id: state.items[180].id, offset: 7 };

    const visible = bookmark.id;
    const staleOrigin = state.items[0].id;

    deletedOrigin = true;
    recoveryReads = [];
    await recovering.refresh();

    assert.equal(recoveryReads[0].anchorId, staleOrigin);

    assert.equal(
      recoveryReads[1].anchorId,
      visible,
      'A surviving deep visible real-ID is the recovery origin, never row one',
    );

    assert.equal(state.items[0].id, visible);
    assert.equal(state.hasPrevious, true);
    assert.equal(bookmark.offset, 7);
    assert.ok(state.items.length <= 300);

    recovering.dispose();
  });
});
