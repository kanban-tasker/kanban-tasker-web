import { CssBaseline, ThemeProvider } from '@mui/material';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import type { TaskDto, TaskStepDto } from '../../src/models/kanban';
import { saveTaskChecklist } from '../../src/services/saveTaskChecklist';
import '../../src/styles.css';
import { apiDouble } from '../support/transport';
import { column as columnFixture, task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';

const callbacks = taskDrawerCallbacks();

const fixture: Window['checklistSave'] = (window.checklistSave = {
  failSecond: true,
  unknown: false,
  tasks: [],
  appends: [],
  updates: [],
  saved: [],
  failures: 0,
});

function Harness() {
  const [task, setTask] = useState<TaskDto>(
    taskFixture({ id: 0, boardId: 22, title: 'Checkpoint task', description: '', tags: '' }),
  );
  const [steps, setSteps] = useState<TaskStepDto[]>([]);
  const [busy, setBusy] = useState(false);

  const api = apiDouble({
    saveTask: async (draft) => {
      fixture.tasks.push(draft.id);

      return { ...draft, id: 7 };
    },
    getStepPage: async () => ({
      items: fixture.saved,
      totalCount: fixture.saved.length,
      collectionVersion: 'v1',
      nextCursor: null,
    }),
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

      return { step, collectionVersion: 'v2' };
    },
    setStepCompletion: async (taskId, stepId, isComplete) => {
      const current = fixture.saved.find(item => item.id === stepId && item.taskId === taskId);
      if (!current) throw new Error('Owned step not found');
      const step = { ...current, isComplete };
      fixture.updates.push(step);
      fixture.saved = fixture.saved.map((item) => (item.id === step.id ? step : item));

      return step;
    },
  });

  return (
    <TaskDrawer
      {...callbacks}
      open
      task={task}
      steps={steps}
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
