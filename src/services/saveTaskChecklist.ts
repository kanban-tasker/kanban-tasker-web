import type { TaskDto, TaskStepDto } from '../models/kanban';
import type { KanbanApi } from './kanbanApi';

export type TaskSaveProgress = {
  saveFailed?: (error: unknown) => void;
  stepsRefreshed?: (steps: TaskStepDto[]) => void;
  taskSaved: (task: TaskDto) => void;
  stepSaved: (original: TaskStepDto, saved: TaskStepDto, needsUpdate: boolean) => void;
  uncertain: (step?: TaskStepDto) => void;
  stepCompletionFailed?: (step: TaskStepDto, error: unknown) => void;
};

function definiteRejection(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status !== undefined && [400, 401, 402, 403, 404, 409, 422, 429].includes(status);
}

/** Publish every confirmed identity before proceeding; never repeat an uncertain create. */
export async function saveTaskChecklist(api: KanbanApi, task: TaskDto, workspaceId: number,
  pending: TaskStepDto[], progress: TaskSaveProgress, verifyOwner: () => void): Promise<TaskDto> {
  verifyOwner();
  let saved: TaskDto;
  try { saved = await api.saveTask(task, workspaceId); }
  catch (error) {
    verifyOwner();
    if (!task.id && !definiteRejection(error)) progress.uncertain();
    throw error;
  }
  verifyOwner();
  if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0 || task.id > 0 && saved.id !== task.id) {
    if (!task.id) progress.uncertain();
    throw new Error('The saved task identity could not be confirmed.');
  }
  progress.taskSaved(saved);
  const additions = pending.filter(step => step.title.trim());
  if (!additions.length) return saved;
  const page = await api.getStepPage(saved.id, workspaceId, null, new AbortController().signal);
  verifyOwner();
  let revision = page.collectionVersion;
  for (const original of additions) {
    verifyOwner();
    let created: TaskStepDto;
    try {
      if (revision === 'legacy') created = await api.saveStep({ ...original, taskId: saved.id }, workspaceId);
      else {
        const result = await api.appendStep(saved.id, workspaceId, original.title, revision);
        created = result.step;
        revision = result.collectionVersion;
      }
    } catch (error) {
      verifyOwner();
      if (!definiteRejection(error)) progress.uncertain(original);
      throw error;
    }
    verifyOwner();
    if (!created || !Number.isSafeInteger(created.id) || created.id <= 0 || created.taskId !== saved.id) {
      progress.uncertain(original);
      throw new Error('The added checklist identity could not be confirmed.');
    }
    const needsUpdate = original.isComplete !== created.isComplete;
    const desired = { ...created, isComplete: original.isComplete, completedAt: original.completedAt };
    progress.stepSaved(original, needsUpdate ? desired : created, needsUpdate);
    if (needsUpdate) {
      let updated: TaskStepDto;
      try { updated = await api.setStepCompletion(saved.id, created.id, desired.isComplete, workspaceId); }
      catch (error) {
        verifyOwner();
        progress.stepCompletionFailed?.(desired, error);
        throw error;
      }
      verifyOwner();
      progress.stepSaved(original, updated, false);
      // The update advances the collection; obtain fresh authority before the next append.
      if (revision !== 'legacy') {
        const current = await api.getStepPage(saved.id, workspaceId, null, new AbortController().signal);
        verifyOwner();
        revision = current.collectionVersion;
      }
    }
  }
  return saved;
}
