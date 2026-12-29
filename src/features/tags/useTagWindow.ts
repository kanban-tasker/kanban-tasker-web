import { useEffect, useMemo, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import type { TaskTagDto } from '../../models/kanban';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../shared/BoundedBoardWindow';
import { useTagAuthorityRetirement } from './TagColors';

export type TagWindowState = BoardWindowState<TaskTagDto> & { restore?: BoardWindowBookmark; restoreSequence: number };

/** Each open tag discovery surface owns one query; selected/edit scalars are not pinned catalog rows. */
export function useTagWindow(api: KanbanApi | undefined, workspaceId: number, query: string, enabled: boolean,
  bookmark: () => BoardWindowBookmark | null, revision = 0) {
  const key = useMemo(() => ({}), [api, workspaceId, query, enabled]);
  const owner = useRef(key);
  owner.current = key;
  const readBookmark = useRef(bookmark);
  readBookmark.current = bookmark;
  const controller = useRef<{ key: object; window: BoundedBoardWindow<TaskTagDto> } | null>(null);
  const [result, setResult] = useState<{ key: object; state: TagWindowState }>();
  const [attempt, setAttempt] = useState(0);
  const revisionRef = useRef(revision);
  const retireAuthority = useTagAuthorityRetirement();
  const retireAuthorityRef = useRef(retireAuthority);
  retireAuthorityRef.current = retireAuthority;
  const state = result?.key === key ? result.state : null;

  useEffect(() => {
    if (!api || workspaceId <= 0 || !enabled) return;
    // A replacement owner already schedules its initial read. Consume the
    // current revision so recovery cannot also refresh it before that timer.
    revisionRef.current = revision;
    let active = true, ambiguousMissingAnchor = false, sequence = 0;
    const startup = new AbortController();
    const window = new BoundedBoardWindow<TaskTagDto>(async (request, signal) => {
      try {
        const page = await api.getTagsPage(workspaceId, query, request.cursor, signal,
          { anchorTagId: request.anchorId, beforeTagId: request.beforeId });
        if (page.items.some(tag => tag.workspaceId !== workspaceId)) throw new Error('Tags did not match this workspace.');
        ambiguousMissingAnchor = false;
        return page;
      } catch (error) {
        const failure = error as { status?: number; code?: string };
        if ((request.anchorId !== undefined || request.beforeId !== undefined) && failure.status === 404
          && failure.code === 'paging_resource_not_found') ambiguousMissingAnchor = true;
        throw error;
      }
    }, () => readBookmark.current(), (next, anchor) => {
      if (!active || owner.current !== key) return;
      const unconfirmed = ambiguousMissingAnchor && Boolean(next.error) && !next.loading;
      setResult({ key, state: { ...next, ...(unconfirmed ? { items: [], loaded: false, accessDenied: true, totalCount: null,
        nextCursor: null, hasMore: false, hasPrevious: false } : {}), restore: anchor ?? undefined, restoreSequence: ++sequence } });
      if (unconfirmed || next.accessDenied) {
        retireAuthorityRef.current(workspaceId, next.retryAt);
        window.dispose();
      }
    }, 300, 50);
    controller.current = { key, window };
    const timer = globalThis.setTimeout(() => {
      void api.supportsTagPaging(startup.signal).then(supported => {
        if (!supported) throw new Error('This server does not support the required reversible tag catalog contract.');
        if (active && owner.current === key) return window.refresh();
      }).catch(error => {
        if (active && owner.current === key) void window.recordReadFailure(error);
      });
    }, query ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
      startup.abort();
      window.dispose();
    };
  }, [api, workspaceId, query, enabled, key, attempt]);

  useEffect(() => {
    if (revisionRef.current === revision) return;
    revisionRef.current = revision;
    if (controller.current?.key === key) void controller.current.window.refresh();
  }, [revision, key]);

  const current = () => controller.current?.key === key ? controller.current.window : null;
  const retry = () => {
    if (state?.retryAt && Date.now() < state.retryAt) return;
    if (state?.accessDenied || !state?.loaded) {
      setAttempt(value => value + 1);
      return;
    }
    return current()?.refresh();
  };
  const more = () => state?.error || state?.refreshRequired ? retry() : current()?.loadMore();
  return {
    state,
    more,
    previous: () => current()?.loadPrevious(),
    retry,
  };
}
