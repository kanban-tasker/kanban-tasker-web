import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { TaskDto, TaskStepDto } from '../../../src/models/kanban.ts';
import {
  saveTaskChecklist,
  type TaskSaveProgress,
} from '../../../src/services/saveTaskChecklist.ts';
import { task } from '../../support/models';
import { apiDouble, wireValue } from '../../support/transport';

const draft = task({ id: 0 });

const pending: TaskStepDto = {
  id: 0,
  taskId: 0,
  title: 'Pending',
  isComplete: false,
  position: 0,
  completedAt: undefined,
};

function progress() {
  const events: string[] = [];

  const observer: TaskSaveProgress = {
    taskSaved: () => {
      events.push('task-saved');
    },
    stepSaved: () => {
      events.push('step-saved');
    },
    uncertain: (step) => {
      events.push(step ? 'step-uncertain' : 'task-uncertain');
    },
  };

  return { events, observer };
}

for (const acknowledgement of [null, undefined]) {
  test(`a ${acknowledgement} task acknowledgement blocks another create`, async () => {
    const state = progress();
    const api = apiDouble({ saveTask: async () => wireValue<TaskDto>(acknowledgement) });

    await assert.rejects(saveTaskChecklist(api, draft, 1, [], state.observer, () => {}));
    assert.deepEqual(state.events, ['task-uncertain']);
  });
}

for (const mode of ['paged', 'legacy'] as const) {
  for (const acknowledgement of [null, undefined]) {
    test(`a ${acknowledgement} ${mode} step acknowledgement keeps the known task and blocks another append`, async () => {
      const state = progress();

      const api = apiDouble({
        saveTask: async () => ({ ...draft, id: 7 }),
        getStepPage: async () => ({
          collectionVersion: mode === 'legacy' ? 'legacy' : 'revision-1',
        }),
        appendStep: async () => ({
          step: wireValue<TaskStepDto>(acknowledgement),
          collectionVersion: 'revision-2',
        }),
        saveStep: async () => wireValue<TaskStepDto>(acknowledgement),
      });

      await assert.rejects(saveTaskChecklist(api, draft, 1, [pending], state.observer, () => {}));
      assert.deepEqual(state.events, ['task-saved', 'step-uncertain']);
    });
  }
}

test('acknowledged task and step identities remain checkpointed normally', async () => {
  const state = progress();
  const saved = { ...draft, id: 7 };

  const api = apiDouble({
    saveTask: async () => saved,
    getStepPage: async () => ({ collectionVersion: 'revision-1' }),
    appendStep: async () => ({
      step: { ...pending, id: 9, taskId: 7 },
      collectionVersion: 'revision-2',
    }),
  });

  assert.equal(await saveTaskChecklist(api, draft, 1, [pending], state.observer, () => {}), saved);
  assert.deepEqual(state.events, ['task-saved', 'step-saved']);
});

test('post-append completion failure retains the confirmed identity and reports only completion uncertainty', async () => {
  const state = progress();
  const failures: number[] = [];
  const api = apiDouble({
    saveTask: async () => task({ id: 7 }),
    getStepPage: async () => ({ items: [], totalCount: 0, nextCursor: null, collectionVersion: 'v1' }),
    appendStep: async () => ({ step: { ...pending, id: 9, taskId: 7 }, collectionVersion: 'v2' }),
    setStepCompletion: async (taskId, stepId, complete) => {
      assert.deepEqual([taskId, stepId, complete], [7, 9, true]);
      throw new Error('Unknown acknowledgement');
    },
  });
  await assert.rejects(saveTaskChecklist(api, draft, 1, [{ ...pending, isComplete: true }], {
    ...state.observer, stepCompletionFailed: step => failures.push(step.id),
  }, () => {}));
  assert.deepEqual(state.events, ['task-saved', 'step-saved']);
  assert.deepEqual(failures, [9]);
});
