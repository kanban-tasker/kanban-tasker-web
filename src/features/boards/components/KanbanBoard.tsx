import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DragDropProvider, DragOverlay, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/react';
import type { ColumnDto, MoveTaskRequestDto, TaskDto, TaskStepDto, TaskTagDto } from '../../../models/kanban';
import { TaskCardContent } from '../../../components/TaskCardContent';
import { KanbanColumn } from './KanbanColumn';
import { useBoardBackgroundWheel } from '../useBoardBackgroundWheel';
import type { BoardColumnPage } from '../useBoardTaskPages';
import type { RenderedColumnCard } from '../../../models/renderedColumns';
import {
  captureDragRectSnapshot,
  createClientMoveId,
  getDragData,
  isKeyboardDrag,
  isNoOpDrop,
  keepPreciseTarget,
  preferFinalDropTarget,
  readDragPoint,
  resolveDropTarget,
} from './kanbanBoardDrag';
import { findColumnForTask, groupCards, resolveMoveDestination, resolveMoveNeighbors } from './kanbanBoardOrder';
import type {
  ClientPoint,
  DragData,
  DragRectSnapshot,
  DragSession,
  GroupedCards,
  ResolvedDropTarget,
} from './kanbanBoardTypes';

type KanbanBoardProps = {
  precedingContinuation?: ReactNode;
  continuation?: ReactNode;
  feedbackReset?: number;
  columnPages?: Record<string, BoardColumnPage>;
  headerCountVersion?: string;
  onLoadMore?: (column: string) => void;
  onLoadPrevious?: (column: string) => void;
  preserveInputOrder?: boolean;
  cards: TaskDto[];
  columns: ColumnDto[];
  dragDisabled: boolean;
  dragDisabledReason?: string;
  isMovePending?: boolean;
  onMoveTask: (task: TaskDto, request: MoveTaskRequestDto) => void | Promise<void>;
  onAddTask?: (column: ColumnDto) => void;
  onEditColumn?: (column: ColumnDto) => void;
  onOpenTask: (task: TaskDto) => void;
  onStepToggle?: (task: TaskDto, step: TaskStepDto, isComplete: boolean, counts?: import('../BoardTaskPageCoordinator').ChecklistCountBasis) => void | Promise<TaskStepDto | void>;
  tagCatalog: TaskTagDto[];
};

const queuedPage: BoardColumnPage = {
  items: [], nextCursor: null, collectionVersion: null, totalCount: null, counts: null,
  loading: true, loaded: false, refreshRequired: false, error: null,
};

export function KanbanBoard({
  precedingContinuation,
  continuation,
  feedbackReset = 0,
  columnPages,
  headerCountVersion,
  onLoadMore,
  onLoadPrevious,
  preserveInputOrder = false,
  cards,
  columns,
  dragDisabled,
  dragDisabledReason,
  isMovePending = false,
  onMoveTask,
  onAddTask,
  onEditColumn,
  onOpenTask,
  onStepToggle,
  tagCatalog,
}: KanbanBoardProps) {
  const [collapsedColumns, setCollapsedColumns] = useState<Set<string>>(() => new Set());
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
  const [dragHeight, setDragHeight] = useState(0);
  const boardViewportRef = useBoardBackgroundWheel(activeTaskId !== null);
  const [dragTarget, setDragTarget] = useState<ResolvedDropTarget | null>(null);
  const [expandedStepTaskIds, setExpandedStepTaskIds] = useState<Set<number>>(() => new Set());
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [boundaryNotice, setBoundaryNotice] = useState('');
  const boundaryRecoverable = useRef(false);
  useEffect(() => {
    if (boundaryRecoverable.current) { setBoundaryNotice(''); boundaryRecoverable.current = false; }
  }, [feedbackReset]);
  const lastPointerPoint = useRef<ClientPoint | null>(null);
  const keyboardDragRef = useRef(false);
  const lastResolvedDropTarget = useRef<ResolvedDropTarget | null>(null);
  const dragRectSnapshot = useRef<DragRectSnapshot | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const activeTaskIdRef = useRef<number | null>(null);
  const dragDisabledRef = useRef(dragDisabled);
  const groupedCardsRef = useRef<GroupedCards>({});

  const groupedCards = useMemo(() => groupCards(cards, columns, preserveInputOrder), [cards, columns, preserveInputOrder]);
  const boardCardsSignature = useMemo(() => {
    return columns
      .map((column) => {
        const columnCards = groupedCards[column.columnName] ?? [];
        return `${column.columnName}:${columnCards.map((card) => card.id).join('|')}`;
      })
      .join('||');
  }, [columns, groupedCards]);

  useEffect(() => {
    activeTaskIdRef.current = activeTaskId;
  }, [activeTaskId]);

  useEffect(() => {
    dragDisabledRef.current = dragDisabled;
  }, [dragDisabled]);

  useEffect(() => {
    groupedCardsRef.current = groupedCards;
  }, [groupedCards]);

  useEffect(() => {
    setLayoutVersion((current) => current + 1);
  }, [boardCardsSignature]);

  useEffect(() => {
    setExpandedStepTaskIds((current) => {
      if (current.size === 0) {
        return current;
      }

      const taskIds = new Set(cards.map((card) => card.id));
      const next = new Set([...current].filter((taskId) => taskIds.has(taskId)));
      return next.size === current.size ? current : next;
    });
  }, [cards]);

  const toggleCardStepExpansion = useCallback((taskId: number) => {
    setExpandedStepTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
    setLayoutVersion((current) => current + 1);
  }, []);

  const clearDragState = useCallback(() => {
    activeTaskIdRef.current = null;
    dragSessionRef.current = null;
    lastPointerPoint.current = null;
    keyboardDragRef.current = false;
    lastResolvedDropTarget.current = null;
    dragRectSnapshot.current = null;
    setActiveTaskId(null);
    setDragHeight(0);
    setDragTarget(null);
    setLayoutVersion((current) => current + 1);
  }, []);

  useEffect(() => {
    const updatePointerPoint = (event: MouseEvent | PointerEvent) => {
      const point = { x: event.clientX, y: event.clientY };

      const session = dragSessionRef.current;
      const taskId = activeTaskIdRef.current;
      if (!session || !taskId || dragDisabledRef.current || keyboardDragRef.current) {
        return;
      }
      lastPointerPoint.current = point;

      const groups = groupedCardsRef.current;
      const sourceColumnName = findColumnForTask(groups, taskId);
      if (!sourceColumnName) {
        return;
      }

      const target = resolveDropTarget({
        columnName: sourceColumnName,
        taskId,
        type: 'card',
      }, null, point, groups, dragRectSnapshot.current);
      const resolvedTarget = keepPreciseTarget(lastResolvedDropTarget.current, target);
      if (resolvedTarget) {
        lastResolvedDropTarget.current = resolvedTarget;
      }
      if (dragSessionRef.current) {
        setDragTarget(resolvedTarget);
      }
    };

    window.addEventListener('pointermove', updatePointerPoint, { capture: true });
    window.addEventListener('mousemove', updatePointerPoint, { capture: true });
    return () => {
      window.removeEventListener('pointermove', updatePointerPoint, { capture: true });
      window.removeEventListener('mousemove', updatePointerPoint, { capture: true });
    };
  }, []);

  const activeTask = useMemo(() => cards.find((card) => card.id === activeTaskId) ?? null, [activeTaskId, cards]);

  const toggleColumn = useCallback((columnName: string) => {
    setCollapsedColumns((current) => {
      const next = new Set(current);
      if (next.has(columnName)) {
        next.delete(columnName);
      } else {
        next.add(columnName);
      }
      return next;
    });
  }, []);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    lastPointerPoint.current = null;
    keyboardDragRef.current = false;
    if (dragDisabledRef.current) {
      clearDragState();
      return;
    }

    const data = getDragData(event.operation.source?.data);
    if (data?.type !== 'card' || !data.taskId) {
      return;
    }

    const sourceColumnName = findColumnForTask(groupedCards, data.taskId);
    const sourceCards = sourceColumnName ? groupedCards[sourceColumnName] ?? [] : [];
    const sourceIndex = sourceCards.findIndex((card) => card.id === data.taskId);
    const sourceElement = document.querySelector<HTMLElement>(`[data-kanban-task-id="${data.taskId}"]`);
    if (!sourceColumnName || sourceIndex < 0 || !sourceElement) {
      clearDragState();
      return;
    }

    keyboardDragRef.current = isKeyboardDrag(event.operation);
    setDragHeight(Math.ceil(sourceElement.getBoundingClientRect().height));
    lastPointerPoint.current = readDragPoint(event.operation, event.nativeEvent);
    lastResolvedDropTarget.current = null;
    dragRectSnapshot.current = captureDragRectSnapshot(data.taskId);
    dragSessionRef.current = {
      sourceColumnName,
      sourceIndex,
      taskId: data.taskId,
    };
    activeTaskIdRef.current = data.taskId;
    setDragTarget({ columnName: sourceColumnName, type: 'card', taskId: data.taskId, index: sourceIndex, position: 'before' });
    setActiveTaskId(data.taskId);
  }, [clearDragState, groupedCards]);

  const handleDragMove = useCallback((event: DragMoveEvent) => {
    const session = dragSessionRef.current;
    if (!session || dragDisabledRef.current) return;

    const point = readDragPoint(event.operation, event.nativeEvent, lastPointerPoint.current);
    lastPointerPoint.current = point;
    const target = resolveDropTarget({ columnName: session.sourceColumnName, taskId: session.taskId, type: 'card' },
      getDragData(event.operation.target?.data), point, groupedCardsRef.current, dragRectSnapshot.current);
    const resolved = keepPreciseTarget(lastResolvedDropTarget.current, target);
    lastResolvedDropTarget.current = resolved;
    setDragTarget(resolved);
  }, []);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    if (dragDisabled) {
      return;
    }

    const session = dragSessionRef.current;
    const source = getDragData(event.operation.source?.data);
    const detectedTarget = getDragData(event.operation.target?.data);
    if (!session || !source?.taskId || source.type !== 'card') {
      return;
    }

    const point = readDragPoint(event.operation, undefined, lastPointerPoint.current);
    lastPointerPoint.current = point;
    const target = resolveDropTarget(source, detectedTarget, point, groupedCards, dragRectSnapshot.current);
    const resolvedTarget = keepPreciseTarget(lastResolvedDropTarget.current, target);
    if (resolvedTarget) {
      lastResolvedDropTarget.current = resolvedTarget;
    }
    if (dragSessionRef.current) {
      setDragTarget(resolvedTarget);
    }
  }, [dragDisabled, groupedCards]);

  const handleCardPointerMove = useCallback((target: DragData, _rect: DOMRect, _clientY: number) => {
    const session = dragSessionRef.current;
    if (!session || keyboardDragRef.current || !activeTaskId || session.taskId !== activeTaskId || !target.taskId || target.taskId === activeTaskId) {
      return;
    }

    const sourceColumnName = findColumnForTask(groupedCards, activeTaskId) ?? target.columnName;
    const resolvedTarget = resolveDropTarget({
      columnName: sourceColumnName,
      taskId: activeTaskId,
      type: 'card',
    }, target, lastPointerPoint.current, groupedCards, dragRectSnapshot.current);
    if (resolvedTarget) {
      lastResolvedDropTarget.current = resolvedTarget;
      setDragTarget(resolvedTarget);
    }
  }, [activeTaskId, groupedCards]);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    const source = getDragData(event.operation.source?.data);
    const detectedTarget = getDragData(event.operation.target?.data);
    const session = dragSessionRef.current;
    const point = readDragPoint(event.operation, event.nativeEvent, lastPointerPoint.current);
    lastPointerPoint.current = point;
    const snapshot = captureDragRectSnapshot(source?.taskId);
    const finalTarget = resolveDropTarget(source, detectedTarget, point, groupedCards, snapshot);
    const target = preferFinalDropTarget(lastResolvedDropTarget.current, finalTarget);
    clearDragState();

    if (event.canceled || dragDisabled || !session || !point || !source?.taskId || source.type !== 'card' || source.taskId !== session.taskId || !target) {
      return;
    }

    const destination = resolveMoveDestination(groupedCards, source.taskId, target);
    const movedTask = cards.find((card) => card.id === source.taskId);
    if (!destination || !movedTask || isNoOpDrop(session, destination, target, point, snapshot)) {
      return;
    }

    const neighbors = resolveMoveNeighbors(groupedCards, source.taskId, destination);
    const targetPage = columnPages?.[destination.columnName];
    const targetHasEarlierRows = targetPage?.isAnchoredWindow && !(targetPage.nextCursor === null
      && targetPage.totalCount === groupedCards[destination.columnName]?.length);
    if (columnPages && (!targetPage?.loaded || targetPage.loading || targetPage.refreshRequired || targetPage.error
      || (neighbors.beforeTaskId === null && targetPage.nextCursor !== null)
      || (neighbors.afterTaskId === null && targetHasEarlierRows))) {
      setBoundaryNotice('Load more cards or refresh the target column before moving to this position.');
      boundaryRecoverable.current = true;
      return;
    }
    setBoundaryNotice('');
    boundaryRecoverable.current = false;
    try {
      await onMoveTask(movedTask, {
        category: destination.columnName,
        beforeTaskId: neighbors.beforeTaskId,
        afterTaskId: neighbors.afterTaskId,
        clientMoveId: createClientMoveId(),
      });
    } catch (error) {
      const failure = error as { status?: number; code?: string };
      boundaryRecoverable.current = failure?.status === 409 || failure?.code === 'board_move_boundary';
      const message = failure?.status === 409 && failure.code === 'paging_collection_changed'
        ? 'The board changed, so this move was not saved. Review the cards and choose the position again.'
        : error instanceof Error ? error.message : 'This move could not be saved. Refresh the board and try again.';
      setBoundaryNotice(message);
    } finally {
      setLayoutVersion((current) => current + 1);
    }
  }, [cards, clearDragState, columnPages, dragDisabled, groupedCards, onMoveTask]);

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragMove={handleDragMove} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
      <div
        aria-busy={isMovePending}
        aria-label="Board columns"
        className={`kanban-board${isMovePending ? ' move-saving' : ''}`}
        data-testid="kanban-board"
        ref={boardViewportRef}
        role="region"
        tabIndex={0}
      >
        {boundaryNotice && <p className="kanban-column-page-notice" data-testid="board-move-feedback" role="status" style={{ position: 'absolute', bottom: 8, left: 8, zIndex: 2, maxWidth: 'min(480px, 90%)', background: 'var(--kt-board-bg)', padding: 8 }}>{boundaryNotice}</p>}
        {precedingContinuation}
        {columns.map((column) => {
          const columnCards = groupedCards[column.columnName] ?? [];
          const isCollapsed = collapsedColumns.has(column.columnName);
          const page = columnPages ? columnPages[column.columnName] ?? queuedPage : undefined;
          const summary = 'readKind' in column && column.readKind === 'summary' ? column as RenderedColumnCard : undefined;
          const acceptedHeaderTaskCount = headerCountVersion && page && !page.accessDenied && summary
            && (!page.collectionVersion || page.collectionVersion === headerCountVersion)
            && Number.isSafeInteger(summary.taskCount) && summary.taskCount >= 0 ? summary.taskCount : undefined;
          return (
            <KanbanColumn
              cards={columnCards}
              column={column}
              page={page}
              acceptedHeaderTaskCount={acceptedHeaderTaskCount}
              onLoadMore={() => onLoadMore?.(column.columnName)}
              onLoadPrevious={() => onLoadPrevious?.(column.columnName)}
              collapsed={isCollapsed}
              activeTaskId={activeTaskId}
              dragHeight={dragHeight}
              dragTarget={dragTarget?.columnName === column.columnName ? dragTarget : null}
              dragDisabled={dragDisabled}
              dragDisabledReason={dragDisabledReason}
              expandedStepTaskIds={expandedStepTaskIds}
              layoutVersion={layoutVersion}
              key={column.id}
              onAddTask={onAddTask}
              onEditColumn={onEditColumn}
              onOpenTask={onOpenTask}
              onCardPointerMove={handleCardPointerMove}
              onStepExpansionToggle={toggleCardStepExpansion}
              onStepToggle={onStepToggle}
              onToggle={() => toggleColumn(column.columnName)}
              tagCatalog={tagCatalog}
            />
          );
        })}
        {continuation}
      </div>
      <DragOverlay className="kanban-drag-overlay" dropAnimation={null}>
        {activeTask ? (
          <div className="kanban-card dragging-overlay">
            <TaskCardContent tagCatalog={tagCatalog} task={activeTask} />
          </div>
        ) : null}
      </DragOverlay>
    </DragDropProvider>
  );
}
