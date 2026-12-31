import { CssBaseline, ThemeProvider } from '@mui/material';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import type { TaskDto, TaskStepDto } from '../../src/models/kanban';
import { saveTaskChecklist } from '../../src/services/saveTaskChecklist';
import '../../src/styles.css';
import { apiDouble, deferred } from '../support/transport';
import { column as columnFixture, task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';

const callbacks = taskDrawerCallbacks();
const options = new URLSearchParams(location.search);
const loseCompletion = options.has('lost-completion');
const changeWorkspace = options.has('change-workspace');
const acknowledged = deferred<void>();
const earlyPage = options.has('early-page');
const stalePage: TaskStepDto[] | undefined = options.has('stale-page') ? [] : undefined;
const pageRead = deferred<TaskStepDto[]>();
const pageRendered = deferred<void>();

const fixture: Window['checklistSave'] = (window.checklistSave = {
  failSecond: true,
  unknown: false,
  tasks: [],
  appends: [],
  updates: [],
  saved: [],
  failures: 0,
  completionReads: [],
  retryMutations: [],
});

const api = apiDouble({
  saveTask: async (draft) => {
    fixture.tasks.push(draft.id);

    return { ...draft, id: 7 };
  },
  getStepPage: async () => {
    // Wait for React to commit the new task ID before completing the append.
    if (loseCompletion) await acknowledged.promise;
    return {
      items: fixture.saved,
      totalCount: fixture.saved.length,
      collectionVersion: 'v1',
      nextCursor: null,
    };
  },
  getOwnedStep: async (taskId, workspaceId, stepId) => {
    fixture.completionReads.push([taskId, workspaceId, stepId]);
    if (options.has('throttled') && fixture.completionReads.length === 1)
      throw Object.assign(new Error('Read throttled'), { status: 429 });
    const step = fixture.saved.find(item => item.id === stepId && item.taskId === taskId);
    if (!step) throw new Error('Owned step not found');
    return step;
  },
  getBoardMetadata: async () => ({ id: 22, workspaceId: 3, name: 'Board', notes: '' }),
  getConfiguredColumnSelection: async () => ({ collectionVersion: '1', selected: null }),
  appendStep: async (taskId, _workspaceId, title: string) => {
    fixture.appends.push(title);

    if (fixture.unknown) throw new Error('Lost append response');

    if (title === 'Second pending' && fixture.failSecond) throw { status: 409 };

    const step = {
      id: fixture.saved.length + 10,
      taskId,
      title,
      position: fixture.saved.length + 200,
      isComplete: false,
    };

    fixture.saved.push(step);
    if (earlyPage) {
      pageRead.resolve([...fixture.saved]);
      await pageRendered.promise;
    }

    return { step, collectionVersion: 'v2' };
  },
  setStepCompletion: async (taskId, stepId, isComplete) => {
    const current = fixture.saved.find(item => item.id === stepId && item.taskId === taskId);
    if (!current) throw new Error('Owned step not found');
    if (stalePage) {
      // The initial page was read before the append, but arrives during completion.
      if (options.has('partial')) stalePage.push(...fixture.saved.slice(0, 1));
      pageRead.resolve(stalePage);
      await pageRendered.promise;
    }
    const step = { ...current, isComplete };
    fixture.updates.push(step);
    if (!options.has('uncommitted'))
      fixture.saved = fixture.saved.map((item) => (item.id === step.id ? step : item));

    if (loseCompletion) throw new Error('Lost completion response');
    return step;
  },
});

function Harness() {
  const [task, setTask] = useState<TaskDto>(
    taskFixture({ id: 0, boardId: 22, title: 'Checkpoint task', description: '', tags: '' }),
  );
  const [steps, setSteps] = useState<TaskStepDto[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (task.id === 7) acknowledged.resolve();
  }, [task.id]);

  useEffect(() => {
    if (earlyPage || stalePage) void pageRead.promise.then(setSteps);
  }, []);

  useEffect(() => {
    if (steps.length || steps === stalePage) pageRendered.resolve();
  }, [steps]);

  return (
    <TaskDrawer
      {...callbacks}
      open
      api={loseCompletion ? api : undefined}
      workspaceId={changeWorkspace && task.id === 7 ? 4 : 3}
      onSaveStep={async (step, _anchor, mutation) => {
        fixture.retryMutations.push(mutation.kind);
        return step;
      }}
      task={task}
      steps={steps}
      stepTotalCount={stalePage ? steps.length : undefined}
      stepCompletedCount={stalePage ? steps.filter(step => step.isComplete).length : undefined}
      isBusy={busy}
      boards={[{ id: 22, name: 'Board' }]}
      columnsByBoard={new Map([[22, [columnFixture({ id: 1, boardId: 22 })]]])}
      attachments={[]}
      attachmentUploadItems={[]}
      activityEntries={[]}
      tagCatalog={[]}
      taskLists={[]}
      onSave={async (draft, pending, progress) => {
        setBusy(true);

        try {
          await saveTaskChecklist(
            api,
            draft,
            3,
            pending,
            {
              ...progress!,
              taskSaved: (saved) => {
                progress!.taskSaved(saved);
                setTask(saved);
              },
            },
            () => {},
          );
        } catch {
          fixture.failures++;
        } finally {
          // A failed refresh leaves the drawer with the page read before the receipt.
          if (!changeWorkspace && !earlyPage && (!stalePage || fixture.tasks.length > 1))
            setSteps([...fixture.saved]);
          setBusy(false);
        }
      }}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider theme={createAppTheme('dark')}>
    <CssBaseline />
    <Harness />
  </ThemeProvider>,
);
