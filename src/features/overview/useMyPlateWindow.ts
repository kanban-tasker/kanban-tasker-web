import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgendaQuery, AgendaTaskDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { agendaChecklistFor } from '../agenda/AgendaChecklistCoordinator';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type PlateViewport = BoardWindowBookmark & { inputVersion: number };
type Result = { key: object; state: BoardWindowState<AgendaTaskDto>; viewport: PlateViewport | null; beginning: boolean };

/** Display summaries are bounded; the app's complete editor/draft remains independently owned. */
export function useMyPlateWindow(api: KanbanApi, query: AgendaQuery, refreshKey: number,
  readViewport: () => PlateViewport | null, delay: number) {
  const key = useMemo(() => ({}), [api, query]);
  const owner = useRef(key);
  owner.current = key;
  const bookmark = useRef(readViewport);
  bookmark.current = readViewport;
  const controller = useRef<BoundedBoardWindow<AgendaTaskDto> | null>(null);
  const [result, setResult] = useState<Result>();
  const lastRefresh = useRef(refreshKey);
  const current = result?.key === key ? result : undefined;
  const ready = query.scope === 'all' || (query.workspaceId ?? 0) > 0;

  useEffect(() => {
    if (!ready) return;
    const window: BoundedBoardWindow<AgendaTaskDto> = new BoundedBoardWindow(
      (seek, signal) => api.getMyPlatePage(query, seek.cursor, signal, {
        anchorTaskId: seek.anchorId,
        beforeTaskId: seek.beforeId,
        collectionVersion: seek.cursor !== null || seek.anchorId !== undefined || seek.beforeId !== undefined
          ? window.snapshot().collectionVersion ?? undefined : undefined,
      }),
      () => bookmark.current(),
      (state, viewport, beginning) => {
        if (owner.current === key) setResult({ key, state, viewport: viewport as PlateViewport | null, beginning: Boolean(beginning) });
      }, 300, 50,
    );
    controller.current = window;
    const unbind = agendaChecklistFor(api).bindAgendaWindow(window);
    const timer = setTimeout(() => void window.refresh(), delay);
    return () => {
      clearTimeout(timer);
      unbind();
      window.dispose();
      if (controller.current === window) controller.current = null;
    };
  }, [api, delay, key, query, ready]);

  useEffect(() => {
    if (lastRefresh.current === refreshKey) return;
    lastRefresh.current = refreshKey;
    if (owner.current === key) void controller.current?.refresh();
  }, [refreshKey, key]);

  const navigate = (direction: 'forward' | 'backward' | 'beginning') => {
    const window = controller.current;
    if (!window || owner.current !== key) return Promise.resolve(false);
    const state = window.snapshot();
    if (direction === 'beginning' || state.refreshRequired) return window.beginning();
    if (state.error) return window.refresh();
    return direction === 'backward' ? window.loadPrevious() : window.loadMore();
  };

  return { state: current?.state ?? null, restoration: current, ready,
    more: () => navigate('forward'), previous: () => navigate('backward'), beginning: () => navigate('beginning') };
}
