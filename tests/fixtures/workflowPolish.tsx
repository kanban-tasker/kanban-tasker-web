import type { AttachmentUploadItem } from '../../src/hooks/useTaskAttachments';
import type { ColumnDto } from '../../src/models/kanban';
import { apiDouble } from '../support/transport';
import type { DrawerOverrides } from '../support/browserState';
import { column as columnFixture, task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';
// Shared production-component fixture for isolated editor and board workflows.
import { Button, CssBaseline, Snackbar, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { BoardPage } from '../../src/features/boards/BoardPage';
import { SchedulerPage } from '../../src/features/scheduler/SchedulerPage';
import { TagColorsProvider, useTagColors } from '../../src/features/tags/TagColors';
import { TagDisplaySnapshots } from '../../src/models/TagDisplaySnapshots';
import '../../src/styles.css';

const params = new URLSearchParams(location.search);
const mode = params.get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = mode;

const task = taskFixture({
  id: 61,
  boardId: 22,
  title: 'Workflow fixture task',
  positionKey: 1,
  priority: 'High',
  tags: 'Release',
  description: 'Retained description',
  dueAt: '2026-09-15T17:00:00Z',
  startAt: '2026-09-15T16:00:00Z',
  endAt: '2026-09-15T18:00:00Z',
  reminderOffsetMinutes: 60,
  recurrenceKind: 'Weekly',
  recurrenceInterval: 2,
});

const boards = [{ id: 22, name: 'Fixture board', workspaceId: 6 }];

const columns = [
  columnFixture({ id: 1, boardId: 22, maxTaskLimit: 10 }),
  columnFixture({
    id: 2,
    boardId: 22,
    columnName: 'Done',
    position: 1,
    maxTaskLimit: 10,
    isCompleted: true,
  }),
];

const columnsByBoard = new Map([[22, columns]]);
const steps = [{ id: 41, taskId: 61, title: 'Retain checklist', position: 0, isComplete: false }];

const attachments = [
  {
    id: 31,
    taskId: 61,
    workspaceId: 6,
    sha256: '',
    storageProvider: 'fixture',
    uploadStatus: 'active',
    createdAt: '2026-09-14T12:00:00Z',
    fileName: 'fixture.txt',
    originalFileName: 'fixture.txt',
    sizeBytes: 42,
    contentType: 'text/plain',
  },
];

const activityEntries = [
  {
    id: 51,
    taskId: 61,
    body: 'Retained activity',
    authorDisplayName: 'Fixture user',
    createdAt: '2026-09-14T12:00:00Z',
  },
];

const attachmentUploadItems: AttachmentUploadItem[] = (
  ['queued', 'uploading', 'verifying', 'failed', 'canceled', 'complete'] as const
).map((status, i) => ({
  id: `upload-${i}`,
  clientUploadId: `intent-${i}`,
  file: new File(['synthetic'], `${status}.txt`),
  fileName: `${status}.txt`,
  sizeBytes: 128,
  progressPercent: 30,
  status,
  taskId: 61,
}));

window.workflowFixture = { calls: [], reads: [], task } as unknown as Window['workflowFixture'];

const record =
  (name: string) =>
  async (...args: unknown[]) => {
    window.workflowFixture.calls.push({ name, args });
  };

const schedulerApi = apiDouble({
  getSchedulePage: async (query) => {
    window.workflowFixture.reads.push(query);

    return { kind: 'page', page: { items: [], nextCursor: null, collectionVersion: 'fixture' } };
  },
  getBoardsPage: async () => ({
    items: boards,
    nextCursor: null,
    totalCount: boards.length,
    collectionVersion: 'fixture',
  }),
  getBoardMetadata: async () => boards[0],
  getConfiguredColumnsPage: async () => ({
    items: columns.map((column) => ({
      id: column.id,
      boardId: column.boardId,
      name: column.columnName,
      position: column.position,
    })),
    nextCursor: null,
    totalCount: columns.length,
    collectionVersion: 'fixture',
  }),
  getConfiguredColumnSelection: async (_workspaceId, boardId, name) => ({
    selected: {
      id: columns.find((column) => column.columnName === name)!.id,
      boardId,
      name,
      position: 0,
    },
    collectionVersion: 'fixture',
  }),
});

const callbacks = taskDrawerCallbacks((name, args) => {
  window.workflowFixture.calls.push({ name, args });
});

// Presentation fixture only: guarded column writes use the same owned revision and
// bounded intent shape as the real transport. No HTTP, session or legacy writes.
function makeBoardApi(initialColumns: ColumnDto[]) {
  let rows = initialColumns.map((column) => ({ ...column }));
  let revision = 1;
  const version = () => `fixture-${revision}`;
  const assertVersion = (original: string) => {
    if (original !== version()) throw new Error('Stale fixture draft');
  };

  const page = () => ({
    items: rows.map((column) => ({ ...column })),
    nextCursor: null,
    totalCount: rows.length,
    collectionVersion: version(),
  });

  return apiDouble({
    supportsTaskPaging: async () => false,
    supportsRenderedColumnPaging: async () => false,
    supportsColumnManagement: async () => true,
    getBoardsPage: async () => ({
      items: boards,
      nextCursor: null,
      totalCount: boards.length,
      collectionVersion: version(),
    }),
    getEditableColumnsPage: async () => page(),
    getColumnForEdit: async (_workspace, _board, id) => ({
      column: rows.find((column) => column.id === id),
      collectionVersion: version(),
    }),
    writeColumn: async (_workspace, column, original) => {
      assertVersion(original);

      const saved = {
        ...column,
        id: column.id || 99,
        position: column.id ? column.position : rows.length,
      };

      await record('columnSave')(saved, original);
      rows = column.id ? rows.map((row) => (row.id === saved.id ? saved : row)) : [...rows, saved];
      revision++;

      return { column: saved, collectionVersion: version() };
    },
    saveColumnOrder: async (_workspace, boardId, original, moves) => {
      assertVersion(original);
      await record('columnsReorder')(boardId, original, moves);

      for (const move of moves) {
        const from = rows.findIndex((row: { id: number }) => row.id === move.columnId);
        const to = from + move.direction;

        if (from < 0 || to < 0 || to >= rows.length) throw new Error('Invalid fixture neighbor');

        const [row] = rows.splice(from, 1);

        rows.splice(to, 0, row);
      }

      rows = rows.map((row, position) => ({ ...row, position }));
      revision++;

      return { column: null, collectionVersion: version() };
    },
  });
}

const failedTagApi = apiDouble({
  tagDisplaySnapshots: new TagDisplaySnapshots(),
  getTagSelection: async () => { throw new Error('Tag colors unavailable'); },
});

function TagColorRead() {
  useTagColors(['Release'], [], 6);
  return null;
}

function Harness() {
  const [overrides, setOverrides] = useState<DrawerOverrides>({});
  const boardApi = useMemo(() => makeBoardApi(overrides.columns ?? columns), [overrides.columns]);

  window.workflowFixture.set = setOverrides;

  const view = params.get('view') || 'editor';

  if (view === 'feedback') {
    const horizontal = params.get('anchor') === 'right' ? 'right' : params.get('anchor') === 'left' ? 'left' : 'center';
    return <>
      <Snackbar open anchorOrigin={{ vertical: 'top', horizontal }} message="Workspace announcement" />
      <Snackbar open anchorOrigin={{ vertical: 'bottom', horizontal }} message="Task archived"
        action={<Button>Undo</Button>} />
    </>;
  }

  if (view === 'tag-error') return <TagColorsProvider api={failedTagApi} workspaceId={6}>
    <TagColorRead />
  </TagColorsProvider>;

  if (view === 'board')
    return (
      <BoardPage
        api={boardApi}
        workspaceId={6}
        boards={boards}
        columns={overrides.columns ?? columns}
        selectedBoardId={22}
        tasks={[task]}
        tagCatalog={[]}
        hasLoadedWorkspace
        isBusy={false}
        error=""
        onSelectBoard={record('selectBoard')}
        onStartTask={record('startTask')}
        onOpenTask={record('openTask')}
        onRefresh={async () => {
          await record('refresh')();

          return true;
        }}
        onBoardSave={async () => {
          await record('boardSave')();

          return true;
        }}
        onBoardDelete={record('boardDelete')}
        onMoveTask={record('moveTask')}
        onStepToggle={record('stepToggle')}
      />
    );

  if (view === 'scheduler')
    return (
      <SchedulerPage
        boards={boards}
        columnsByBoard={columnsByBoard}
        tasks={[task]}
        tagCatalog={[]}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={6}
        api={schedulerApi}
        onOpenTask={record('openTask')}
        onStartTask={record('startTask')}
      />
    );

  return (
    <TaskDrawer
      {...callbacks}
      open
      boards={boards}
      columnsByBoard={columnsByBoard}
      task={task}
      steps={steps}
      isBusy={false}
      onSaveStep={async (...args) => {
        window.workflowFixture.calls.push({ name: 'onSaveStep', args });

        return args[0];
      }}
      attachments={attachments}
      attachmentUploadItems={attachmentUploadItems}
      activityEntries={activityEntries}
      tagCatalog={[{ id: 11, name: 'Release', colorHex: '#245dcc' }]}
      taskLists={[{ id: 71, name: 'Fixture list', colorHex: '', iconKey: '', sortOrder: 0 }]}
      workspaceName="Fixture workspace"
      boardName="Fixture board"
      onSave={async (draft, pendingSteps) => {
        window.workflowFixture.calls.push({ name: 'onSave', args: [draft, pendingSteps] });

        return { ...draft, id: draft.id || 62 };
      }}
      {...overrides}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider theme={createAppTheme(mode)}>
    <CssBaseline />
    <Harness />
  </ThemeProvider>,
);
