import { CssBaseline, ThemeProvider } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskCardContent } from '../../src/components/TaskCardContent';
import { TaskList } from '../../src/components/TaskList';
import { TagColorsProvider, useTagAuthorityRetirement } from '../../src/features/tags/TagColors';
import type { TaskCardRead } from '../../src/models/collectionSummaries';
import { taskSummaryCard } from '../../src/models/collectionSummaries';
import { KanbanApi } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { task as taskFixture } from '../support/models';

function RetireAuthority({ workspace }: { workspace: number }) {
  const retire = useTagAuthorityRetirement();

  return <button onClick={() => retire(workspace)}>Retire authority</button>;
}

function Fixture() {
  const api = useMemo(
    () => new KanbanApi({ getHeaders: async () => ({}) }, 'tag-display-test'),
    [],
  );

  const [workspace, setWorkspace] = useState(1);
  const [task, setTask] = useState<TaskCardRead | null>(null);
  const [loadedWorkspace, setLoadedWorkspace] = useState(0);
  const [error, setError] = useState('');
  const [loads, setLoads] = useState(0);
  const [moves, setMoves] = useState(0);
  const [mount, setMount] = useState(0);
  const [overlay, setOverlay] = useState(false);
  const [retainedTask, setRetainedTask] = useState<TaskCardRead | null>(null);
  const [showRetained, setShowRetained] = useState(false);

  async function load() {
    const page = await api.getBoardTaskPage(
      workspace,
      22,
      31,
      { query: '', archive: 'active', sort: 'manual', timeZoneId: 'UTC' },
      null,
      new AbortController().signal,
    );

    setTask(taskSummaryCard(page.items[0]));
    setRetainedTask(page.items[1] ? taskSummaryCard(page.items[1]) : null);
    setLoadedWorkspace(workspace);
    setLoads((value) => value + 1);
  }

  useEffect(() => {
    setTask(null);
    void load().catch((error) => setError(error.message));
  }, [workspace]);

  async function move() {
    const receipt = await api.moveTask(task!.id, { category: 'Closed' }, workspace);

    setTask(receipt.task);
    setMoves((value) => value + 1);
  }

  async function create() {
    const saved = await api.saveTask(
      taskFixture({ id: 0, boardId: 22, title: 'Created tag task', tags: 'New' }),
      workspace,
    );

    setTask(saved);
  }

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <TagColorsProvider api={api} workspaceId={workspace}>
        <output aria-label="Completed loads">{loads}</output>
        <output aria-label="Completed moves">{moves}</output>
        <button onClick={() => void move().catch((error) => setError(error.message))}>Move</button>
        <button onClick={() => void create().catch((error) => setError(error.message))}>
          Create
        </button>
        <button onClick={() => void load().catch((error) => setError(error.message))}>
          Refresh
        </button>
        <button onClick={() => setWorkspace((value) => (value === 1 ? 2 : 1))}>Workspace</button>
        <button onClick={() => setMount((value) => value + 1)}>Remount card</button>
        <output aria-label="Card mount">{mount}</output>
        <button onClick={() => setOverlay((value) => !value)}>Toggle overlay</button>
        <button onClick={() => setShowRetained((value) => !value)}>Toggle retained card</button>
        <RetireAuthority workspace={workspace} />
        {error && <p role="alert">{error}</p>}
        {task && loadedWorkspace === workspace && (
          <div key={mount} className="tag-display-card">
            <TaskCardContent task={task} />
          </div>
        )}
        {task && loadedWorkspace === workspace && (
          <div className="tag-display-list">
            <TaskList
              tasks={[task]}
              boards={[]}
              columnsByBoard={new Map()}
              currentWorkspaceId={workspace}
              emptyText="No tasks"
              onOpenTask={() => {}}
            />
          </div>
        )}
        <output aria-label="Raw task tags">{task?.tags}</output>
        {overlay && task && loadedWorkspace === workspace && (
          <div className="tag-display-overlay">
            <TaskCardContent task={task} />
          </div>
        )}
        {showRetained && retainedTask && loadedWorkspace === workspace && (
          <div className="tag-display-retained">
            <TaskCardContent task={retainedTask} />
          </div>
        )}
      </TagColorsProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
