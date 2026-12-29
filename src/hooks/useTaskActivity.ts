import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskActivityEntryDto } from '../models/kanban';
import type { KanbanApi } from '../services/kanbanApi';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../features/shared/BoundedBoardWindow';
import type { ViewportAnchor } from '../features/shared/viewportAnchor';

export type ActivityViewport = BoardWindowBookmark & { inputVersion: number };

/** Read windows never own unsaved editor text or the outcome of an acknowledged mutation. */
export function useTaskActivity(
  api: KanbanApi | null,
  taskId: number,
  workspaceId: number,
  enabled: boolean,
  ownerSignal?: AbortSignal
) {
  const key = useMemo(() => ({}), [api, taskId, workspaceId, enabled, ownerSignal]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const controller = useRef<{
    key: object;
    window: BoundedBoardWindow<TaskActivityEntryDto>
  } | null>(null);
  const mutation = useRef<BoundedBoardWindow<TaskActivityEntryDto> | null>(null);
  const viewport = useRef<((excludedId?: number) => ActivityViewport | null) | null>(null);
  const fallback = useRef<ViewportAnchor | undefined>(undefined);
  const removedId = useRef<number | undefined>(undefined);
  const receiptBookmark = useRef<ActivityViewport | undefined>(undefined);
  const readVersion = useRef<string | undefined>(undefined);
  const receipts = useRef(new Map<number, TaskActivityEntryDto>());
  const [result, setResult] = useState<{
    key: object;
    page: BoardWindowState<TaskActivityEntryDto>;
    receipts: TaskActivityEntryDto[];
    restoration?: ActivityViewport
  }>();
  const readBookmark = useRef<() => ActivityViewport | null>(() => null);
  readBookmark.current = () => {
    const live = viewport.current?.(removedId.current);
    const anchor = live?.id === removedId.current ? fallback.current : live ?? fallback.current;
    if (removedId.current !== undefined && receiptBookmark.current
      && live?.inputVersion === receiptBookmark.current.inputVersion)
      return {
        ...receiptBookmark.current,
        pinnedIds: live.pinnedIds?.filter(id => id !== removedId.current)
      };
    return anchor ? {
      ...anchor,
      inputVersion: live?.inputVersion ?? 0,
      pinnedIds: live?.pinnedIds?.filter(id => id !== removedId.current)
    } : null;
  };

  useEffect(() => {
    setResult(undefined);
    receipts.current.clear();
    fallback.current = undefined;
    removedId.current = undefined;
    receiptBookmark.current = undefined;
    readVersion.current = undefined;
    if (!api || !taskId || !workspaceId || !enabled || ownerSignal?.aborted)
      return;
    let active = true;
    let refreshIds: Set<number> | null = null;
    let refreshTarget = 0;
    const owns = () => active && currentKey.current === key && !ownerSignal?.aborted;
    const window = new BoundedBoardWindow<TaskActivityEntryDto>(
      async (seek, signal) => {
        const previous = window.snapshot();
        if (seek.cursor === null) {
          const refreshing = seek.beforeId === undefined
            && (!previous.loaded || seek.anchorId !== previous.items.at(-1)?.id);
          refreshIds = refreshing ? new Set<number>() : null;
          refreshTarget = Math.min(300, previous.items.length);
        }
        try {
          const page = await api.getActivityPage(
            taskId, workspaceId, seek.cursor, signal, seek.anchorId, seek.beforeId, true
          );
          signal.throwIfAborted();
          if (!owns())
            throw new DOMException('Activity owner changed.', 'AbortError');
          if (refreshIds) {
            page.items.forEach(item => refreshIds!.add(item.id));
            if (!page.nextCursor || refreshIds.size >= refreshTarget) {
              const latest = readBookmark.current();
              const protectedIds = latest ? [latest.id, ...(latest.pinnedIds ?? [])] : [];
              if (protectedIds.some(id => previous.items.some(item => item.id === id) && !refreshIds!.has(id)))
                throw new Error('The visible activity changed. Your text is preserved. Retry activity.');
            }
          }
          readVersion.current = page.collectionVersion;
          return page;
        } catch (error) {
          const failure = error as { status?: number; code?: string };
          if (failure.status === 404 && failure.code === 'paging_resource_not_found'
            && (seek.anchorId !== undefined || seek.beforeId !== undefined)) {
            try {
              await api.getActivityPage(taskId, workspaceId, null, signal, undefined, undefined, true);
            } catch (proofError) {
              signal.throwIfAborted();
              if (!owns())
                throw new DOMException('Activity owner changed.', 'AbortError');
              throw {
                status: 403,
                message: 'Activity access could not be confirmed. Retry activity.',
                cause: proofError
              };
            }
          }
          throw error;
        }
      },
      () => readBookmark.current(),
      (page, anchor) => {
        if (!owns())
          return;
        const accepted = !page.loading && !page.error && !page.refreshRequired
          && readVersion.current === page.collectionVersion;
        if (page.accessDenied)
          receipts.current.clear();
        // These are confirmed durable acknowledgements, not unresolved write intents.
        else if (accepted)
          receipts.current.clear();
        setResult(previous => ({
          key,
          page,
          receipts: [...receipts.current.values()],
          restoration: anchor as ActivityViewport ?? (page.loading && removedId.current !== undefined
            && previous?.key === key ? previous.restoration : undefined)
        }));
        if (accepted || page.accessDenied) {
          removedId.current = undefined;
          receiptBookmark.current = undefined;
        }
      },
      300,
      50
    );
    controller.current = { key, window };
    const abort = () => {
      window.dispose();
      if (controller.current?.key === key)
        controller.current = null;
      if (currentKey.current === key)
        setResult(undefined);
      receipts.current.clear();
    };
    ownerSignal?.addEventListener('abort', abort, { once: true });
    void window.refresh();
    return () => {
      active = false;
      ownerSignal?.removeEventListener('abort', abort);
      window.dispose();
      if (controller.current?.key === key)
        controller.current = null;
    };
  }, [api, taskId, workspaceId, enabled, ownerSignal, key]);

  const owned = () => currentKey.current === key && controller.current?.key === key && !ownerSignal?.aborted
    ? controller.current.window : null;
  const admission = (owner = owned()) => {
    if (!owner || owner !== owned())
      return false;
    const page = owner.snapshot();
    return page.loaded && !page.loading && !page.error && !page.accessDenied && !page.refreshRequired
      && !(page.retryAt && page.retryAt > Date.now());
  };
  const refresh = useCallback(async (anchor?: ViewportAnchor, owner = owned()) => {
    if (!owner || owner !== owned())
      return;
    if (anchor)
      fallback.current = anchor;
    await owner.refresh();
  }, [key]);
  const more = useCallback(async (anchor?: ViewportAnchor) => {
    if (anchor)
      fallback.current = anchor;
    const owner = owned();
    if (owner?.snapshot().error || owner?.snapshot().refreshRequired)
      await owner.refresh();
    else
      await owner?.loadMore();
  }, [key]);
  const previous = useCallback(async () => {
    await owned()?.loadPrevious();
  }, [key]);
  const bindViewport = useCallback((read: ((excludedId?: number) => ActivityViewport | null) | null) => {
    viewport.current = read;
  }, []);
  const acknowledge = (
    entry: TaskActivityEntryDto,
    removed: boolean,
    owner = owned(),
    anchor?: ViewportAnchor
  ) => {
    if (!owner || owner !== owned())
      return;
    const page = owner.snapshot();
    const retained = page.items.some(item => item.id === entry.id);
    const known = retained || receipts.current.has(entry.id);
    if (removed) {
      receiptBookmark.current = viewport.current?.(entry.id) ?? (anchor ? { ...anchor, inputVersion: 0 } : undefined);
      removedId.current = entry.id;
      fallback.current = receiptBookmark.current ?? anchor;
      receipts.current.delete(entry.id);
    } else if (!retained)
      receipts.current.set(entry.id, entry);
    readVersion.current = undefined;
    owner.updateRetainedItems(
      removed ? page.items.filter(item => item.id !== entry.id)
        : page.items.map(item => item.id === entry.id ? entry : item),
      page.totalCount === null ? null
        : Math.max(0, page.totalCount + (removed ? -Number(known) : Number(!known)))
    );
  };
  const fail = (error: unknown, owner = owned()) => {
    if (owner && owner === owned())
      void owner.recordReadFailure(error);
  };
  const save = async (requestedTaskId: number, body: string, activityId?: number) => {
    const owner = owned();
    if (!api || requestedTaskId !== taskId || !admission(owner) || mutation.current === owner)
      throw new Error('Activity access is not ready. Your update is preserved. Retry activity.');
    mutation.current = owner;
    try {
      const current = () => admission(owner);
      const saved = activityId ? await api.updateActivity(taskId, activityId, body, workspaceId, current)
        : await api.addActivity(taskId, body, workspaceId, current);
      if (owner !== owned())
        return saved;
      if (!saved || saved.taskId !== taskId || !Number.isSafeInteger(saved.id) || saved.id <= 0
        || (activityId !== undefined && saved.id !== activityId) || saved.deletedAt != null
        || typeof saved.body !== 'string' || !Number.isFinite(Date.parse(saved.createdAt)))
        throw new Error('The saved activity could not be verified. Review activity before retrying.');
      acknowledge(saved, false, owner);
      void refresh(undefined, owner);
      return saved;
    } catch (error) {
      fail(error, owner);
      throw error;
    } finally {
      if (mutation.current === owner)
        mutation.current = null;
    }
  };
  const remove = async (entry: TaskActivityEntryDto, anchor?: ViewportAnchor) => {
    const owner = owned();
    if (!api || entry.taskId !== taskId || !entry.id || !admission(owner) || mutation.current === owner)
      throw new Error('Activity access is not ready. Retry activity before deleting an update.');
    mutation.current = owner;
    try {
      await api.deleteActivity(taskId, entry.id, workspaceId, () => admission(owner));
      if (owner !== owned())
        return;
      acknowledge(entry, true, owner, anchor);
      void refresh(anchor, owner);
    } catch (error) {
      fail(error, owner);
      throw error;
    } finally {
      if (mutation.current === owner)
        mutation.current = null;
    }
  };
  return {
    page: result?.key === key && !ownerSignal?.aborted ? result.page : null,
    receipts: result?.key === key && !ownerSignal?.aborted ? result.receipts : [],
    restoration: result?.key === key ? result.restoration : undefined,
    refresh,
    more,
    previous,
    bindViewport,
    save,
    remove,
    capture: owned
  };
}
