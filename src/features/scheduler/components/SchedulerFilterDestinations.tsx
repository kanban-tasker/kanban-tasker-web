import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '@mui/material';
import type { KanbanApi } from '../../../services/kanbanApi';
import { DestinationPicker, type Destination } from '../../shared/DestinationPicker';
import type { SchedulerFilters } from '../scheduleTypes';
import { TagFilterPicker } from '../../tags/TagFilterPicker';
import type { CatalogRead } from '../../shared/useCatalogWindow';

export function SchedulerFilterDestinations({ api, workspaceId, filters, onChange, onBoardName }: {
  api: KanbanApi;
  workspaceId: number;
  filters: SchedulerFilters;
  onChange: (patch: Partial<SchedulerFilters>) => void;
  onBoardName: (id: number, name: string) => void;
}) {
  const owner = useRef({ api, workspaceId, boardId: filters.boardId, columnName: filters.columnName });
  owner.current = { api, workspaceId, boardId: filters.boardId, columnName: filters.columnName };
  const [selected, setSelected] = useState<{ api: KanbanApi; workspaceId: number; board: Destination; column: Destination | null } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusOwner, setStatusOwner] = useState(owner.current);
  const statusIsCurrent = statusOwner.api === api && statusOwner.workspaceId === workspaceId
    && statusOwner.boardId === filters.boardId && statusOwner.columnName === filters.columnName;
  const visibleBusy = statusIsCurrent && busy;
  const request = useRef<AbortController | null>(null);
  const callback = useRef(onBoardName);
  callback.current = onBoardName;
  const owned = selected?.api === api && selected.workspaceId === workspaceId && selected.board.id === filters.boardId;
  const current = (captured: typeof owner.current, read: AbortController) => !read.signal.aborted && request.current === read
    && owner.current.api === captured.api && owner.current.workspaceId === captured.workspaceId
    && owner.current.boardId === captured.boardId && owner.current.columnName === captured.columnName;

  useEffect(() => {
    request.current?.abort();
    const read = new AbortController();
    request.current = read;
    const captured = owner.current;
    setStatusOwner(captured);
    setError('');
    setSelected(null);
    if (filters.boardId === 'all') {
      setBusy(false);
      return () => read.abort();
    }
    const boardId = filters.boardId;
    setBusy(true);
    void Promise.all([
      api.getBoardMetadata(boardId, workspaceId, read.signal),
      filters.columnName ? api.getConfiguredColumnSelection(workspaceId, boardId, filters.columnName, read.signal) : Promise.resolve(null),
    ]).then(([board, selection]) => {
      if (!current(captured, read)) return;
      if (board.id !== boardId || board.workspaceId !== workspaceId
        || selection && (!selection.selected || selection.selected.boardId !== boardId || selection.selected.name !== captured.columnName)) {
        throw new Error('The selected schedule filter is no longer available. Choose a current destination.');
      }
      setSelected({ api, workspaceId, board, column: selection?.selected ?? null });
      callback.current(board.id, board.name);
    }).catch(failure => {
      if (current(captured, read)) setError(failure instanceof Error ? failure.message : 'Could not read schedule filters.');
    }).finally(() => {
      if (current(captured, read)) setBusy(false);
    });
    return () => {
      read.abort();
      request.current?.abort();
    };
  }, [api, workspaceId, filters.boardId, filters.columnName]);

  const loadBoards = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getBoardsPage(workspaceId, { query, archive: 'all' }, cursor, signal,
      { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId }), [api, workspaceId]);
  const loadColumns = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getConfiguredColumnsPage(workspaceId, filters.boardId === 'all' ? 0 : filters.boardId, query, cursor, signal,
      { anchorColumnId: seek.anchorId, beforeColumnId: seek.beforeId }), [api, workspaceId, filters.boardId]);

  const select = async (destination: Destination, version: string, column: boolean) => {
    request.current?.abort();
    const read = new AbortController();
    request.current = read;
    const captured = owner.current;
    setStatusOwner(captured);
    setBusy(true);
    setError('');
    try {
      if (column) {
        if (captured.boardId === 'all') return;
        // Empty remains the existing All-columns filter; never reinterpret it as an exact blank category.
        if (!destination.name) {
          onChange({ columnName: '' });
          return;
        }
        const selection = await api.getConfiguredColumnSelection(workspaceId, captured.boardId, destination.name, read.signal);
        if (!current(captured, read)) return;
        if (selection.collectionVersion !== version || selection.selected?.id !== destination.id
          || selection.selected.boardId !== captured.boardId || selection.selected.name !== destination.name) {
          throw new Error('Columns changed. Reopen the picker to choose a current filter.');
        }
        onChange({ columnName: destination.name });
      } else {
        const board = await api.getBoardMetadata(destination.id, workspaceId, read.signal);
        if (!current(captured, read)) return;
        if (board.id !== destination.id || board.workspaceId !== workspaceId) throw new Error('The board is not in this workspace.');
        callback.current(board.id, board.name);
        onChange({ boardId: board.id, columnName: '' });
      }
    } catch (failure) {
      if (current(captured, read)) setError(failure instanceof Error ? failure.message : 'Could not select schedule filter.');
    } finally {
      if (current(captured, read)) setBusy(false);
    }
  };

  return <>
    <DestinationPicker
      label="Board"
      selected={owned ? selected.board : null}
      emptyLabel="All boards"
      load={loadBoards}
      disabled={visibleBusy || workspaceId <= 0}
      onSelect={(value, version) => void select(value, version, false)}
      onClear={() => onChange({ boardId: 'all', columnName: '' })}
    />
    <DestinationPicker
      label="Column"
      selected={owned && filters.columnName && selected.column?.name === filters.columnName ? selected.column : null}
      emptyLabel="All columns"
      load={loadColumns}
      disabled={visibleBusy || !owned}
      onSelect={(value, version) => void select(value, version, true)}
      onClear={() => onChange({ columnName: '' })}
    />
    <TagFilterPicker
      api={api}
      workspaceId={workspaceId}
      selected={filters.tag}
      onChange={tag => onChange({ tag })}
    />
    {visibleBusy && <Alert severity="info">Loading selected schedule filter...</Alert>}
    {statusIsCurrent && error && <Alert severity="warning">{error}</Alert>}
  </>;
}
