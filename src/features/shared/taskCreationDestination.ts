import type { KanbanApi } from '../../services/kanbanApi';

type DestinationReader = Pick<KanbanApi, 'getBoardsPage' | 'getBoardMetadata' | 'getConfiguredColumnSelection'>;

/** Resolve a creation destination from current authorized data, not a startup catalog. */
export async function readTaskCreationDestination(
  api: DestinationReader,
  workspaceId: number,
  signal: AbortSignal,
  boardId?: number,
  category?: string,
): Promise<{ boardId: number; boardName: string; category: string }> {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0) throw new Error('Select a workspace before adding a task.');
  if (boardId === undefined) {
    const first = await api.getBoardsPage(workspaceId, { query: '', archive: 'active' }, null, signal);
    signal.throwIfAborted();
    boardId = first.items[0]?.id;
    if (boardId === undefined) throw new Error('Create a board before adding a task.');
  }
  if (!Number.isSafeInteger(boardId) || boardId <= 0) throw new Error('The selected board is unavailable.');
  const board = await api.getBoardMetadata(boardId, workspaceId, signal);
  signal.throwIfAborted();
  if (board.id !== boardId || board.workspaceId !== workspaceId || board.archivedAt) {
    throw new Error('The selected board is unavailable in this workspace.');
  }
  const selection = await api.getConfiguredColumnSelection(workspaceId, boardId, category, signal);
  signal.throwIfAborted();
  if (selection.selected && (selection.selected.boardId !== boardId || selection.selected.id <= 0)) {
    throw new Error('The selected column does not belong to this board.');
  }
  if (category !== undefined && (!selection.selected || selection.selected.name !== category)) {
    throw new Error('The selected column changed. Choose a current column before adding a task.');
  }
  return { boardId, boardName: board.name, category: selection.selected?.name ?? 'Open' };
}
