import { useEffect, useMemo, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import { renderedColumnCard, type RenderedColumnSummary } from '../../models/renderedColumns';
import { BoundedBoardWindow, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type ColumnScrollAnchor = { columnId: number; offset: number; pinnedColumnIds?: number[] };
type State = BoardWindowState<RenderedColumnSummary> & { scrollRestore?: { sequence: string; columnId?: number; offset: number } };
export const boardColumnWindowLimit = 100;

/** Only the visible configured-column window is loaded. Task pages remain separately owned. */
export function useRenderedBoardColumns(api: KanbanApi | undefined, workspaceId: number | undefined,
  boardId: number, query: string, archive: 'active' | 'archived', sort: string, revision: number,
  readAnchor: () => ColumnScrollAnchor | null) {
  const queryKey = JSON.stringify([workspaceId, boardId, query, archive, sort]);
  const [state, setState] = useState<State | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [discovering, setDiscovering] = useState(Boolean(api));
  const [error, setError] = useState('');
  const [retryAt, setRetryAt] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const [completedRevision, setCompletedRevision] = useState<number | null>(null);
  const owner = useRef<{ api: KanbanApi; key: string; controller: BoundedBoardWindow<RenderedColumnSummary> } | null>(null);
  const previousRevision = useRef(revision);

  useEffect(() => {
    setState(null);
    setCompletedRevision(null);
    setEnabled(false);
    setError('');
    setRetryAt(undefined);
    setDiscovering(Boolean(api));
    if (!api || !workspaceId || !boardId) {
      owner.current = null;
      setDiscovering(false);
      return;
    }
    let active = true, sequence = 0;
    const capabilityRequest = new AbortController();
    const controller = new BoundedBoardWindow<RenderedColumnSummary>((request, signal) => api.getRenderedColumnsPage(workspaceId, boardId,
      { query, archive, sort, timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
        anchorColumnId: request.anchorId, beforeColumnId: request.beforeId }, request.cursor, signal),
    () => {
      const anchor = readAnchor();
      return anchor ? { id: anchor.columnId, offset: anchor.offset, pinnedIds: anchor.pinnedColumnIds } : null;
    }, (next, anchor, beginning) => {
      if (active) setState(previous => ({ ...next, scrollRestore: anchor || beginning
        ? { sequence: `${queryKey}:${++sequence}`, columnId: beginning ? next.items[0]?.id : anchor?.id,
          offset: beginning ? 0 : anchor!.offset } : previous?.scrollRestore }));
    }, boardColumnWindowLimit);
    owner.current = { api, key: queryKey, controller };
    const timer = window.setTimeout(() => {
      void api.supportsRenderedColumnPaging(capabilityRequest.signal).then(supported => {
        if (!active) return;
        setEnabled(supported);
        setDiscovering(false);
        if (supported) void controller.refresh();
      }).catch(exception => {
        if (!active) return;
        setEnabled(true);
        setDiscovering(false);
        setError(exception instanceof Error ? exception.message : 'Board column paging is unavailable.');
        const delay = (exception as { retryAfterMs?: number }).retryAfterMs;
        if (delay) setRetryAt(Date.now() + delay);
      });
    }, query ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      capabilityRequest.abort();
      controller.dispose();
    };
  }, [api, workspaceId, boardId, query, archive, sort, queryKey, readAnchor, attempt]);

  const captured = owner.current;
  const current = () => captured && owner.current === captured && captured.api === api && captured.key === queryKey ? captured : null;
  const owned = current() !== null;
  useEffect(() => {
    if (previousRevision.current === revision) return;
    previousRevision.current = revision;
    const target = current();
    if (target && enabled) void target.controller.refresh().then(() => {
      const page = target.controller.snapshot();
      if (owner.current === target && page.loaded && !page.loading && !page.error && !page.refreshRequired && !page.accessDenied)
        setCompletedRevision(revision);
    });
  }, [revision, owned, enabled]);
  const columns = useMemo(() => owned && enabled ? (state?.items ?? []).map(renderedColumnCard) : [], [owned, enabled, state]);
  const more = () => {
    const target = current();
    if (!target) return;
    if (error) {
      if (!retryAt || Date.now() >= retryAt) setAttempt(value => value + 1);
      return;
    }
    setError('');
    return state?.refreshRequired || state?.error ? target.controller.refresh() : target.controller.loadMore();
  };
  const previous = () => current()?.controller.loadPrevious();
  const beginning = () => current()?.controller.beginning();
  return { enabled: owned && enabled, discovering: api && workspaceId && boardId ? !owned || discovering : false, columns,
    state: owned ? state : null, completedRevision: owned ? completedRevision : null,
    error: owned ? error : '', retryAt: owned ? retryAt : undefined, more, previous, beginning };
}
