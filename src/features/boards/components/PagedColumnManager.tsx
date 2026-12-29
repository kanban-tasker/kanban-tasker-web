import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { DragDropProvider, type DragEndEvent } from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import type { ColumnDto } from '../../../models/kanban';
import type { ColumnMutationResult, ColumnOrderIntent } from '../../../models/columnPaging';
import { KanbanApi, KanbanApiError } from '../../../services/kanbanApi';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../../shared/BoundedBoardWindow';
import { ScrollContinuation } from '../../shared/ScrollContinuation';
import { readViewportAnchor, restoreViewportAnchor } from '../../shared/viewportAnchor';
import { useRetryDeadline } from '../../shared/useRetryDeadline';
import { ColumnManagerRow } from './ColumnManagerRow';
import { moveColumnDraft } from '../columnOrderDraft';

type Props = {
  api: KanbanApi;
  workspaceId: number;
  boardId: number;
  initialColumn: ColumnDto | null;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
};

export function PagedColumnManager(props: Props) {
  const { api, workspaceId, boardId, initialColumn, onClose, onChanged } = props;
  const scope = useMemo(() => ({}), [api, workspaceId, boardId]);
  const owner = useRef(scope);
  owner.current = scope;
  const [readyScope, setReadyScope] = useState<object | null>(null);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ColumnDto[]>([]);
  const [moves, setMoves] = useState<ColumnOrderIntent[]>([]);
  const [draft, setDraft] = useState<ColumnDto | null>(null);
  const [draftVersion, setDraftVersion] = useState<string | null>(null);
  const [orderVersion, setOrderVersion] = useState<string | null>(null);
  const [openingInitial, setOpeningInitial] = useState(Boolean(initialColumn?.id));
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [denied, setDenied] = useState(false);
  const [message, setMessage] = useState('');
  const [deleting, setDeleting] = useState<ColumnDto | null>(null);
  const [deleteVersion, setDeleteVersion] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const initialLoaded = useRef(false);
  const dragVersion = useRef<string | null>(null);
  const nameInput = useRef<HTMLInputElement | null>(null);
  const initial = useRef(initialColumn);
  initial.current = initialColumn;
  const active = readyScope === scope;
  const panel = useRef<HTMLDivElement | null>(null);
  const inputVersion = useRef(0);
  const acknowledgedDeletion = useRef<number | undefined>(undefined);
  const discoveryKey = useMemo(() => ({}), [scope, query, active]);
  const discoveryOwner = useRef(discoveryKey);
  discoveryOwner.current = discoveryKey;
  const discovery = useRef<{ key: object; window: BoundedBoardWindow<ColumnDto> } | null>(null);
  const [result, setResult] = useState<{ key: object; state: BoardWindowState<ColumnDto>; anchor?: BoardWindowBookmark & { inputVersion: number } }>();
  const state = result?.key === discoveryKey ? result.state : null;
  const coolingDown = useRetryDeadline(state?.retryAt);
  const bookmark = () => {
    const element = panel.current, anchor = readViewportAnchor(element, 'data-column-id', acknowledgedDeletion.current);
    if (!anchor) return null;
    const focused = document.activeElement?.closest('[data-column-id]');
    const focusedId = Number(focused?.getAttribute('data-column-id'));
    return { ...anchor, inputVersion: inputVersion.current,
      pinnedIds: focused && element?.contains(focused) && focusedId !== acknowledgedDeletion.current ? [focusedId] : [] };
  };
  const readBookmark = useRef(bookmark);
  readBookmark.current = bookmark;
  useEffect(() => {
    const abort = new AbortController();
    acknowledgedDeletion.current = undefined;
    setReadyScope(null);
    setQuery('');
    setRows([]);
    setMoves([]);
    setDraft(null);
    setMessage('');
    setBusy(false);
    setDragging(false);
    setUncertain(false);
    setDenied(false);
    setDeleting(null);
    setDeleteVersion(null);
    setOpeningInitial(Boolean(initial.current?.id));
    setDraftVersion(null);
    setOrderVersion(null);
    initialLoaded.current = false;
    void api.supportsColumnManagement(abort.signal).then(supported => {
      if (abort.signal.aborted || owner.current !== scope) return;
      if (!supported) throw new Error('Complete paged column management is not available on this server yet.');
      setReadyScope(scope);
    }).catch(error => {
      if (!abort.signal.aborted && owner.current === scope) setMessage(error instanceof Error ? error.message : 'Could not load columns.');
    });
    return () => {
      abort.abort();
      request.current?.abort();
    };
  }, [api, scope]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    let refreshIds: Set<number> | null = null, refreshTarget = 0;
    const window = new BoundedBoardWindow<ColumnDto>(async (seek, signal) => {
      try {
        const previous = window.snapshot();
        if (seek.cursor === null) {
          const refreshing = seek.beforeId === undefined && (!previous.loaded || seek.anchorId !== previous.items.at(-1)?.id);
          refreshIds = refreshing ? new Set<number>() : null;
          refreshTarget = Math.min(300, previous.items.length);
        }
        const page = await api.getEditableColumnsPage(workspaceId, boardId, query, seek.cursor, signal,
          { anchorColumnId: seek.anchorId, beforeColumnId: seek.beforeId });
        signal.throwIfAborted();
        if (discoveryOwner.current !== discoveryKey) throw new DOMException('Column owner changed.', 'AbortError');
        if (refreshIds) {
          page.items.forEach(item => refreshIds!.add(item.id));
          if (!page.nextCursor || refreshIds.size >= refreshTarget) {
            const latest = readBookmark.current();
            const protectedIds = latest ? [latest.id, ...(latest.pinnedIds ?? [])] : [];
            if (protectedIds.some(id => previous.items.some(item => item.id === id) && !refreshIds!.has(id)))
              throw new Error('The visible column changed. Your draft is preserved. Retry columns.');
          }
        }
        return page;
      } catch (error) {
        const failure = error as { status?: number; code?: string };
        if (failure.status === 404 && failure.code === 'paging_resource_not_found'
          && (seek.anchorId !== undefined || seek.beforeId !== undefined)) {
          try {
            await api.getEditableColumnsPage(workspaceId, boardId, query, null, signal);
          }
          catch (proofError) {
            signal.throwIfAborted();
            if (discoveryOwner.current !== discoveryKey) throw new DOMException('Column owner changed.', 'AbortError');
            throw { status: 403, message: 'Column access could not be confirmed. Retry columns.', cause: proofError };
          }
        }
        throw error;
      }
    }, () => readBookmark.current(), (next, anchor) => {
      if (!current || discoveryOwner.current !== discoveryKey) return;
      setResult({ key: discoveryKey, state: next, anchor: anchor as (BoardWindowBookmark & { inputVersion: number }) ?? undefined });
      if (next.accessDenied) {
        setDenied(true);
        setRows([]);
        setMoves([]);
        setDeleting(null);
      }
    }, 300, 50);
    discovery.current = { key: discoveryKey, window };
    const timer = globalThis.setTimeout(() => void window.refresh(), 150);
    return () => {
      current = false;
      clearTimeout(timer);
      window.dispose();
    };
  }, [active, api, workspaceId, boardId, query, discoveryKey]);
  const ownedWindow = () => discovery.current?.key === discoveryKey ? discovery.current.window : null;
  const page = {
    refresh: () => ownedWindow()?.refresh(),
    more: () => state?.error || state?.refreshRequired ? ownedWindow()?.refresh() : ownedWindow()?.loadMore(),
    previous: () => ownedWindow()?.loadPrevious(),
  };
  useLayoutEffect(() => {
    const anchor = result?.key === discoveryKey ? result.anchor : undefined;
    if (anchor && anchor.inputVersion === inputVersion.current) restoreViewportAnchor(panel.current, 'data-column-id', anchor);
  }, [result, discoveryKey]);
  const version = state?.collectionVersion;
  const visibleRows = moves.length ? rows : state?.items ?? [];
  useEffect(() => {
    if (!state?.loaded && state?.error) {
      setRows([]);
      setMoves([]);
      setDeleting(null);
    }
  }, [state?.loaded, state?.error]);
  useEffect(() => {
    if (state?.loaded && !state.error) setDenied(false);
  }, [state?.items, state?.loaded, state?.error]);
  const clearDenied = useCallback((error: unknown) => {
    if (!(error instanceof KanbanApiError) || ![401, 402, 403, 404].includes(error.status)) return;
    setDenied(true);
    setRows([]);
    setMoves([]);
    setDeleting(null);
    if (discovery.current?.key === discoveryKey) void discovery.current.window.recordReadFailure(error);
  }, [discoveryKey]);
  const editInitial = useCallback(async (id: number) => {
    const abort = new AbortController();
    request.current?.abort();
    request.current = abort;
    setBusy(true);
    try {
      const result = await api.getColumnForEdit(workspaceId, boardId, id, abort.signal);
      if (abort.signal.aborted || owner.current !== scope) return;
      if (result.collectionVersion !== version) throw new Error('Columns changed. Refresh before opening this editor.');
      setDraft({ ...result.column });
      setDraftVersion(result.collectionVersion);
      setOpeningInitial(false);
    } catch (error) {
      if (!abort.signal.aborted && owner.current === scope) {
        clearDenied(error);
        setMessage(error instanceof Error ? error.message : 'Could not open this column.');
      }
    } finally {
      if (!abort.signal.aborted && owner.current === scope) setBusy(false);
    }
  }, [api, workspaceId, boardId, scope, version, clearDenied]);
  useEffect(() => {
    if (!active || !state?.loaded || state.error || initialLoaded.current) return;
    initialLoaded.current = true;
    if (initial.current?.id) void editInitial(initial.current.id);
    else if (initial.current) {
      setDraft({ ...initial.current });
      setDraftVersion(version ?? null);
    }
  }, [active, state?.loaded, state?.error, editInitial]);
  const disabled = !active || busy || !state?.loaded || state.loading || Boolean(state.error) || state.refreshRequired || uncertain || denied;
  const staleOrder = moves.length > 0 && orderVersion !== version;
  const staleDraft = draft !== null && draftVersion !== version;
  useEffect(() => {
    if (draft?.id && !openingInitial) nameInput.current?.focus();
  }, [draft?.id, openingInitial]);
  const changeOrder = (from: number, to: number) => {
    if (disabled || query.trim() || staleOrder) return;
    try {
      const next = moveColumnDraft(visibleRows, moves, from, to);
      setRows(next.items);
      setMoves(next.moves);
      setMessage('');
      setOrderVersion(version ?? null);
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  const finishDrag = (event: DragEndEvent) => {
    const originalVersion = dragVersion.current;
    dragVersion.current = null;
    setDragging(false);
    if (originalVersion !== version) {
      setMessage('Columns changed during the drag. Refresh before reordering.');
      return;
    }
    if (!event.canceled && isSortable(event.operation.source)) changeOrder(event.operation.source.initialIndex, event.operation.source.index);
  };
  const mutate = async (write: (signal: AbortSignal) => Promise<ColumnMutationResult>, expectedColumnId: number | null = null,
    removedColumnId: number | null = null) => {
    if (disabled || !version || request.current && busy) return;
    const abort = new AbortController();
    request.current = abort;
    setBusy(true);
    setMessage('');
    let confirmed = false;
    try {
      const result = await write(abort.signal);
      if (abort.signal.aborted || owner.current !== scope) return;
      if (!result?.collectionVersion || expectedColumnId !== null && (!result.column || result.column.id <= 0 ||
          result.column.boardId !== boardId || expectedColumnId > 0 && result.column.id !== expectedColumnId)) {
        throw new Error('The save acknowledgement was incomplete.');
      }
      confirmed = true;
      if (removedColumnId !== null) {
        acknowledgedDeletion.current = removedColumnId;
        const window = ownedWindow(), previous = window?.snapshot();
        if (previous?.items.some(item => item.id === removedColumnId))
          window!.updateRetainedItems(previous.items.filter(item => item.id !== removedColumnId),
            previous.totalCount === null ? null : Math.max(0, previous.totalCount - 1));
      }
      setMoves([]);
      setDraft(current => current?.id === expectedColumnId || current?.id === removedColumnId ? null : current);
      setDeleting(null);
      await page.refresh();
      if (abort.signal.aborted || owner.current !== scope) return;
      await onChanged();
      if (ownedWindow()?.snapshot().error) setMessage('Saved, but the column refresh failed. Retry columns before continuing.');
    } catch (error) {
      if (abort.signal.aborted || owner.current !== scope) return;
      const definite = error instanceof KanbanApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
      clearDenied(error);
      if (!confirmed && !definite) setUncertain(true);
      setMessage(confirmed ? 'Saved, but the board refresh failed. Refresh the board before continuing.' :
        !definite ? 'The change could not be confirmed. Do not repeat it; refresh and inspect the board first. Your draft is preserved.' :
          error instanceof Error ? error.message : 'Could not save this column.');
    } finally {
      if (!abort.signal.aborted && owner.current === scope) {
        acknowledgedDeletion.current = undefined;
        setBusy(false);
      }
    }
  };
  const blank = (): ColumnDto => ({ id: 0, boardId, columnName: '', position: 0, maxTaskLimit: 10, isCompleted: false });
  const updateDraft = (update: Partial<ColumnDto>) => {
    if (!draft) setDraftVersion(version ?? null);
    setDraft(current => ({ ...(current ?? blank()), ...update }));
  };
  return <Dialog className="management-dialog" open fullWidth maxWidth="md" onClose={(_, reason) => {
    if (!busy && !(dragging && reason === 'escapeKeyDown')) onClose();
  }}>
    <DialogTitle>Manage columns</DialogTitle>
    <DialogContent>
      {message && message !== state?.error && <Alert severity="warning" sx={{ mb: 2 }}>{message}</Alert>}
      {state?.error && <Alert severity="error" sx={{ mb: 2 }}>{state.error}</Alert>}
      {(staleDraft || staleOrder) && <Alert severity="warning">Columns changed. Your draft is preserved. Cancel it or reopen the exact column before saving.</Alert>}
      <Box className="column-manager-layout">
        <Stack spacing={1} className="column-manager-list">
          <TextField label="Search columns" value={active ? query : ''} disabled={!active || busy || moves.length > 0}
            onChange={event => {
              setQuery(event.target.value);
              setMessage('');
            }} />
          <Typography variant="body2" role="status">
            {!active || !state?.loaded ? state?.error || message ? 'Columns unavailable.' : 'Loading columns…'
              : `${state.items.length} of ${state.totalCount ?? 'unknown'} matching columns`}
          </Typography>
          <Box aria-label="Managed columns" tabIndex={0} sx={{ height: 360, overflowY: 'auto', overflowAnchor: 'none', overscrollBehavior: 'contain' }}
            onWheelCapture={() => { inputVersion.current++; }} onKeyDownCapture={() => { inputVersion.current++; }}
            onPointerDownCapture={() => { inputVersion.current++; }} onTouchMoveCapture={() => { inputVersion.current++; }}>
          <Stack ref={panel} spacing={1}>
          <ScrollContinuation state={state?.hasPrevious && !state.error && !state.refreshRequired ? { ...state, hasMore: true } : null}
            label="previous columns" more={page.previous} reverse silentLoading disabled={busy || dragging || moves.length > 0} />
          {active && state?.loaded && !denied && <DragDropProvider onDragStart={() => {
            dragVersion.current = version ?? null;
            setDragging(true);
          }} onDragEnd={finishDrag}>
            {visibleRows.map((column, index) => <ColumnManagerRow key={column.id} column={column} index={index} count={visibleRows.length}
              disabled={disabled} reorderDisabled={Boolean(query.trim()) || staleOrder} isEditing={draft?.id === column.id}
              onMove={(id, direction) => {
                const from = visibleRows.findIndex(item => item.id === id);
                changeOrder(from, from + direction);
              }}
              onEdit={column => {
                if (!busy && !moves.length) {
                  setDraft({ ...column });
                  setDraftVersion(version ?? null);
                  setOpeningInitial(false);
                  setMessage('');
                }
              }}
              onDelete={column => {
                if (!disabled && !moves.length) {
                  setDeleting(column);
                  setDeleteVersion(version ?? null);
                }
              }} />)}
          </DragDropProvider>}
          <ScrollContinuation state={state?.error || state?.refreshRequired ? null : state} label="columns" more={page.more}
            silentLoading disabled={busy || dragging || moves.length > 0} />
          </Stack>
          </Box>
          <Stack direction="row" spacing={1}>
            {state?.hasPrevious && <Button
              disabled={busy || dragging || state.loading || moves.length > 0 || coolingDown || Boolean(state.error)}
              onClick={() => void page.previous()}>Earlier columns</Button>}
            {state?.hasMore && !state.error && <Button
              disabled={busy || dragging || state.loading || moves.length > 0 || coolingDown}
              onClick={() => void page.more()}>Load more columns</Button>}
            <Button disabled={busy || dragging || state?.loading || moves.length > 0 || coolingDown}
              onClick={() => void page.refresh()}>{state?.error || state?.refreshRequired ? 'Retry columns' : 'Refresh columns'}</Button>
          </Stack>
          {state?.hasMore && <Typography variant="caption">Load more to move a column beyond the retained rows.</Typography>}
        </Stack>
        <Stack spacing={2} className="column-manager-form">
          <Typography variant="h2">{draft?.id ? 'Edit column' : 'Add column'}</Typography>
          <TextField inputRef={nameInput} label="Name" value={active ? draft?.columnName ?? '' : ''} disabled={!active || busy || uncertain || openingInitial || denied}
            onChange={event => updateDraft({ columnName: event.target.value })} />
          <TextField label="Max tasks" type="number" helperText="Use 0 for no maximum." value={active ? draft?.maxTaskLimit ?? 10 : 10}
            disabled={!active || busy || uncertain || openingInitial || denied} onChange={event => updateDraft({ maxTaskLimit: Number(event.target.value || 0) })} />
          <Button variant="contained"
            disabled={disabled || staleDraft || openingInitial || moves.length > 0 || !draft?.columnName.trim()
              || !Number.isFinite(draft.maxTaskLimit) || draft.maxTaskLimit < 0}
            onClick={() => draft && version && void mutate(signal => api.writeColumn(workspaceId, { ...draft, columnName: draft.columnName.trim() }, version, signal), draft.id)}>
            {draft?.id ? 'Save column' : 'Add column'}
          </Button>
          {(draft || openingInitial) && <Button disabled={busy} onClick={() => {
            setDraft(null);
            setOpeningInitial(false);
          }}>Cancel edit</Button>}
        </Stack>
      </Box>
      {active && deleting && <Alert severity="warning" sx={{ mt: 2 }}>Delete “{deleting.columnName}” and its tasks? This cannot be undone.
        <Button color="error" disabled={disabled || deleteVersion !== version}
          onClick={() => deleteVersion && void mutate(signal => api.removeColumn(workspaceId, boardId, deleting.id,
            deleteVersion, signal), null, deleting.id)}>Delete column and tasks</Button>
        <Button disabled={busy} onClick={() => setDeleting(null)}>Keep column</Button>
      </Alert>}
    </DialogContent>
    <DialogActions>
      <Button disabled={busy} onClick={onClose}>Close</Button>
      {moves.length > 0 && <Button disabled={busy} onClick={() => {
        setMoves([]);
        setRows(state?.items ?? []);
      }}>Cancel order</Button>}
      <Button variant="contained" disabled={disabled || dragging || staleOrder || moves.length === 0}
        onClick={() => version && void mutate(signal => api.saveColumnOrder(workspaceId, boardId, version, moves, signal))}>Save order</Button>
    </DialogActions>
  </Dialog>;
}
