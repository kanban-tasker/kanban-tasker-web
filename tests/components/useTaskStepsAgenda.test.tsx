import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTaskSteps } from '../../src/hooks/useTaskSteps';
import { agendaChecklistFor } from '../../src/features/agenda/AgendaChecklistCoordinator';
import type { TaskStepDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';

afterEach(cleanup);

it('an editor opened during an agenda save reads the confirmed state after the hold ends', async () => {
  let complete = false;
  const saved = deferred<TaskStepDto>();
  const step = (): TaskStepDto => ({ id: 1, taskId: 7, title: 'Step', position: 1, isComplete: complete });
  const api = apiDouble({
    getStepPage: async () => ({ items: [step()], totalCount: 1, nextCursor: null,
      collectionVersion: complete ? 'v2' : 'v1', stepCounts: { completedCount: Number(complete) } }),
    getOwnedStep: async () => step(), setStepCompletion: () => saved.promise,
  });
  const scope = agendaChecklistFor(api);
  const stop = scope.observe(3, 7, false);
  await waitFor(() => expect(scope.snapshot(3, 7).page?.loaded).toBe(true));
  const writing = scope.toggle(3, 7, 1, true);
  const onRows = vi.fn();
  const { result } = renderHook(() => useTaskSteps(api, 7, 3, true, onRows));
  expect(result.current.page?.items ?? []).toEqual([]);
  await act(async () => {
    complete = true;
    saved.resolve(step());
    await writing;
  });
  await waitFor(() => expect(result.current.page?.stepCounts?.completedCount).toBe(1));
  expect(result.current.page?.items[0].isComplete).toBe(true);
  expect(onRows).toHaveBeenLastCalledWith([step()]);
  stop();
});
