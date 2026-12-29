import { CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { useTaskSteps } from '../../src/hooks/useTaskSteps';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';

const callbacks = taskDrawerCallbacks();

function Harness() {
  const [workspace, setWorkspace] = useState(6);
  const [epoch, setEpoch] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `checklist-fixture-${epoch}`),
    [epoch],
  );

  const theme = useMemo(() => createAppTheme('light'), []);
  const [, setRows] = useState<import('../../src/models/kanban').TaskStepDto[]>([]);
  const taskSteps = useTaskSteps(api, 61, workspace, true, setRows);

  window.checklistWindow = {
    state: taskSteps.page,
    setWorkspace,
    replaceOwner: () => setEpoch((value) => value + 1),
    refresh: taskSteps.refresh,
    previous: taskSteps.previous,
    more: taskSteps.more,
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <TaskDrawer
        {...callbacks}
        open
        api={api}
        workspaceId={workspace}
        task={taskFixture({
          id: 61,
          boardId: 22,
          title: 'Bounded checklist',
          tags: '',
          description: '',
        })}
        steps={taskSteps.page?.items ?? []}
        stepTotalCount={taskSteps.page?.totalCount}
        stepCompletedCount={taskSteps.page?.stepCounts?.completedCount}
        stepsLoading={taskSteps.page?.loading}
        stepsError={taskSteps.page?.error ?? ''}
        stepsRefreshRequired={taskSteps.page?.refreshRequired}
        stepsAccessDenied={taskSteps.page?.accessDenied}
        stepsRetryAt={taskSteps.page?.retryAt}
        canLoadMoreSteps={taskSteps.page?.hasMore}
        canLoadPreviousSteps={taskSteps.page?.hasPrevious}
        stepRestoration={taskSteps.restoration}
        onStepViewportReader={taskSteps.bindViewport}
        onLoadMoreSteps={taskSteps.more}
        onLoadPreviousSteps={taskSteps.previous}
        boards={[{ id: 22, name: 'Board' }]}
        columnsByBoard={new Map()}
        isBusy={false}
        attachments={[]}
        attachmentUploadItems={[]}
        activityEntries={[]}
        tagCatalog={[]}
        taskLists={[]}
        onSaveStep={async (step, anchor, mutation) => {
          const owner = taskSteps.capture();
          const saved = mutation.kind === 'completion' ? await api.setStepCompletion(step.taskId, step.id, step.isComplete, workspace)
            : await api.renameStep(step.taskId, step.id, step.title, mutation.expectedTitle, workspace);

          if (taskSteps.capture() !== owner) return saved;

          taskSteps.acknowledge(saved, false, owner, anchor);
          await taskSteps.refresh(anchor, owner);

          return saved;
        }}
        onDeleteStep={async (step, anchor) => {
          const owner = taskSteps.capture();

          await api.deleteStep(step.taskId, step.id, workspace);

          if (taskSteps.capture() !== owner) return;

          taskSteps.acknowledge(step, true, owner, anchor);
          await taskSteps.refresh(anchor, owner);
        }}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);

declare global {
  interface Window {
    checklistWindow: {
      state:
        | import('../../src/features/shared/BoundedBoardWindow').BoardWindowState<
            import('../../src/models/kanban').TaskStepDto
          >
        | null;
      setWorkspace: React.Dispatch<React.SetStateAction<number>>;
      replaceOwner: () => void;
      refresh: (
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
        owner?:
          | import('../../src/features/shared/BoundedBoardWindow').BoundedBoardWindow<
              import('../../src/models/kanban').TaskStepDto
            >
          | null,
      ) => Promise<void>;
      previous: () => Promise<void>;
      more: (
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
    };
  }
}
