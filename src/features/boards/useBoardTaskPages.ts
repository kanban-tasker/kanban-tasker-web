import { useEffect, useMemo, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import type { ColumnDto, MoveTaskRequestDto, MoveTaskResultDto, TaskStepDto } from '../../models/kanban';
import { taskSummaryCard, type TaskCardSummary, type TaskSummaryDto } from '../../models/collectionSummaries';
import type { CollectionPageState } from '../shared/pagedCollection';
import { BoardTaskPageCoordinator, type BoardTaskHeaderProof, type ChecklistCountBasis } from './BoardTaskPageCoordinator';

export type BoardScrollAnchor = { taskId: number; offset: number; pinnedTaskIds?: number[] };
export type BoardColumnPage = CollectionPageState<TaskSummaryDto> & {
  hasPrevious?: boolean;
  hasMore?: boolean;
  scrollRestore?: { sequence: string; offset: number; taskId?: number; index?: number };
};

/** Query replacement cancels old windows; discovering more columns preserves existing ones. */
export function useBoardTaskPages(api: KanbanApi | undefined, workspaceId: number | undefined,
  boardId: number, columns: ColumnDto[], query: string, archive: 'active' | 'archived', sort: string,
  revision: number, readAnchor: (column: string) => BoardScrollAnchor | null,
  readVisibleColumns?: () => number[], headerProof?: BoardTaskHeaderProof, readProtectedColumns?: () => string[]) {
  const [enabled, setEnabled] = useState(false);
  const [discovering, setDiscovering] = useState(Boolean(api));
  const [error, setError] = useState('');
  const [retryAt, setRetryAt] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const [pages, setPages] = useState<Record<string, BoardColumnPage>>({});
  const [completedRevision, setCompletedRevision] = useState<number | null>(null);
  const queryKey = JSON.stringify([workspaceId, boardId, query, archive, sort]);
  const columnsKey = JSON.stringify(columns);
  const previousRevision = useRef(revision);
  const owner = useRef<{ api: KanbanApi; queryKey: string; coordinator: BoardTaskPageCoordinator } | null>(null);
  useEffect(() => {
    let active = true;
    setPages({});
    setCompletedRevision(null);
    setError('');
    setRetryAt(undefined);
    setDiscovering(Boolean(api));
    setEnabled(false);
    if (!api || !workspaceId || !boardId) {
      owner.current = null;
      setDiscovering(false);
      return;
    }
    const coordinator = new BoardTaskPageCoordinator(api, { workspaceId, boardId, query, archive, sort },
      queryKey, readAnchor, next => { if (active) setPages(next); }, readVisibleColumns, readProtectedColumns);
    owner.current = { api, queryKey, coordinator };
    const timer = window.setTimeout(() => {
      void api.supportsTaskPaging().then(supported => {
        if (!active) return;
        setEnabled(supported);
        setDiscovering(false);
        if (supported) coordinator.start();
      }).catch(exception => {
        if (!active) return;
        setEnabled(true);
        setDiscovering(false);
        setError(exception instanceof Error ? exception.message : 'Task paging is unavailable.');
        const delay = (exception as { retryAfterMs?: number }).retryAfterMs;
        if (delay) setRetryAt(Date.now() + delay);
      });
    }, query ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      coordinator.dispose();
    };
  }, [api, workspaceId, boardId, query, archive, sort, queryKey, readAnchor, readVisibleColumns, readProtectedColumns, attempt]);

  useEffect(() => {
    if (owner.current?.api === api && owner.current?.queryKey === queryKey) {
      owner.current.coordinator.configure(JSON.parse(columnsKey), headerProof);
    }
  }, [api, queryKey, columnsKey, headerProof?.version, headerProof?.observation, attempt]);

  useEffect(() => {
    if (previousRevision.current === revision) return;
    previousRevision.current = revision;
    const capturedOwner = owner.current;
    if (capturedOwner && capturedOwner.api === api && capturedOwner.queryKey === queryKey) {
      void capturedOwner.coordinator.refreshRetained().then(() => {
        if (owner.current === capturedOwner && capturedOwner.coordinator.hasSuccessfulPages()) setCompletedRevision(revision);
      });
    }
  }, [api, queryKey, revision]);

  useEffect(() => {
    const capturedOwner = owner.current;
    if (capturedOwner && capturedOwner.api === api && capturedOwner.queryKey === queryKey)
      void capturedOwner.coordinator.recoverMixedRevisionConflicts();
  }, [api, queryKey, pages]);

  const presentation = useMemo(() => {
    // Keep one known row and explicitly flag disagreement; retained windows are not authority for another write.
    const rows = Object.values(pages).flatMap(page => page.items);
    const counts = new Map<number, number>();
    rows.forEach(row => counts.set(row.id, (counts.get(row.id) ?? 0) + 1));

    const unique = new Map<number, TaskCardSummary>();
    rows.forEach(row => {
      if (!unique.has(row.id)) unique.set(row.id, taskSummaryCard(row));
    });
    return { cards: [...unique.values()], conflictingIds: [...counts].filter(([, count]) => count > 1).map(([id]) => id) };
  }, [pages]);
  const captured = owner.current;
  const current = () => captured && owner.current === captured && captured.api === api && captured.queryKey === queryKey ? captured.coordinator : null;
  const owned = current() !== null;
  return { enabled: owned && enabled, discovering: api && workspaceId && boardId ? !owned || discovering : false,
    error: owned ? error : '', retryAt: owned ? retryAt : undefined, ownerToken: owned ? captured?.coordinator : null,
    completedRevision: owned ? completedRevision : null,
    admitViewport: () => current()?.admitViewport(),
    retry: () => { if (current() && (!retryAt || Date.now() >= retryAt)) setAttempt(value => value + 1); },
    isCurrent: () => current() !== null,
    pages: owned ? pages : {}, cards: owned ? presentation.cards : [], conflictingIds: owned ? presentation.conflictingIds : [],
    refresh: (names?: string[]) => current()?.refresh(names), more: (column: string) => current()?.more(column),
    previous: (column: string) => current()?.previous(column),
    pin: (taskId: number, columns?: string[]) => current()?.pin(taskId, columns),
    unpin: (taskId: number) => {
      const coordinator = current();
      coordinator?.unpin(taskId);
      void coordinator?.recoverMixedRevisionConflicts();
    },
    prepareMove: (column: string, request?: MoveTaskRequestDto) => current()?.prepareMove(column, request),
    reconcileMove: (source: string, target: string) => current()?.reconcileMove(source, target),
    beginStep: (previous: TaskStepDto, counts?: ChecklistCountBasis) => current()?.beginStep(previous, counts),
    acknowledgeMove: (taskId: number, request: MoveTaskRequestDto, result: MoveTaskResultDto) => current()?.acknowledgeMove(taskId, request, result) ?? false,
    beginning: (column: string) => current()?.beginning(column) };
}
