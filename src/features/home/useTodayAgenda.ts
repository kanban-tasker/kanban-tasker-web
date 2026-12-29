import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgendaQuery, AgendaTaskDto } from '../../models/kanban';
import type { TodayOverviewRead } from '../../models/agendaPaging';
import type { CollectionPage } from '../../models/paging';
import type { KanbanApi } from '../../services/kanbanApi';
import { agendaChecklistFor } from '../agenda/AgendaChecklistCoordinator';
import { toLocalOffsetIso } from '../../utils/localOffsetDate';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type TodaySection = 'due' | 'overdue';
export type TodayAnchor = BoardWindowBookmark & { inputVersion: number };
type Result = {
  key: object;
  read?: TodayOverviewRead;
  error?: string;
  loading: boolean;
  retryAt?: number;
  due?: BoardWindowState<AgendaTaskDto>;
  overdue?: BoardWindowState<AgendaTaskDto>;
  restorations?: Partial<Record<TodaySection, TodayAnchor>>;
};

export function useTodayAgenda(api: KanbanApi, allWorkspaces: boolean, workspaceId: number, refreshKey: number,
  readAnchor: (section: TodaySection) => TodayAnchor | null, enabled = true) {
  const civilDay = new Date().toDateString();
  const query = useMemo<AgendaQuery>(() => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    return { date: toLocalOffsetIso(day), scope: allWorkspaces ? 'all' : 'current', workspaceId };
  }, [allWorkspaces, workspaceId, civilDay]);
  const key = useMemo(() => ({}), [api, query, enabled]);
  const owner = useRef(key);
  owner.current = key;
  const bookmark = useRef(readAnchor);
  bookmark.current = readAnchor;
  const windows = useRef<Partial<Record<TodaySection, BoundedBoardWindow<AgendaTaskDto>>>>({});
  const startup = useRef<AbortController | null>(null);
  const summaryBindings = useRef<Array<() => void>>([]);
  const lastRefresh = useRef(refreshKey);
  const [result, setResult] = useState<Result>();
  const latest = useRef(result);
  latest.current = result;
  const ready = enabled && (allWorkspaces || workspaceId > 0);
  const current = result?.key === key ? result : undefined;

  const initialize = useCallback(async () => {
    if (latest.current?.key === key && latest.current.retryAt && Date.now() < latest.current.retryAt) return;
    startup.current?.abort();
    summaryBindings.current.splice(0).forEach(unbind => unbind());
    Object.values(windows.current).forEach(window => window?.dispose());
    windows.current = {};
    const cancellation = new AbortController();
    startup.current = cancellation;
    setResult({ key, loading: true });
    try {
      let overview: TodayOverviewRead;
      try {
        overview = await api.getTodayOverview(query, cancellation.signal);
      }
      catch (error) {
        if (!changed(error)) throw error;
        overview = await api.getTodayOverview(query, cancellation.signal);
      }
      if (cancellation.signal.aborted || owner.current !== key) return;
      setResult({ key, read: overview, loading: false });
      const makeWindow = (section: TodaySection) => {
        let firstRead = true;
        let acceptedOverview = overview;
        return new BoundedBoardWindow<AgendaTaskDto>(async (seek, signal) => {
          const ownedOverview = !firstRead && seek.cursor === null
            ? await api.getTodayOverview(query, signal) : acceptedOverview;
          firstRead = false;
          signal.throwIfAborted();
          let page: CollectionPage<AgendaTaskDto>;
          try {
            page = await api.getAgendaTasksPage(section === 'due' ? 'today-due' : 'today-overdue', query, seek.cursor, signal,
              { anchorTaskId: seek.anchorId, beforeTaskId: seek.beforeId });
          } catch (error) {
            if ((error as { status?: number }).status === 404 && (seek.anchorId !== undefined || seek.beforeId !== undefined)) {
              // A missing real row and revoked collection can have the same404. Only a
              // fresh authorized summary permits the kernel's bounded anchor recovery.
              try {
                await api.getTodayOverview(query, signal);
              }
              catch (proofError) {
                signal.throwIfAborted();
                if (owner.current !== key) throw new DOMException('Agenda owner changed.', 'AbortError');
                throw { status: 403, message: 'Agenda access could not be confirmed. Retry the agenda.', cause: proofError };
              }
            }
            throw error;
          }
          if (page.collectionVersion !== ownedOverview.summary.collectionVersion) throw { status: 409, code: 'paging_collection_changed' };
          if (seek.cursor === null && page.totalCount !== (section === 'due' ? ownedOverview.summary.dueTodayCount : ownedOverview.summary.overdueCount))
            throw new Error('Agenda counts did not match the owned summary.');
          acceptedOverview = ownedOverview;
          return page;
        }, () => bookmark.current(section), (state, value) => {
          if (owner.current !== key) return;
          if (state.accessDenied) {
            Object.values(windows.current).forEach(window => window?.dispose());
            windows.current = {};
          }
          const accepted = state.loaded && !state.loading && !state.error
            && state.collectionVersion === acceptedOverview.summary.collectionVersion;
          setResult(previous => {
            if (previous?.key !== key) return previous;
            if (state.accessDenied) return { key, loading: false, error: state.error ?? 'Agenda access is unavailable.' };
            return {
              ...previous,
              [section]: state,
              read: accepted ? acceptedOverview : previous.read,
              restorations: value
                ? { ...previous.restorations, [section]: value as TodayAnchor } : previous.restorations,
            };
          });
        }, 300, 50);
      };
      windows.current = { due: makeWindow('due'), overdue: makeWindow('overdue') };
      summaryBindings.current = Object.values(windows.current).map(window => agendaChecklistFor(api).bindAgendaWindow(window));
      await Promise.all(Object.values(windows.current).map(window => window?.refresh()));
    } catch (error) {
      if (!cancellation.signal.aborted && owner.current === key) {
        const failure = error as { status?: number; retryAfterMs?: number };
        setResult({
          key,
          loading: false,
          error: error instanceof Error ? error.message : 'Agenda could not load. Try again.',
          retryAt: failure.status === 429 ? Date.now() + Math.max(1000, failure.retryAfterMs ?? 60_000) : undefined,
        });
      }
    }
  }, [api, key, query]);
  useEffect(() => {
    if (ready) void initialize();
    return () => {
      startup.current?.abort();
      summaryBindings.current.splice(0).forEach(unbind => unbind());
      Object.values(windows.current).forEach(window => window?.dispose());
    };
  }, [initialize, ready]);
  useEffect(() => {
    if (lastRefresh.current === refreshKey) return;
    lastRefresh.current = refreshKey;
    if (owner.current === key && windows.current.due)
      void Promise.all(Object.values(windows.current).map(window => window?.refresh()));
  }, [refreshKey, key]);
  const more = (section: TodaySection, reverse = false) => {
    const window = windows.current[section];
    if (!window || owner.current !== key) return Promise.resolve();
    const state = window.snapshot();
    if (state.error || state.refreshRequired) return window.refresh();
    return reverse ? window.loadPrevious() : window.loadMore();
  };
  const summary = current?.read?.summary;
  const initialSectionsPending = Boolean(summary) && [current?.due, current?.overdue]
    .some(state => !state?.loaded && !state?.error);

  return {
    duePage: { state: current?.due ?? null, more: () => more('due'), previous: () => more('due', true) },
    overduePage: { state: current?.overdue ?? null, more: () => more('overdue'), previous: () => more('overdue', true) },
    restorations: current?.restorations,
    paged: Boolean(summary),
    loading: ready && (!current || current.loading || initialSectionsPending),
    error: current?.error,
    retry: () => void initialize(),
    dueToday: current?.due?.items ?? [],
    overdue: current?.overdue?.items ?? [],
    dueTodayCount: current?.due?.totalCount ?? summary?.dueTodayCount,
    overdueCount: current?.overdue?.totalCount ?? summary?.overdueCount,
    summary,
  };
}

function changed(error: unknown) {
  const failure = error as { status?: number; code?: string };
  return failure.status === 409 && failure.code === 'paging_collection_changed';
}
