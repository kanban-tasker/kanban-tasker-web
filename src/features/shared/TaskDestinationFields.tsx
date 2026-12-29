import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Stack } from '@mui/material';
import type { KanbanApi } from '../../services/kanbanApi';
import { DestinationPicker, type Destination } from './DestinationPicker';
import type { CatalogRead } from './useCatalogWindow';

/** Exact selected metadata stays independent from each searched destination page. */
export function TaskDestinationFields({ api, workspaceId, boardId, category, disabled, onChange, onBoardName }: {
  api: KanbanApi; workspaceId: number; boardId: number; category: string; disabled: boolean;
  onChange: (boardId: number, category: string) => void;
  onBoardName?: (name: string) => void;
}) {
  const [board, setBoard] = useState<Destination | null>(null);
  const [column, setColumn] = useState<Destination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [owner, setOwner] = useState({ api, workspaceId });
  const isOwned = owner.api === api && owner.workspaceId === workspaceId;
  const request = useRef<AbortController | null>(null);
  const nameCallback = useRef(onBoardName);
  nameCallback.current = onBoardName;

  useEffect(() => {
    const read = new AbortController();
    request.current?.abort();
    request.current = read;
    setOwner({ api, workspaceId });
    setBoard(null);
    setColumn(null);
    setLoading(true);
    setError('');
    if (!boardId) {
      setLoading(false);
      return () => {
        read.abort();
        request.current?.abort();
      };
    }

    void Promise.all([
      api.getBoardMetadata(boardId, workspaceId, read.signal),
      api.getConfiguredColumnSelection(workspaceId, boardId, category, read.signal),
    ]).then(([exact, selection]) => {
      if (read.signal.aborted || request.current !== read) return;
      if (exact.id !== boardId || selection.selected && selection.selected.boardId !== boardId) throw new Error('The destination response does not match this board.');
      setBoard({ id: exact.id, name: exact.name });
      // Existing orphan categories remain unchanged; do not move the task to a default implicitly.
      setColumn(selection.selected ?? (category ? { id: 0, name: category } : null));
      nameCallback.current?.(exact.name);
    }).catch(failure => {
      if (!read.signal.aborted && request.current === read) setError(failure instanceof Error ? failure.message : 'Could not read the selected destination.');
    }).finally(() => {
      if (!read.signal.aborted && request.current === read) setLoading(false);
    });
    return () => {
      read.abort();
      request.current?.abort();
    };
  }, [api, workspaceId, boardId, category]);

  const loadBoards = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getBoardsPage(workspaceId, { query, archive: 'all' }, cursor, signal,
      { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId }), [api, workspaceId]);
  const loadColumns = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getConfiguredColumnsPage(workspaceId, boardId, query, cursor, signal,
      { anchorColumnId: seek.anchorId, beforeColumnId: seek.beforeId }), [api, workspaceId, boardId]);

  const select = async (target: Destination, changingBoard: boolean, collectionVersion: string) => {
    request.current?.abort();
    const read = new AbortController();
    request.current = read;
    setLoading(true);
    setError('');
    try {
      const targetBoard = changingBoard ? target.id : boardId;
      const selection = await api.getConfiguredColumnSelection(workspaceId, targetBoard, changingBoard ? undefined : target.name, read.signal, changingBoard);
      if (read.signal.aborted || request.current !== read) return;
      if (selection.collectionVersion !== collectionVersion) throw new Error('These destinations changed. Reopen the picker to choose a current destination.');
      if (!changingBoard && selection.selected?.id !== target.id) throw new Error('This column changed. Reopen the picker to choose its current value.');
      const selected = changingBoard ? selection.firstConfiguredColumn : selection.selected;
      if (selected && selected.boardId !== targetBoard) throw new Error('The column does not belong to the selected board.');
      if (changingBoard) {
        setBoard(target);
        nameCallback.current?.(target.name);
      }
      setColumn(selected ?? null);
      // Preserve legacy first-column semantics: a blank first name stays blank; an empty board keeps the draft category.
      onChange(targetBoard, selected?.name ?? category);
    } catch (failure) {
      if (!read.signal.aborted && request.current === read) setError(failure instanceof Error ? failure.message : 'Could not select the destination.');
    } finally {
      if (!read.signal.aborted && request.current === read) setLoading(false);
    }
  };

  return <Stack spacing={1}>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
      <DestinationPicker label="Board" selected={isOwned && board?.id === boardId ? board : null} load={loadBoards} disabled={disabled || loading || !isOwned}
        onSelect={(value, version) => void select(value, true, version)} />
      <DestinationPicker label="Column" selected={isOwned && column?.name === category ? column : null} load={loadColumns} disabled={disabled || loading || !board || !isOwned}
        onSelect={(value, version) => void select(value, false, version)} />
    </Stack>
    {loading && <Alert severity="info">Loading selected task destination...</Alert>}
    {isOwned && error && <Alert severity="warning">{error} Your task draft is unchanged; you can choose a destination again.</Alert>}
  </Stack>;
}
