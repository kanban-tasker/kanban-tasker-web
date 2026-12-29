import { DragDropProvider } from '@dnd-kit/react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { BoardPage } from '../../src/features/boards/BoardPage';
import { KanbanCard } from '../../src/features/boards/components/KanbanCard';
import { taskSummaryCard } from '../../src/models/collectionSummaries';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { failure } from '../support/transport';
import { column as columnFixture, taskSummary as summaryFixture } from '../support/models';

const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = mode;

const fixtureQuery = new URLSearchParams(location.search);

const columnNames = fixtureQuery.has('queued-reorder')
  ? ['Queue1', 'Queue2', 'Queue3', 'Queue4', 'Open']
  : fixtureQuery.has('five-columns')
    ? ['Open', 'Done', 'Review', 'Closed', 'Backlog']
    : fixtureQuery.has('three-columns')
      ? ['Open', 'Done', 'Review']
      : ['Open', 'Done'];

const columns = fixtureQuery.has('empty-columns')
  ? []
  : columnNames.map((columnName, index) =>
      columnFixture({ id: index + 1, boardId: 22, columnName, position: index }),
    );

function Fixture() {
  const [revision, setRevision] = useState(0);
  const [apiEpoch, setApiEpoch] = useState(0);
  const [moveError, setMoveError] = useState('');

  const api = useMemo(() => {
    const client = new KanbanApi(
      new LocalDevKanbanApiAuthProvider(),
      `board-paging-fixture-${apiEpoch}`,
    );

    client.setWorkspaceId(6);
    window.apiFixture = client;

    return client;
  }, [apiEpoch]);

  window.replaceBoardApi = () => setApiEpoch((value) => value + 1);
  window.trySaveSummary = () =>
    api.saveTask(
      taskSummaryCard(
        summaryFixture({ id: 1, boardId: 22, title: 'Do not save me', stepPreview: [] }),
      ),
    );

  return (
    <ThemeProvider theme={createAppTheme(mode)}>
      <CssBaseline />
      <BoardPage
        api={api}
        workspaceId={6}
        dataRevision={revision}
        boards={[{ id: 22, name: 'Paged board' }]}
        columns={columns}
        selectedBoardId={22}
        tasks={[]}
        tagCatalog={[]}
        hasLoadedWorkspace
        isBusy={false}
        error={moveError}
        onBoardDelete={() => {}}
        onBoardSave={async () => true}
        onOpenTask={(task) => {
          window.lastOpenedTask = task.id;
          window.openedTaskCount = (window.openedTaskCount ?? 0) + 1;
        }}
        onMoveTask={async (task, request) => {
          try {
            const result = await api.moveTask(task.id, request);

            window.acceptedMoveCount = (window.acceptedMoveCount ?? 0) + 1;

            return fixtureQuery.has('void-receipt') ? undefined : result;
          } catch (error) {
            if (!fixtureQuery.has('local-move-errors'))
              setMoveError(failure(error).message ?? String(error));

            throw error;
          }
        }}
        onRefresh={async () => {
          if (window.holdExplicitRefresh)
            await new Promise<void>((resolve) => {
              window.releaseExplicitRefresh = resolve;
            });

          if (window.failExplicitRefresh) return false;

          setMoveError('');
          setRevision((value) => value + 1);

          return true;
        }}
        onSelectBoard={() => {}}
        onStartTask={(task) => {
          window.lastStartedTask = task;
        }}
        onStepToggle={(_task, step, isComplete) => api.setStepCompletion(step.taskId, step.id, isComplete, 6)}
      />
    </ThemeProvider>
  );
}

function CardFocusFixture() {
  const [disabled, setDisabled] = useState(false);

  const task = taskSummaryCard(
    summaryFixture({
      id: 1,
      boardId: 22,
      title: 'Owned focus card',
      positionKey: 1,
      stepCount: 1,
      stepPreview: [{ id: 71, title: 'Keyboard child step', position: 0, isComplete: false }],
    }),
  );

  React.useLayoutEffect(() => {
    window.setCardFocusDisabled = setDisabled;
    window.cardFocusCommits = (window.cardFocusCommits ?? 0) + 1;
  }, [disabled]);

  return (
    <ThemeProvider theme={createAppTheme(mode)}>
      <CssBaseline />
      <DragDropProvider
        onDragStart={() => {
          window.cardFocusDragStarts = (window.cardFocusDragStarts ?? 0) + 1;
        }}
      >
        <div style={{ width: 320, padding: 24 }}>
          <KanbanCard
            task={task}
            columnName="Open"
            disabled={disabled}
            active={false}
            areStepsExpanded={false}
            tagCatalog={[]}
            onCardPointerMove={() => {}}
            onOpenTask={() => {
              window.cardFocusOpens = (window.cardFocusOpens ?? 0) + 1;
            }}
            onStepExpansionToggle={() => {}}
            onStepToggle={() => {
              window.cardFocusStepToggles = (window.cardFocusStepToggles ?? 0) + 1;
            }}
          />
        </div>
      </DragDropProvider>
    </ThemeProvider>
  );
}

if (fixtureQuery.has('card-focus')) {
  createRoot(document.getElementById('root')!).render(<CardFocusFixture />);
} else {
  createRoot(document.getElementById('root')!).render(
    fixtureQuery.has('strict') ? (
      <React.StrictMode>
        <Fixture />
      </React.StrictMode>
    ) : (
      <Fixture />
    ),
  );
}

declare global {
  interface Window {
    apiFixture: KanbanApi;
    replaceBoardApi: () => void;
    trySaveSummary: () => Promise<import('../../src/models/kanban').TaskDto>;
    lastOpenedTask: number;
    lastStartedTask: import('../../src/models/kanban').TaskDto;
    setCardFocusDisabled: React.Dispatch<React.SetStateAction<boolean>>;
  }
}
