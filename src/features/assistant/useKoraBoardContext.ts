import { useCallback, useEffect, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import type { Destination } from '../shared/DestinationPicker';
import type { CatalogRead } from '../shared/useCatalogWindow';

type Owner = { api: KanbanApi; workspaceId: number };
type Selection = Owner & { board: Destination | null; loading: boolean; error: string };

/** Board discovery is not authority to change the context of a draft conversation. */
export function useKoraBoardContext(api: KanbanApi, workspaceId: number) {
  const owner = useRef<Owner>({ api, workspaceId });
  owner.current = { api, workspaceId };
  const pending = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection>({ api, workspaceId, board: null, loading: false, error: '' });
  const owned = selection.api === api && selection.workspaceId === workspaceId;
  const board = owned ? selection.board : null;

  useEffect(() => {
    setSelection({ api, workspaceId, board: null, loading: false, error: '' });
    return () => pending.current?.abort();
  }, [api, workspaceId]);

  const load = useCallback(async (query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) => {
    const page = await api.getBoardsPage(
      workspaceId,
      { query, archive: 'active' },
      cursor,
      signal,
      { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId },
    );
    if (page.items.some(item => item.workspaceId != null && item.workspaceId !== workspaceId)) {
      throw new Error('The available boards did not match this workspace.');
    }
    return page;
  }, [api, workspaceId]);

  const select = async (target: Destination | null) => {
    if (owner.current.api !== api || owner.current.workspaceId !== workspaceId) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const current = () => !request.signal.aborted && pending.current === request
      && owner.current.api === api && owner.current.workspaceId === workspaceId;
    const previous = board;
    setSelection({ api, workspaceId, board: previous, loading: target !== null, error: '' });
    if (!target) {
      setSelection({ api, workspaceId, board: null, loading: false, error: '' });
      return;
    }
    try {
      const exact = await api.getBoardMetadata(target.id, workspaceId, request.signal);
      if (!current()) return;
      if (exact.id !== target.id || exact.workspaceId != null && exact.workspaceId !== workspaceId || exact.archivedAt) {
        throw new Error('This board is no longer available for context.');
      }
      setSelection({ api, workspaceId, board: { id: exact.id, name: exact.name }, loading: false, error: '' });
    } catch (failure) {
      if (current()) setSelection({ api, workspaceId, board: previous, loading: false,
        error: failure instanceof Error ? failure.message : 'Could not select this context.' });
    }
  };

  return { board, load, select, loading: owned && selection.loading, error: owned ? selection.error : '' };
}
