import type { WorkspaceDto } from '../../models/kanban';
import { loadWorkspaceWindow, type WorkspaceWindowApi } from './workspaceBootstrap';

export class WorkspaceCreateUncertainError extends Error {
  constructor() {
    super('The workspace creation result is not confirmed. Check your workspace list before creating another workspace. This request will not be repeated from this editor.');
  }
}

/** A list refresh is not part of the mutation acknowledgement. Checkpoint its identity first. */
export async function saveWorkspaceEdit(
  api: WorkspaceWindowApi<WorkspaceDto>, draft: { id?: number; name: string; description: string },
  confirmed: (workspace: WorkspaceDto) => void, verifyOwner: () => void,
) {
  verifyOwner();
  let saved: WorkspaceDto;
  try { saved = await api.saveWorkspace(draft); }
  catch (error) {
    verifyOwner();
    const status = (error as { status?: number } | null)?.status;
    const definite = status !== undefined && [400, 401, 402, 403, 404, 409, 422, 429].includes(status);
    if (!draft.id && !definite) throw new WorkspaceCreateUncertainError();
    throw error;
  }
  verifyOwner();
  if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0 || draft.id && saved.id !== draft.id) {
    if (!draft.id) throw new WorkspaceCreateUncertainError();
    throw new Error('The saved workspace identity does not match this editor.');
  }
  confirmed(saved);
  try {
    const window = await loadWorkspaceWindow(api, [saved.id], new AbortController().signal);
    verifyOwner();
    return { saved, window, refreshError: null };
  } catch (error) {
    verifyOwner();
    return { saved, window: null, refreshError: error instanceof Error ? error.message : 'The workspace list could not be refreshed.' };
  }
}
