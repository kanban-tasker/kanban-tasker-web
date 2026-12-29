import { useEffect, useRef, useState } from 'react';
import type { BoardDto, ColumnDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';

type Selection = { board: BoardDto; columns: ColumnDto[] };

/** Discovery summaries are not an authoritative editable board or its column set. */
export function useBoardSelection(
  api: KanbanApi | null | undefined,
  workspaceId: number,
  accountKey: string,
  publish: (selection: Selection) => void,
) {
  const context = useRef({ api, workspaceId, accountKey, publish });
  context.current = { api, workspaceId, accountKey, publish };
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(false);
    setError('');
    return () => pending.current?.abort();
  }, [api, workspaceId, accountKey]);

  const select = async (boardId: number) => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const owner = context.current;
    if (!owner.api || !owner.workspaceId) return;
    const current = () => !request.signal.aborted && pending.current === request
      && context.current.api === owner.api && context.current.workspaceId === owner.workspaceId
      && context.current.accountKey === owner.accountKey;
    setLoading(true);
    setError('');
    try {
      const paged = await owner.api.supportsTaskPaging();
      if (!current()) return;
      if (!paged) throw new Error('This server does not support the required board collection contract.');
      const pagedHeaders = await owner.api.supportsRenderedColumnPaging(request.signal);
      if (!current()) return;
      if (!pagedHeaders) throw new Error('This server does not support the required board column paging contract.');
      const board = await owner.api.getBoardMetadata(boardId, owner.workspaceId, request.signal);
      if (!current()) return;
      if (board.id !== boardId || (board.workspaceId != null && board.workspaceId !== owner.workspaceId)) {
        throw new Error('Board details did not match the selected board.');
      }
      // The hosted board owns its reversible header pages; this is not an empty-column assertion.
      context.current.publish({ board, columns: [] });
    } catch (exception) {
      if (current()) setError(exception instanceof Error ? exception.message : 'Could not open this board.');
    } finally {
      if (current()) setLoading(false);
    }
  };

  return { select, loading, error };
}
