import { CssBaseline, ThemeProvider } from '@mui/material';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { useTaskSteps } from '../../src/hooks/useTaskSteps';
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
const recovery = options.get('recovery');
const pageTurn = options.has('page-turn');
const continuation = recovery === 'continuation';
const readAfterAppend = recovery === 'after-append' || options.has('pinned');
const readBeforeCompletion = recovery === 'before-completion';
const completionAccepted = deferred<void>();
const initialRead = deferred<void>();
const ignoreRows = () => {};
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
  saved: pageTurn || continuation ? Array.from({ length: continuation ? 51 : 50 }, (_, index) => ({
    id: index + 1, taskId: 7, title: 'Saved ' + index, position: index, isComplete: false,
  })) : options.has('sibling') ? [{ id: 9, taskId: 7, title: 'Sibling step', position: 0, isComplete: false }] : [],
  failures: 0,
  completionReads: [],
  retryMutations: [],
});
if (options.has('remote-toggle')) {
  fixture.saved.push({ id: 10, taskId: 7, title: 'Shared step', position: 1, isComplete: options.has('initially-done') });
}

const api = apiDouble({
  saveTask: async (draft) => {
    fixture.tasks.push(draft.id);

    return { ...draft, id: 7 };
  },
  getStepPage: async (_id, _workspace, _cursor, _signal, _anchor, counts) => {
    if (options.has('hold-sibling') && fixture.retryMutations.includes('completion')) {
      const items = [...fixture.saved];
      await new Promise<void>(resolve => window.addEventListener('finish-sibling-page', () => resolve(), { once: true }));
      return { items, totalCount: items.length, stepCounts: { completedCount: items.filter(step => step.isComplete).length },
        collectionVersion: 'v2', nextCursor: null };
    }
    if (options.has('fail-sibling-refresh') && fixture.retryMutations.includes('completion'))
      throw new Error('Sibling refresh failed');
    if (continuation) {
      // The deletion, if any, precedes the refresh. Its continuation is still valid.
      return {
        items: _cursor ? fixture.saved.slice(50) : fixture.saved.slice(0, 50),
        totalCount: _cursor ? null : fixture.saved.length,
        stepCounts: _cursor ? null : { completedCount: fixture.saved.filter(step => step.isComplete).length },
        collectionVersion: fixture.updates.length ? 'v4' : 'v1', nextCursor: _cursor ? null : 'next',
      };
    }
    if (recovery === 'retry-read' && counts && fixture.updates.length) {
      if ((!fixture.failures && !options.has('automatic')) || options.has('failed')) throw new Error('Checklist read unavailable');
      if (options.has('denied')) throw Object.assign(new Error('Access denied'), { status: 403 });
      if (options.has('more-saved')) return {
        items: fixture.saved.slice(0, 50), totalCount: fixture.saved.length,
        stepCounts: { completedCount: fixture.saved.filter(step => step.isComplete).length },
        collectionVersion: 'v4', nextCursor: 'next',
      };
      if (pageTurn) {
        if (_cursor) {
          fixture.saved = fixture.saved.slice(0, 50);
          throw Object.assign(new Error('Checklist changed'), { status: 409, code: 'paging_collection_changed' });
        }
        const more = fixture.saved.length > 50;
        return { items: fixture.saved.slice(0, 50), totalCount: fixture.saved.length,
          stepCounts: { completedCount: Number(more) }, collectionVersion: more ? 'v3' : 'v4', nextCursor: more ? 'next' : null };
      }
      if (options.has('partial')) return {
        items: [{ id: 20, taskId: 7, title: 'Other step', position: 0, isComplete: false }],
        totalCount: 2, stepCounts: { completedCount: 1 }, collectionVersion: 'v3', nextCursor: 'next',
      };
      if (options.has('deleted')) {
        fixture.saved = fixture.saved.filter(step => step.id === 9);
        if (options.has('hold-page'))
          await new Promise<void>(resolve => window.addEventListener('finish-step-page', () => resolve(), { once: true }));
        return { items: [...fixture.saved], totalCount: fixture.saved.length,
          stepCounts: { completedCount: fixture.saved.filter(step => step.isComplete).length }, collectionVersion: 'v3', nextCursor: null };
      }
    }
    if (readBeforeCompletion) {
      // The drawer captures the append before the completion, but receives the
      // snapshot only after the save has acknowledged the completion.
      if (counts && fixture.appends.length < 2) {
        const items = await pageRead.promise;
        await completionAccepted.promise;
        return { items, stepCounts: { completedCount: 0 }, totalCount: 1, collectionVersion: 'v2', nextCursor: null };
      }
      if (counts && options.has('denied')) throw Object.assign(new Error('Access denied'), { status: 403 });
      if (counts && !options.has('newer')) throw new Error('Checklist read unavailable');
      if (!counts) {
        await acknowledged.promise;
        if (fixture.updates.length) {
          completionAccepted.resolve();
          await initialRead.promise;
        }
      }
    }
    if (readAfterAppend && counts) {
      // The initial drawer read lands between append and completion. Only the
      // owned-step lookup succeeds after the completion response is lost.
      if (fixture.updates.length) throw new Error('Checklist read unavailable');
      await pageRead.promise;
    }
    if (recovery && counts) {
      const initial = !fixture.appends.length;
      if ((initial && recovery === 'no-page') || (!initial && recovery === 'failed'))
        throw new Error('Checklist read unavailable');
      if ((initial && recovery === 'cooldown') || (!initial && recovery === 'throttled'))
        throw Object.assign(new Error('Checklist read throttled'), { status: 429 });
    }
    if (recovery && !counts && !readAfterAppend && !readBeforeCompletion) await initialRead.promise;
    // Wait for React to commit the new task ID before completing the append.
    if (loseCompletion) await acknowledged.promise;
    return {
      items: [...fixture.saved],
      stepCounts: { completedCount: fixture.saved.filter(step => step.isComplete).length },
      totalCount: fixture.saved.length,
      collectionVersion: 'v1',
      nextCursor: null,
    };
  },
  getOwnedStep: async (taskId, workspaceId, stepId) => {
    fixture.completionReads.push([taskId, workspaceId, stepId]);
    if (options.has('missing-once') && fixture.completionReads.length === 1)
      throw Object.assign(new Error('Owned step not found'), { status: 404 });
    // The server can read a row before a newer checklist refresh reports its removal.
    const step = fixture.saved.find(item => item.id === stepId && item.taskId === taskId);
    if (options.has('hold-retry') || (options.has('hold-first') && fixture.completionReads.length === 1))
      await new Promise<void>(resolve => window.addEventListener('finish-step-read', () => resolve(), { once: true }));
    if (options.has('throttled') && fixture.completionReads.length === 1)
      throw Object.assign(new Error('Read throttled'), { status: 429 });
    if (!step) throw Object.assign(new Error('Owned step not found'), { status: 404 });
    return step;
  },
  getListsPage: async () => ({ items: [], nextCursor: null, collectionVersion: 'v1', totalCount: 0 }),
  getBoardMetadata: async () => ({ id: 22, workspaceId: 3, name: 'Board', notes: '' }),
  getConfiguredColumnSelection: async () => ({ collectionVersion: '1', selected: null }),
  appendStep: async (taskId, _workspaceId, title: string) => {
    fixture.appends.push(title);

    if (fixture.unknown) throw new Error('Lost append response');

    if (title === 'Second pending' && fixture.failSecond) {
      if (readBeforeCompletion) {
        if (options.has('newer')) fixture.saved = fixture.saved.map(step => ({ ...step, isComplete: false }));
      } else if (recovery) fixture.saved = []; // Another client removed the acknowledged step.
      throw Object.assign(new Error('Checklist changed'), { status: 409 });
    }

    const step = {
      id: continuation ? 60 + fixture.appends.length : fixture.saved.length + 10,
      taskId,
      title,
      position: fixture.saved.length + 200,
      isComplete: false,
    };

    fixture.saved.push(step);
    if (readBeforeCompletion) pageRead.resolve([...fixture.saved]);
    if (readAfterAppend) {
      pageRead.resolve([...fixture.saved]);
      await initialRead.promise;
    }
    if (earlyPage) {
      pageRead.resolve([...fixture.saved]);
      await pageRendered.promise;
    }

    return { step, collectionVersion: 'v2' };
  },
  setStepCompletion: async (taskId, stepId, isComplete) => {
    const current = fixture.saved.find(item => item.id === stepId && item.taskId === taskId);
    if (!current) throw new Error('Owned step not found');
    if (recovery === 'missing') {
      fixture.saved = [];
      throw Object.assign(new Error('Step removed'), { status: 404 });
    }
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
    if (continuation && options.has('deleted')) fixture.saved = fixture.saved.filter(item => item.id !== step.id);

    if (loseCompletion) throw new Error('Lost completion response');
    return step;
  },
});

function Harness() {
  const [task, setTask] = useState<TaskDto>(
    taskFixture({ id: options.has('existing') ? 7 : 0, boardId: 22, title: 'Checkpoint task', description: '', tags: '' }),
  );
  const [steps, setSteps] = useState<TaskStepDto[]>([]);
  const [busy, setBusy] = useState(false);
  const taskSteps = useTaskSteps(api, task.id, 3, Boolean(recovery), ignoreRows);
  const page = taskSteps.page;

  useEffect(() => {
    if (page && !page.loading && (page.loaded || page.error)) initialRead.resolve();
  }, [page]);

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
      api={(loseCompletion || recovery) && !options.has('detached') ? api : undefined}
      workspaceId={changeWorkspace && task.id === 7 ? 4 : 3}
      onSaveStep={async (step, _anchor, mutation) => {
        fixture.retryMutations.push(mutation.kind);
        if (options.has('remote-toggle') && step.id === 10 && mutation.kind === 'title') {
          throw Object.assign(new Error('Rename rejected'), { status: 409, code: 'step_title_changed' });
        }
        if (pageTurn && mutation.kind === 'title' && !fixture.saved.some(item => item.id === step.id))
          throw Object.assign(new Error('Step removed'), { status: 404, code: 'step_not_found' });
        if (options.has('two-renames')) {
          if (fixture.retryMutations.length <= 2)
            throw Object.assign(new Error('Rename rejected'), { status: 409 });
          if (fixture.retryMutations.length === 3)
            await new Promise<void>(resolve => window.addEventListener('finish-rename', () => resolve(), { once: true }));
        }
        if (options.has('sibling') && step.id === 9) {
          const owner = taskSteps.capture();
          const release = owner?.holdReads();
          fixture.saved = fixture.saved.map(item => item.id === step.id ? step : item);
          taskSteps.acknowledge(step, false, owner, _anchor);
          release?.();
          await taskSteps.refresh(_anchor, owner);
        }
        return step;
      }}
      task={task}
      steps={recovery ? page?.items ?? [] : steps}
      stepTotalCount={stalePage ? steps.length : page?.totalCount}
      stepCompletedCount={stalePage ? steps.filter(step => step.isComplete).length : page?.stepCounts?.completedCount}
      stepsError={page?.error ?? ''}
      stepsLoading={page?.loading}
      stepsRetryAt={page?.retryAt}
      stepsAccessDenied={page?.accessDenied}
      stepsRefreshRequired={page?.refreshRequired}
      canLoadMoreSteps={page?.hasMore}
      canLoadPreviousSteps={page?.hasPrevious}
      onStepViewportReader={taskSteps.bindViewport}
      onLoadMoreSteps={recovery ? taskSteps.more : undefined}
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
        } catch (error) {
          if (recovery) {
            progress?.saveFailed?.(error);
            const refreshed = await taskSteps.refreshAfterSaveFailure();
            if (refreshed) progress?.stepsRefreshed?.(refreshed);
          }
          fixture.failures++;
        } finally {
          // A failed refresh leaves the drawer with the page read before the receipt.
          if (!recovery && !changeWorkspace && !earlyPage && (!stalePage || fixture.tasks.length > 1))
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
