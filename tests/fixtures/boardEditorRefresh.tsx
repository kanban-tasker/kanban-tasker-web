import type { TaskDto } from '../../src/models/kanban';
import { taskDrawerCallbacks } from '../support/taskDrawer';
import { failure as describeFailure } from '../support/transport';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { BoardPage } from '../../src/features/boards/BoardPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import { saveTaskChecklist } from '../../src/services/saveTaskChecklist';
import '../../src/styles.css';

const noop = async () => {};
const callbacks = taskDrawerCallbacks();
const boards = [{ id: 22, name: 'Editor roundtrip board' }];
const steps = [{ id: 71, taskId: 1, title: 'Keep unchecked', position: 0, isComplete: false }];

const attachments = [
  {
    id: 81,
    taskId: 1,
    workspaceId: 6,
    fileName: 'Keep-183-bytes.txt',
    originalFileName: 'Keep-183-bytes.txt',
    sizeBytes: 183,
    contentType: 'text/plain',
    createdAt: '2026-10-05T08:00:00Z',
    uploadStatus: 'Completed',
    sha256: '',
    storageProvider: 'Fixture',
  },
];

function Fixture() {
  const api = useMemo(() => {
    const client = new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'editor-refresh-fixture');

    client.setWorkspaceId(6);

    return client;
  }, []);

  const [revision, setRevision] = useState(0);
  const [task, setTask] = useState<TaskDto | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <ThemeProvider theme={createAppTheme('light')}>
      <CssBaseline />
      <BoardPage
        api={api}
        workspaceId={6}
        dataRevision={revision}
        boards={boards}
        columns={[]}
        selectedBoardId={22}
        tasks={[]}
        tagCatalog={[]}
        hasLoadedWorkspace
        isBusy={busy}
        error={error}
        onBoardDelete={noop}
        onBoardSave={async () => true}
        onMoveTask={(value, request) => api.moveTask(value.id, request)}
        onOpenTask={async (value) => {
          setTask(await api.getTask(value.id, 6));
          setOpen(true);
        }}
        onRefresh={async () => {
          setRevision((value) => value + 1);

          return true;
        }}
        onSelectBoard={noop}
        onStartTask={noop}
      />
      <TaskDrawer
        {...callbacks}
        api={api}
        workspaceId={6}
        boardName={boards[0].name}
        boards={boards}
        columnsByBoard={new Map()}
        open={open}
        task={task}
        steps={steps}
        stepTotalCount={1}
        stepCompletedCount={0}
        attachments={attachments}
        attachmentsReady
        attachmentTotalCount={1}
        attachmentUploadItems={[]}
        activityEntries={[]}
        activityReady
        activityTotalCount={0}
        tagCatalog={[]}
        taskLists={[]}
        isBusy={busy}
        onClose={() => setOpen(false)}
        onSave={async (draft, pending, progress) => {
          setBusy(true);

          try {
            await saveTaskChecklist(
              api,
              draft,
              6,
              pending,
              {
                stepSaved: (...args) => progress?.stepSaved?.(...args),
                uncertain: (step) => progress?.uncertain?.(step),
                taskSaved: (saved) => {
                  progress?.taskSaved?.(saved);
                  setTask(saved);
                },
              },
              noop,
            );
            setRevision((value) => value + 1);
            setOpen(false);
          } catch (failure) {
            setError(describeFailure(failure).message ?? String(failure));
          } finally {
            setBusy(false);
          }
        }}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
