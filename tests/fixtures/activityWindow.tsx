import { CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { useTaskActivity } from '../../src/hooks/useTaskActivity';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';

const callbacks = taskDrawerCallbacks();

function Harness() {
  const [workspace, setWorkspace] = useState(6);
  const [taskId, setTaskId] = useState(61);
  const [epoch, setEpoch] = useState(0);
  const [open, setOpen] = useState(true);

  const api = useMemo(() => {
    const local = new LocalDevKanbanApiAuthProvider();

    return new KanbanApi(
      {
        getHeaders: async (method) => {
          if (window.holdActivityHeaders && method !== 'GET') {
            window.activityHeadersHeld = true;
            await new Promise<void>((resolve) => {
              window.releaseActivityHeaders = resolve;
            });
          }

          return local.getHeaders();
        },
      },
      `activity-fixture-${epoch}`,
    );
  }, [epoch]);

  const task = useMemo(
    () => taskFixture({ id: taskId, boardId: 22, title: 'Bounded activity', tags: '' }),
    [taskId],
  );

  const activity = useTaskActivity(api, taskId, workspace, open);
  const theme = useMemo(() => createAppTheme('light'), []);

  window.activityWindow = {
    ...activity,
    owner: { taskId, workspace, epoch },
    setWorkspace,
    setTaskId,
    setOpen,
    replaceOwner: () => setEpoch((value) => value + 1),
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <TaskDrawer
        {...callbacks}
        open={open}
        api={api}
        workspaceId={workspace}
        task={task}
        steps={[]}
        boards={[{ id: 22, name: 'Board' }]}
        columnsByBoard={new Map()}
        isBusy={false}
        attachments={[]}
        attachmentUploadItems={[]}
        tagCatalog={[]}
        taskLists={[]}
        onClose={() => setOpen(false)}
        activityEntries={activity.page?.items ?? []}
        activityReceipts={activity.receipts}
        activityTotalCount={activity.page?.totalCount}
        activityReady={Boolean(activity.page?.loaded)}
        activityError={activity.page?.error ?? ''}
        activityAccessDenied={activity.page?.accessDenied}
        activityRefreshRequired={activity.page?.refreshRequired}
        activityRetryAt={activity.page?.retryAt}
        isActivityLoading={activity.page?.loading ?? false}
        activityRestoration={activity.restoration}
        onActivityViewportReader={activity.bindViewport}
        canLoadMoreActivity={activity.page?.hasMore}
        canLoadPreviousActivity={activity.page?.hasPrevious}
        onLoadMoreActivity={activity.more}
        onLoadPreviousActivity={activity.previous}
        onSaveActivity={activity.save}
        onDeleteActivity={activity.remove}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);

declare global {
  interface Window {
    activityWindow: {
      owner: { taskId: number; workspace: number; epoch: number };
      setWorkspace: React.Dispatch<React.SetStateAction<number>>;
      setTaskId: React.Dispatch<React.SetStateAction<number>>;
      setOpen: React.Dispatch<React.SetStateAction<boolean>>;
      replaceOwner: () => void;
      page:
        | import('../../src/features/shared/BoundedBoardWindow').BoardWindowState<
            import('../../src/models/kanban').TaskActivityEntryDto
          >
        | null;
      receipts: import('../../src/models/kanban').TaskActivityEntryDto[];
      restoration: import('../../src/hooks/useTaskActivity').ActivityViewport | undefined;
      refresh: (
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
        owner?:
          | import('../../src/features/shared/BoundedBoardWindow').BoundedBoardWindow<
              import('../../src/models/kanban').TaskActivityEntryDto
            >
          | null,
      ) => Promise<void>;
      more: (
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
      previous: () => Promise<void>;
      bindViewport: (
        read:
          | ((
              excludedId?: number,
            ) => import('../../src/hooks/useTaskActivity').ActivityViewport | null)
          | null,
      ) => void;
      save: (
        requestedTaskId: number,
        body: string,
        activityId?: number,
      ) => Promise<import('../../src/models/kanban').TaskActivityEntryDto>;
      remove: (
        entry: import('../../src/models/kanban').TaskActivityEntryDto,
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
      capture: () =>
        | import('../../src/features/shared/BoundedBoardWindow').BoundedBoardWindow<
            import('../../src/models/kanban').TaskActivityEntryDto
          >
        | null;
    };
  }
}
