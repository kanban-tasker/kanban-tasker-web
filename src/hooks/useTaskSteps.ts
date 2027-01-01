import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskStepDto } from '../models/kanban';
import type { KanbanApi } from '../services/kanbanApi';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../features/shared/BoundedBoardWindow';
import type { ViewportAnchor } from '../features/shared/viewportAnchor';
import { agendaChecklistFor } from '../features/agenda/AgendaChecklistCoordinator';

export type StepViewport = BoardWindowBookmark & { inputVersion: number };
export type StepVerification = { hasAcceptedRow?: boolean; refreshed?: TaskStepDto };
export type ReadStepRecovery = () => {
  append?: { step: TaskStepDto; removed: () => void };
  verifications?: ReadonlyMap<number, StepVerification>;
};

function completeChecklist(page: BoardWindowState<TaskStepDto>) {
  return page.loaded && !page.loading && !page.error && !page.hasPrevious && !page.hasMore
    && page.totalCount === page.items.length;
}

/** Discovery is bounded; the drawer separately owns edits, pending adds and unknown acknowledgements. */
export function useTaskSteps(api: KanbanApi | null, taskId: number, workspaceId: number,
  enabled: boolean, onRows: (rows: TaskStepDto[]) => void) {
  const key = useMemo(() => ({}), [api, taskId, workspaceId, enabled]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [result, setResult] = useState<{ key: object; page: BoardWindowState<TaskStepDto>; restoration?: StepViewport }>();
  const controller = useRef<{ key: object; window: BoundedBoardWindow<TaskStepDto> } | null>(null);
  const viewport = useRef<((excludedId?: number) => StepViewport | null) | null>(null);
  const readRecovery = useRef<ReadStepRecovery | undefined>(undefined);
  const fallbackAnchor = useRef<ViewportAnchor | undefined>(undefined);
  const deletedId = useRef<number | undefined>(undefined);
  const completed = useRef<{ version: string; count: number } | undefined>(undefined);
  const bookmark = () => {
    const live = viewport.current?.(deletedId.current);
    const anchor = live?.id === deletedId.current ? fallbackAnchor.current : live ?? fallbackAnchor.current;
    return anchor ? { ...anchor, inputVersion: live?.inputVersion ?? 0,
      pinnedIds: live?.pinnedIds?.filter(id => id !== deletedId.current) } : null;
  };
  const readBookmark = useRef(bookmark);
  readBookmark.current = bookmark;

  useEffect(() => {
    setResult(undefined);
    onRows([]);
    fallbackAnchor.current = undefined;
    deletedId.current = undefined;
    completed.current = undefined;
    if (!api || !taskId || !workspaceId || !enabled) return;
    let active = true;
    let stagedRead: {
      version: string; count: number | null; total: number; revision: number; recovery?: ReturnType<ReadStepRecovery>['append'];
    } | undefined;
    const stagedRows = new Map<TaskStepDto, StepVerification>();
    let acceptedRevision = 0;
    let refreshIds: Set<number> | null = null, refreshTarget = 0;
    const reader = new BoundedBoardWindow<TaskStepDto>(async (seek, signal) => {
      const previous = reader.snapshot();
      const pending = readRecovery.current?.();
      const recovery = seek.cursor === null && seek.anchorId === undefined && seek.beforeId === undefined
        ? pending?.append : undefined;
      if (seek.cursor === null) {
        stagedRead = undefined;
        const refreshing = seek.beforeId === undefined
          && (seek.anchorId === undefined || seek.anchorId !== previous.items.at(-1)?.id);
        refreshIds = refreshing ? new Set<number>() : null;
        refreshTarget = Math.min(300, previous.items.length);
      }
      try {
        const page = await api.getStepPage(taskId, workspaceId, seek.cursor, signal, seek.anchorId, true, seek.beforeId, true);
        signal.throwIfAborted();
        if (currentKey.current !== key) throw new DOMException('Checklist owner changed.', 'AbortError');
        if (seek.cursor === null) {
          if (!Number.isSafeInteger(page.totalCount) || !Number.isSafeInteger(page.stepCounts?.completedCount)
            || page.totalCount! < 0 || page.stepCounts!.completedCount < 0 || page.stepCounts!.completedCount > page.totalCount!)
            throw new Error('Complete checklist counts are unavailable. Try again after the server update.');
          if (refreshIds) stagedRead = { version: page.collectionVersion, count: page.stepCounts!.completedCount,
            total: page.totalCount!, revision: reader.readRevision(), recovery };
        }
        if (refreshIds) {
          page.items.forEach(item => refreshIds!.add(item.id));
          if (!page.nextCursor || refreshIds.size >= refreshTarget) {
            const latest = readBookmark.current();
            const pins = latest ? [latest.id, ...(latest.pinnedIds ?? [])] : [];
            // A full read can prove that the appended step awaiting verification was
            // deleted elsewhere. Partial windows and other edits keep all their pins.
            const appended = stagedRead?.recovery?.step;
            const removed = appended && page.nextCursor === null && stagedRead?.total === refreshIds.size
              && readRecovery.current?.().append?.step === appended ? appended.id : undefined;
            if (pins.some(id => id !== removed && previous.items.some(item => item.id === id) && !refreshIds!.has(id)))
              throw new Error('The visible checklist changed. Your edits are preserved. Retry steps.');
          }
        }
        if (pending?.verifications) {
          for (const row of page.items) {
            const verification = pending.verifications.get(row.id);
            if (verification && row.taskId === taskId) stagedRows.set(row, verification);
          }
        }
        return page;
      } catch (error) {
        const failure = error as { status?: number; code?: string };
        if (failure.status === 404 && failure.code === 'paging_resource_not_found'
          && (seek.anchorId !== undefined || seek.beforeId !== undefined)) {
          try {
            await api.getStepPage(taskId, workspaceId, null, signal, undefined, true, undefined, true);
          }
          catch (proofError) {
            signal.throwIfAborted();
            if (currentKey.current !== key) throw new DOMException('Checklist owner changed.', 'AbortError');
            throw { status: 403, message: 'Checklist access could not be confirmed. Retry steps.', cause: proofError };
          }
        }
        throw error;
      }
    }, () => readBookmark.current(), (state, anchor) => {
      if (!active || currentKey.current !== key) return;
      // Match the exact objects admitted by the reader. A partial page proves
      // a returned row's state, never the absence of a different row.
      if (stagedRows.size && reader.readRevision() > acceptedRevision) {
        for (const row of state.items) {
          const verification = stagedRows.get(row);
          if (verification) {
            verification.hasAcceptedRow = true;
            verification.refreshed = row;
          }
        }
      }
      stagedRows.clear();
      acceptedRevision = reader.readRevision();
      const acceptedRead = !state.loading && !state.error && stagedRead?.version === state.collectionVersion
        && reader.readRevision() > stagedRead.revision ? stagedRead : undefined;
      if (state.accessDenied) {
        completed.current = undefined;
        stagedRead = undefined;
      } else if (acceptedRead) {
        const { version, count, recovery, total } = acceptedRead;
        if (count !== null) completed.current = { version, count };
        // A refresh may stop at the prior window size. Carry its recovery through
        // same-version continuations, without reapplying the first page's counts.
        const sameWindow = !state.hasPrevious && total === state.totalCount;
        if (recovery && sameWindow && completeChecklist(state) && !state.items.some(row => row.id === recovery.step.id))
          recovery.removed();
        stagedRead = recovery && sameWindow && state.hasMore
          ? { ...acceptedRead, count: null, revision: reader.readRevision() } : undefined;
      }
      const page = { ...state, stepCounts: completed.current ? { completedCount: completed.current.count } : null };
      // The immediately following read may batch with the receipt publication.
      // Keep its neighbor until the drawer has adopted the acknowledged removal.
      const preserveReceiptAnchor = state.loading && deletedId.current !== undefined;
      setResult(current => ({ key, page, restoration: anchor as StepViewport
        ?? (preserveReceiptAnchor && current?.key === key ? current.restoration : undefined) }));
      onRows(state.items);
      if (acceptedRead?.count != null) deletedId.current = undefined;
    }, 300, 50);
    controller.current = { key, window: reader };
    void reader.refresh();
    return () => {
      active = false;
      reader.dispose();
      if (controller.current?.key === key) controller.current = null;
    };
  }, [api, taskId, workspaceId, enabled, onRows, key]);

  const owned = () => controller.current?.key === currentKey.current ? controller.current.window : null;
  const refreshAndRead = useCallback(async (anchor?: ViewportAnchor, owner = owned()) => {
    if (!owner || owner !== owned()) return;
    const revision = owner.readRevision();
    fallbackAnchor.current = anchor;
    await owner.refresh();
    // A failed or skipped read can leave an older, apparently complete snapshot.
    if (owner !== owned() || owner.readRevision() <= revision) return;
    const page = owner.snapshot();
    if (completeChecklist(page)) return page.items;
  }, []);
  const refresh = useCallback(async (anchor?: ViewportAnchor, owner = owned()) => {
    await refreshAndRead(anchor, owner);
  }, [refreshAndRead]);
  const more = useCallback(async (anchor?: ViewportAnchor) => {
    const owner = owned();
    fallbackAnchor.current = anchor;
    if (owner?.snapshot().error || owner?.snapshot().refreshRequired) await refresh(anchor, owner);
    else await owner?.loadMore();
  }, [refresh]);
  const previous = useCallback(async () => {
    await owned()?.loadPrevious();
  }, []);
  const start = useCallback(async () => {
    fallbackAnchor.current = undefined;
    await owned()?.beginning();
  }, []);
  const bindViewport = useCallback((read: ((excludedId?: number) => StepViewport | null) | null, recovery?: ReadStepRecovery) => {
    viewport.current = read;
    readRecovery.current = recovery;
  }, []);
  const acknowledge = useCallback((step: TaskStepDto, removed = false, owner = owned(), anchor?: ViewportAnchor) => {
    if (!owner || owner !== owned()) return;
    const state = owner.snapshot(), old = state.items.find(item => item.id === step.id);
    if (!old) return;
    if (completed.current) completed.current = { ...completed.current,
      count: completed.current.count + (removed ? -Number(old.isComplete) : Number(step.isComplete) - Number(old.isComplete)) };
    if (removed) {
      deletedId.current = step.id;
      fallbackAnchor.current = anchor;
    }
    owner.updateRetainedItems(removed ? state.items.filter(item => item.id !== step.id)
      : state.items.map(item => item.id === step.id ? step : item),
    state.totalCount === null ? null : state.totalCount - Number(removed));
  }, []);
  useEffect(() => {
    const owner = owned();
    if (!api || !owner) return;
    return agendaChecklistFor(api).bindChecklist(workspaceId, taskId, () => owner.holdReads(),
      step => acknowledge(step, false, owner), () => { void refresh(undefined, owner); });
  }, [api, taskId, workspaceId, enabled, key, acknowledge, refresh]);
  return { page: result?.key === key ? result.page : null, restoration: result?.key === key ? result.restoration : undefined,
    refresh, refreshAfterSaveFailure: refreshAndRead, more, previous, start, bindViewport, acknowledge, capture: owned };
}
