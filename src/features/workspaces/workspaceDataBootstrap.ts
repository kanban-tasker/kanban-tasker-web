import type { BoardDto, ColumnDto, TaskDto, TaskTagDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';

type StartupApi = Pick<KanbanApi, 'getBoardsPage' | 'getBoardMetadata' | 'supportsTagPaging' | 'supportsTaskPaging' | 'supportsRenderedColumnPaging'>;

/** Catalog pickers own their pages; only the selected board has an editable startup record. */
export async function loadWorkspaceDataSeed(api: StartupApi, workspaceId: number, signal: AbortSignal, preferredIds: number[] = []): Promise<{
  boards: BoardDto[]; columnsByBoard: Map<number, ColumnDto[]>; tasks: TaskDto[]; tags: TaskTagDto[];
}> {
  signal.throwIfAborted();
  const paged = await api.supportsTaskPaging();
  signal.throwIfAborted();
  if (!paged) throw new Error('This server does not support the required task collection contract.');
  const pagedHeaders = await api.supportsRenderedColumnPaging(signal);
  signal.throwIfAborted();
  if (!pagedHeaders) throw new Error('This server does not support the required board column paging contract.');
  const pagedTags = await api.supportsTagPaging(signal);
  signal.throwIfAborted();
  if (!pagedTags) throw new Error('This server does not support the required reversible tag catalog contract.');
  const page = await api.getBoardsPage(workspaceId, { query: '', archive: 'active' }, null, signal);
  signal.throwIfAborted();
  if (!Array.isArray(page.items) || page.items.length > 100 || !page.collectionVersion?.trim()
    || !Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length
    || (page.totalCount === 0 && page.nextCursor !== null) || (page.totalCount! > 0 && page.items.length === 0)
    || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor.trim()))
    || new Set(page.items.map(board => board.id)).size !== page.items.length
    || page.items.some(board => !Number.isSafeInteger(board.id) || board.id <= 0 || board.workspaceId !== workspaceId))
    throw new Error('Board discovery returned an invalid initial window.');
  const selected = await readSelectedBoard(api, workspaceId, page.items[0]?.id, preferredIds, signal);
  // Hosted headers, tag discovery and selected-name colors have independent bounded owners.
  return { boards: selected ? [selected] : [], columnsByBoard: new Map(), tasks: [], tags: [] };
}

async function readSelectedBoard(api: StartupApi, workspaceId: number, firstId: number | undefined,
  preferredIds: number[], signal: AbortSignal): Promise<BoardDto | null> {
  const preferred = [...new Set(preferredIds)].filter(id => Number.isSafeInteger(id) && id > 0).slice(0, 2);
  const candidates = [...new Set([...preferred, ...(firstId === undefined ? [] : [firstId])])];
  for (const id of candidates) {
    signal.throwIfAborted();
    let board: BoardDto;
    try { board = await api.getBoardMetadata(id, workspaceId, signal); }
    catch (error) {
      signal.throwIfAborted();
      if (preferred.includes(id) && (error as { status?: number })?.status === 404) continue;
      throw error;
    }
    signal.throwIfAborted();
    if (board.id !== id || board.workspaceId !== workspaceId || 'readKind' in board)
      throw new Error('Board details do not match the selected workspace.');
    if (!board.archivedAt) return board;
  }
  return null;
}
