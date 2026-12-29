import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BoardTaskPageCoordinator } from '../../../src/features/boards/BoardTaskPageCoordinator.ts';
import type { BoardColumnPage } from '../../../src/features/boards/useBoardTaskPages';
import { SelectedTagColors } from '../../../src/features/tags/SelectedTagColors.ts';
import type { TagDisplayDto } from '../../../src/models/tagDisplay';
import { hydrateTagDisplay } from '../../../src/models/tagDisplay.ts';
import { TagDisplaySnapshots } from '../../../src/models/TagDisplaySnapshots.ts';
import { apiDouble } from '../../support/transport';
import { column, task, taskSummary } from '../../support/models';

type Row = {
  id?: number;
  workspaceId?: number;
  category?: string;
  tags: string;
  tagDisplay?: TagDisplayDto[];
};

function hydrate(value: { items: Row[]; tagDisplay?: TagDisplayDto[] }) {
  return hydrateTagDisplay(value);
}

const known = { workspaceId: 7, rawName: 'Exact', tagId: 3, name: 'EXACT', colorHex: '#123456' };

const unknown = {
  workspaceId: 7,
  rawName: 'unknown',
  tagId: null,
  name: 'unknown',
  colorHex: null,
};

test('retired snapshot ownership survives card remounts without retiring fresh pages or other owners', () => {
  const snapshots = new TagDisplaySnapshots();

  const reader = new SelectedTagColors(
    async () => {
      throw new Error('No lookup expected');
    },
    () => {},
    snapshots,
  );

  const otherReader = new SelectedTagColors(
    async () => {
      throw new Error('No lookup expected');
    },
    () => {},
  );

  const snapshot = [known];

  try {
    snapshots.remember({ items: [{ tagDisplay: snapshot }] }, snapshots.capture());
    reader.retireAuthority(7);

    assert.equal(reader.hasRetiredDisplaySnapshot(7, snapshot), true);
    assert.equal(reader.hasRetiredDisplaySnapshot(8, snapshot), false);

    const fresh = [...snapshot];

    snapshots.remember({ tagDisplay: fresh }, snapshots.capture());

    assert.equal(reader.hasRetiredDisplaySnapshot(7, fresh), false);
    assert.equal(otherReader.hasRetiredDisplaySnapshot(7, snapshot), false);

    const heldSequence = snapshots.capture();

    reader.retireAuthority(7);
    snapshots.remember({ tagDisplay: fresh }, heldSequence);

    assert.equal(
      reader.hasRetiredDisplaySnapshot(7, fresh),
      true,
      'A late response admitted before retirement cannot become fresh metadata',
    );
  } finally {
    reader.dispose();
    otherReader.dispose();
  }
});

test('hydrates names and persisted colors with the rows before publication', () => {
  const page = hydrate({
    items: [{ id: 1, tags: 'Exact,unknown,Exact' }],
    tagDisplay: [known, unknown],
  });

  assert.deepEqual(page.items[0].tagDisplay, [known, unknown]);
  assert.equal(page.items[0].tags, 'Exact,unknown,Exact');
});

test('missing metadata retains older backend behavior; an empty sidecar is authoritative', () => {
  const oldPage = { items: [{ tags: 'Exact' }] };

  assert.equal(hydrate(oldPage), oldPage);

  const page = hydrate({ items: [{ tags: '' }], tagDisplay: [] });

  assert.deepEqual(page.items[0].tagDisplay, []);
});

test('same-name entries remain workspace scoped on mixed agenda pages', () => {
  const other = { ...known, workspaceId: 8, tagId: 4, colorHex: '#abcdef' };

  const page = hydrate({
    items: [
      { workspaceId: 7, tags: 'Exact' },
      { workspaceId: 8, tags: 'Exact' },
    ],
    tagDisplay: [known, other],
  });

  assert.deepEqual(page.items[0].tagDisplay, [known]);
  assert.deepEqual(page.items[1].tagDisplay, [other]);
});

test('malformed, incomplete, duplicate and cross-workspace resolutions fail publication', () => {
  for (const tagDisplay of [[], [unknown], [known, known], [{ ...known, workspaceId: -1 }]]) {
    assert.throws(() => hydrate({ items: [{ tags: 'Exact' }], tagDisplay }));
  }

  assert.throws(() => hydrate({ items: [{ workspaceId: 8, tags: 'Exact' }], tagDisplay: [known] }));
});

test('row copies and optimistic placement changes retain their resolution', () => {
  const page = hydrate({
    items: [{ id: 1, tags: 'Exact', category: 'Open' }],
    tagDisplay: [known],
  });

  const moved = { ...page.items[0], category: 'Closed' };

  assert.deepEqual(moved.tagDisplay, [known]);
  assert.equal(moved.category, 'Closed');
});

test('actual coordinator reconciles move tag snapshots and preserves only compatible legacy metadata', async () => {
  const original = {
    id: 1,
    boardId: 22,
    tags: 'Exact',
    category: 'Open',
    positionKey: 1,
    tagDisplay: [known],
  };

  let state: Record<string, BoardColumnPage> = {};

  const coordinator = new BoardTaskPageCoordinator(
    apiDouble({
      getBoardTaskPage: async (_workspace: number, _board: number, column: number) => ({
        items: column === 1 ? [taskSummary(original)] : [],
        nextCursor: null,
        collectionVersion: 'v1',
        totalCount: column === 1 ? 1 : 0,
      }),
    }),
    { workspaceId: 7, boardId: 22, query: '', archive: 'active', sort: 'manual' },
    'owner',
    () => null,
    (value) => {
      state = value;
    },
  );

  coordinator.configure([
    column({ id: 1, boardId: 22, columnName: 'Open' }),
    column({ id: 2, boardId: 22, columnName: 'Closed' }),
  ]);
  coordinator.start();
  await coordinator.refresh([]);

  const acknowledge = (category: string, tagSnapshot: object) => {
    assert.equal(
      coordinator.acknowledgeMove(
        1,
        { category, effectiveColumnId: category === 'Open' ? 1 : 2 },
        {
          task: task({ id: 1, boardId: 22, category, positionKey: 1, ...tagSnapshot }),
          affectedTasks: [],
        },
      ),
      true,
    );

    return state[category].items[0];
  };

  try {
    const updated = [{ ...known, colorHex: '#abcdef' }];

    assert.deepEqual(
      acknowledge('Closed', { tags: 'Exact', tagDisplay: updated }).tagDisplay,
      updated,
    );

    assert.deepEqual(acknowledge('Open', {}).tagDisplay, updated);
    assert.deepEqual(acknowledge('Closed', { tags: 'Exact' }).tagDisplay, updated);
    assert.equal(acknowledge('Open', { tags: 'Changed' }).tagDisplay, undefined);

    const cleared = acknowledge('Closed', { tags: null, tagDisplay: [] });

    assert.equal(cleared.tags, '');
    assert.deepEqual(cleared.tagDisplay, []);
  } finally {
    coordinator.dispose();
  }
});
