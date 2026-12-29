import { Alert, Button, List, ListItemButton, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import type { TaskTagDto } from '../../models/kanban';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import { useRetryDeadline } from '../shared/useRetryDeadline';
import { useTagWindow, type TagWindowState } from './useTagWindow';

export function useTagViewport() {
  const list = useRef<HTMLElement | null>(null), intent = useRef(0);
  const bookmark = useCallback(() => {
    const container = list.current;
    if (!container) return null;
    const top = container.getBoundingClientRect().top;
    const row = [...container.querySelectorAll<HTMLElement>('[data-tag-id]')].find(item => item.getBoundingClientRect().bottom > top);
    const focused = document.activeElement?.closest<HTMLElement>('[data-tag-id]');
    return row ? { id: Number(row.dataset.tagId), offset: row.getBoundingClientRect().top - top,
      pinnedIds: focused && container.contains(focused) ? [Number(focused.dataset.tagId)] : [], inputGeneration: intent.current } : null;
  }, []);
  const input = () => { intent.current++; };
  return { list, bookmark, input };
}

export function TagWindowActions({ discovery, label = 'tags' }: { discovery: ReturnType<typeof useTagWindow>; label?: string }) {
  const { state } = discovery;
  const cooling = useRetryDeadline(state?.retryAt);
  return <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
    {state?.hasPrevious && <Button disabled={state.loading || cooling} onClick={() => void discovery.previous()}>Earlier {label}</Button>}
    {(state?.hasMore || state?.error || state?.refreshRequired) && <Button disabled={state.loading || cooling} onClick={() => void discovery.more()}>
      {state?.error || state?.refreshRequired ? `Retry ${label}` : `More ${label}`}</Button>}
    {(!state || state.loading) && <Typography role="status">Loading {label}…</Typography>}
    {state?.loaded && <Typography role="status">{state.items.length} of {state.totalCount ?? 'unknown'} matching {label} retained</Typography>}
  </Stack>;
}

/** Used by the manager and Scheduler tag filter, never by unrelated destination pickers. */
export function TagCatalogList({ api, workspaceId, query, onQuery, onSelect, selectedId, enabled = true, revision = 0, onState, searchLabel = 'Search tags' }: {
  api: KanbanApi;
  workspaceId: number;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (tag: TaskTagDto, version: string) => void;
  selectedId?: number;
  enabled?: boolean;
  revision?: number;
  onState?: (state: TagWindowState | null) => void;
  searchLabel?: string;
}) {
  const viewport = useTagViewport();
  const discovery = useTagWindow(api, workspaceId, query.trim(), enabled, viewport.bookmark, revision);
  // Publication restores the current visible real ID, not a historical cursor/index.
  useTagViewportRestore(discovery.state, viewport);
  useEffect(() => { onState?.(discovery.state); }, [onState, discovery.state]);
  return <Stack spacing={1}>
    <TextField label={searchLabel} value={query} onChange={event => onQuery(event.target.value)} size="small" />
    <List aria-label="Catalog tags" ref={node => { viewport.list.current = node; }} sx={{ height: 240, overflowY: 'auto' }}
      onWheel={viewport.input} onPointerDown={viewport.input} onTouchStart={viewport.input} onKeyDown={viewport.input}>
      <ScrollContinuation reverse silentLoading label="tags" state={discovery.state?.hasPrevious && !discovery.state.error && !discovery.state.refreshRequired
        ? { ...discovery.state, hasMore: true } : null}
        more={discovery.previous} />
      {discovery.state?.items.map(tag => <ListItemButton data-tag-id={tag.id} key={tag.id} selected={selectedId === tag.id}
        onClick={() => onSelect(tag, discovery.state!.collectionVersion!)}>
        <span className="tag-color-dot" style={{ backgroundColor: tag.colorHex, marginRight: 8 }} />{tag.name}
      </ListItemButton>)}
      <ScrollContinuation silentLoading label="tags" state={discovery.state?.error || discovery.state?.refreshRequired ? null : discovery.state} more={discovery.more} />
    </List>
    {discovery.state?.error && <Alert severity="warning">{discovery.state.error}</Alert>}
    {discovery.state?.loaded && !discovery.state.items.length && !discovery.state.error && <Typography>No matching tags.</Typography>}
    <TagWindowActions discovery={discovery} />
  </Stack>;
}

export function useTagViewportRestore(state: TagWindowState | null, viewport: ReturnType<typeof useTagViewport>) {
  useLayoutEffect(() => {
    const anchor = state?.restore as (NonNullable<TagWindowState['restore']> & { inputGeneration?: number }) | undefined;
    const current = viewport.bookmark(), list = viewport.list.current;
    if (!anchor || !current || !list || anchor.inputGeneration !== current.inputGeneration) return;
    const row = list.querySelector<HTMLElement>(`[data-tag-id="${anchor.id}"]`);
    if (row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.offset;
  }, [state?.restoreSequence, viewport.bookmark]);
}
