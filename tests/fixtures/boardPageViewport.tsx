import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { BoardPage } from '../../src/features/boards/BoardPage';
import { optimisticBoardMove } from '../../src/features/boards/optimisticBoardMove';
import type { ColumnDto, TaskDto } from '../../src/models/kanban';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { column as columnFixture, task as taskFixture } from '../support/models';

const query = new URLSearchParams(location.search);
const theme = query.get('theme') === 'light' ? 'light' : 'dark';

document.documentElement.dataset.theme = theme;

const columns: ColumnDto[] = ['Backlog', 'Open', 'In Progress', 'Review', 'Closed', 'Later'].map(
  (columnName, index) =>
    columnFixture({
      id: index + 1,
      boardId: 22,
      columnName,
      position: index,
    }),
);

const initialTasks: TaskDto[] = Array.from({ length: 360 }, (_, index) =>
  taskFixture({
    id: index + 1,
    boardId: 22,
    title: `Viewport task ${String(index + 1).padStart(3, '0')}`,
    category: 'Backlog',
    positionKey: index + 1,
    priority: 'None',
    colorKey: 'None',
    description: 'Retain independent column scrolling and virtualized rows.',
    tags: '',
    ...(query.has('contrast') && index === 0
      ? {
          priority: 'High',
          colorKey: 'High',
          dueAt: '2020-01-01T12:00:00Z',
          tags: 'Yellow,Blue,Pink',
          tagDisplay: [
            { workspaceId: 6, rawName: 'Yellow', tagId: 1, name: 'Yellow', colorHex: '#F8D649' },
            { workspaceId: 6, rawName: 'Blue', tagId: 2, name: 'Blue', colorHex: '#0C66E4' },
            { workspaceId: 6, rawName: 'Pink', tagId: 3, name: 'Pink', colorHex: '#E774BB' },
          ],
        }
      : {}),
  }),
);

function Fixture() {
  const [tasks, setTasks] = useState(() =>
    query.has('drag-only')
      ? initialTasks.slice(0, 1)
      : query.has('drag-tail')
        ? initialTasks.slice(0, 3)
        : query.has('drag-preview')
          ? initialTasks
              .slice(0, 18)
              .map((task, index) => ({ ...task, category: index < 9 ? 'Backlog' : 'Open' }))
          : initialTasks,
  );

  const [moves, setMoves] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [revision, setRevision] = useState(0);

  const api = useMemo(
    () =>
      query.has('paged')
        ? new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'board-loading-fixture')
        : undefined,
    [],
  );

  return (
    <ThemeProvider theme={createAppTheme(theme)}>
      <CssBaseline />
      <div className="shell">
        <aside className="rail" aria-label="Fixture navigation" />
        <main className="workspace">
          <BoardPage
            api={api}
            workspaceId={6}
            dataRevision={revision}
            boards={[
              {
                id: 22,
                name: 'Full-page board',
                notes: 'A fixed toolbar above the board viewport.',
              },
            ]}
            columns={query.has('empty') ? [] : query.has('single') ? columns.slice(0, 1) : columns}
            tasks={tasks}
            tagCatalog={[]}
            selectedBoardId={22}
            error=""
            hasLoadedWorkspace={!query.has('loading')}
            isBusy={false}
            onBoardDelete={() => {}}
            onBoardSave={async () => true}
            onOpenTask={() => {}}
            onRefresh={async () => {
              setRevision((current) => current + 1);
              return true;
            }}
            onSelectBoard={() => {}}
            onStartTask={() => {}}
            onMoveTask={async (task, request) => {
              setAttempts((current) => current + 1);

              if (query.has('reject-move'))
                throw Object.assign(new Error('Move rejected for acceptance testing.'), {
                  status: 409,
                });

              setTasks((current) =>
                optimisticBoardMove(current, task, request).map((row, index) => ({
                  ...row,
                  positionKey: index + 1,
                })),
              );
              setMoves((current) => current + 1);
            }}
          />
        </main>
      </div>
      <output
        aria-label="Completed moves"
        style={{ position: 'fixed', bottom: 24, right: 24, pointerEvents: 'none' }}
      >
        {moves}
      </output>
      <output aria-label="Attempted moves" hidden>
        {attempts}
      </output>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
