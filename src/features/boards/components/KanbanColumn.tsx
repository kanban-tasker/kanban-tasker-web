import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { defaultCollisionDetection } from '@dnd-kit/collision';
import { useDroppable } from '@dnd-kit/react';
import { defaultRangeExtractor, elementScroll, observeElementOffset, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import type { ColumnDto, TaskDto, TaskStepDto, TaskTagDto } from '../../../models/kanban';
import { KanbanCard } from './KanbanCard';
import { previewRowOffset, projectedRenderRange, unprojectedCardRect } from './kanbanDragPreview';
import type { BoardColumnPage } from '../useBoardTaskPages';
import { isTaskCardSummary } from '../../../models/collectionSummaries';
import { ScrollContinuation } from '../../shared/ScrollContinuation';
import {
  columnId,
  kanbanCardEstimatedHeight,
  kanbanCardRowGap,
  type DragData,
  type ResolvedDropTarget,
} from './kanbanBoardTypes';

type KanbanColumnProps = {
  page?: BoardColumnPage;
  acceptedHeaderTaskCount?: number;
  onLoadMore?: () => void;
  onLoadPrevious?: () => void;
  activeTaskId: number | null;
  dragHeight: number;
  cards: TaskDto[];
  collapsed: boolean;
  column: ColumnDto;
  dragTarget: ResolvedDropTarget | null;
  dragDisabled: boolean;
  dragDisabledReason?: string;
  expandedStepTaskIds: Set<number>;
  layoutVersion: number;
  onAddTask?: (column: ColumnDto) => void;
  onEditColumn?: (column: ColumnDto) => void;
  onOpenTask: (task: TaskDto) => void;
  onCardPointerMove: (target: DragData, rect: DOMRect, clientY: number) => void;
  onStepExpansionToggle: (taskId: number) => void;
  onStepToggle?: (task: TaskDto, step: TaskStepDto, isComplete: boolean, counts?: import('../BoardTaskPageCoordinator').ChecklistCountBasis) => void | Promise<TaskStepDto | void>;
  onToggle: () => void;
  tagCatalog: TaskTagDto[];
};

type SeekPhase = 'measure' | 'land' | 'releaseMeasure' | 'releaseLand' | 'done' | 'retired';
type SeekBookmark = { taskId: number; offset: number; ids: number[] };
type SeekCommit = { key: string; phase: SeekPhase; indices?: number[]; bookmark?: SeekBookmark };

export function KanbanColumn({
  page,
  acceptedHeaderTaskCount,
  onLoadMore,
  onLoadPrevious,
  activeTaskId,
  dragHeight,
  cards,
  collapsed,
  column,
  dragDisabled,
  dragDisabledReason,
  dragTarget,
  expandedStepTaskIds,
  layoutVersion,
  onAddTask,
  onCardPointerMove,
  onEditColumn,
  onOpenTask,
  onStepExpansionToggle,
  onStepToggle,
  onToggle,
  tagCatalog,
}: KanbanColumnProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const restorationOwner = useRef<{
    key: string;
    signature: string;
    scroller: HTMLDivElement;
    programmaticDelta: number;
    interrupted: boolean;
    finish: () => void;
  } | null>(null);
  const offsetObservation = useRef<((offset: number, isScrolling: boolean) => void) | null>(null);
  const [seekCommit, setSeekCommit] = useState<SeekCommit | null>(null);
  const measuredSizes = useRef(new Map<number, number>());
  const resizeAdjustment = useRef(0);
  const previousIds = useRef<number[]>([]);
  const cardsSignature = useMemo(() => cards.map((card) => card.id).join('|'), [cards]);
  const cardContentSignature = useMemo(() => cards.map((card) => cardContentSignaturePart(card, expandedStepTaskIds.has(card.id))).join('|'), [cards, expandedStepTaskIds]);
  const restoreSequence = page?.scrollRestore?.sequence;
  const restoreOffset = page?.scrollRestore?.offset ?? 0;
  const restoreTaskId = page?.scrollRestore?.taskId;
  const seekKey = restoreSequence && restoreTaskId !== undefined ? `${restoreSequence}:${restoreTaskId}` : null;
  const seekPhase = seekCommit?.key === seekKey ? seekCommit.phase : 'measure';
  const admitTarget = Boolean(seekKey && !collapsed && (seekPhase === 'measure' || seekPhase === 'land'));
  let targetAdmitted = false;
  let admittedBookmark: SeekBookmark | undefined;
  const { isDropTarget, ref } = useDroppable<DragData>({
    accept: 'card',
    collisionDetector: defaultCollisionDetection,
    collisionPriority: cards.length === 0 ? 4 : 1,
    data: { columnName: column.columnName, type: 'column' },
    id: columnId(column.columnName),
  });

  const sourceIndex = cards.findIndex(card => card.id === activeTaskId);
  const previewExtent = dragHeight > 0 ? dragHeight + kanbanCardRowGap : 0;
  const previewIndex = dragTarget?.index ?? null;
  const previewActive = activeTaskId !== null && previewExtent > 0;
  const virtualizer = useVirtualizer({
    observeElementOffset: (instance, callback) => {
      const observe = (offset: number, isScrolling: boolean) => {
        resizeAdjustment.current = 0;
        callback(offset, isScrolling);
      };
      offsetObservation.current = observe;
      const cleanup = observeElementOffset(instance, observe);
      return () => {
        cleanup?.();
        if (offsetObservation.current === observe) offsetObservation.current = null;
      };
    },
    scrollToFn: (offset, options, instance) => {
      const scroller = instance.scrollElement;
      const owner = restorationOwner.current;
      const before = scroller?.scrollTop;
      if (scroller && options.adjustments !== undefined) {
        // The browser may advance a native gesture between offset observations.
        // Apply only the new size delta to its live position, not the stale base.
        const delta = options.adjustments - resizeAdjustment.current;
        resizeAdjustment.current = options.adjustments;
        elementScroll(scroller.scrollTop + delta, { ...options, adjustments: undefined }, instance);
      } else {
        elementScroll(offset, options, instance);
      }
      // Count actual applied movement, including clamping and size compensation,
      // so a provisional handoff does not mistake it for native user movement.
      if (owner && restorationOwner.current === owner && owner.scroller === scroller && before !== undefined) {
        owner.programmaticDelta += scroller.scrollTop - before;
      }
    },
    count: cards.length,
    estimateSize: () => kanbanCardEstimatedHeight,
    gap: kanbanCardRowGap,
    getItemKey: (index) => cards[index]?.id ?? index,
    getScrollElement: () => scrollRef.current,
    rangeExtractor: (range) => {
      if (seekPhase === 'releaseLand' && seekCommit?.key === seekKey && seekCommit.indices) return seekCommit.indices;
      if (!admitTarget || restoreTaskId === undefined) {
        const base = defaultRangeExtractor(range);
        return previewActive ? projectedRenderRange(base,
          cards.map((card, index) => index === sourceIndex ? dragHeight : measuredSizes.current.get(card.id) ?? kanbanCardEstimatedHeight),
          scrollRef.current?.scrollTop ?? 0, scrollRef.current?.clientHeight ?? 0,
          sourceIndex, previewIndex, previewExtent, kanbanCardRowGap) : base;
      }
      const scroller = scrollRef.current;
      const focusedElement = scroller?.ownerDocument.activeElement;
      const focusedId = focusedElement && scroller?.contains(focusedElement)
        ? Number(focusedElement.closest<HTMLElement>('[data-kanban-task-id]')?.dataset.kanbanTaskId)
        : null;
      const retainedBookmark = seekCommit?.key === seekKey ? seekCommit.bookmark : undefined;
      let admitted = retainedBookmark
        ? projectSeekIds(cards, retainedBookmark.ids)
        : targetSeekRange(cards, restoreTaskId, activeTaskId, focusedId, range);
      admittedBookmark = retainedBookmark;
      if (!admitted && !retainedBookmark && scroller) {
        admittedBookmark = preserveRenderedBookmark(scroller, cards, activeTaskId, focusedId);
        if (admittedBookmark) admitted = projectSeekIds(cards, admittedBookmark.ids);
      }
      targetAdmitted = admitted !== null;
      return admitted ?? defaultRangeExtractor(range);
    },
    measureElement: (element) => {
      const size = Math.ceil(element.getBoundingClientRect().height);
      const id = Number(element.querySelector<HTMLElement>('[data-kanban-task-id]')?.dataset.kanbanTaskId);
      if (id > 0) measuredSizes.current.set(id, size);
      return size;
    },
    overscan: 8,
    useAnimationFrameWithResizeObserver: true,
  });
  useLayoutEffect(() => {
    // The default virtualizer policy skips size compensation during backward
    // input. Newly measured rows above our bounded viewport must still retain
    // the visible card; compare with the live offset after native movement.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
      Boolean(instance.scrollElement && item.end <= instance.scrollElement.scrollTop);

    return () => {
      virtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
    };
  }, [virtualizer]);
  const virtualItems = virtualizer.getVirtualItems();
  const previewSizeDelta = previewActive
    ? (previewIndex !== null ? previewExtent : 0) - (sourceIndex >= 0 ? previewExtent : 0) : 0;
  const virtualWindowOffset = virtualItems[0]?.start ?? 0;
  const totalCount = page ? page.totalCount ?? acceptedHeaderTaskCount ?? null : cards.length;
  const displayedCount = totalCount ?? '—';
  const itemCountLabel = totalCount === null ? 'Item count unavailable' : `${totalCount} item${totalCount === 1 ? '' : 's'}`;
  useLayoutEffect(() => {
    const ids = new Set(cards.map(card => card.id));
    const evicted = previousIds.current.some(id => !ids.has(id));
    previousIds.current = [...ids];
    if (!evicted) return;
    for (const id of measuredSizes.current.keys()) if (!ids.has(id)) measuredSizes.current.delete(id);
    // The virtualizer retains measurements by task key. Reset only on actual data eviction,
    // then restore known surviving sizes before viewport restoration, not on every render/scroll.
    virtualizer.measure();
    virtualizer.getTotalSize();
    cards.forEach((card, index) => {
      const size = measuredSizes.current.get(card.id);
      if (size !== undefined) virtualizer.resizeItem(index, size);
    });
    // resizeItem invalidates positions lazily; scrollToIndex reads the cached positions.
    virtualizer.getTotalSize();
  }, [cardsSignature, virtualizer]);
  useLayoutEffect(() => {
    if (!seekKey || collapsed || !scrollRef.current || restoreTaskId === undefined) return;
    if (seekPhase === 'done' || seekPhase === 'retired') return;
    if (!cards.some(card => card.id === restoreTaskId)) {
      setSeekCommit({ key: seekKey, phase: 'retired' });
      return;
    }
    const scroller = scrollRef.current;
    const gestures = ['wheel', 'pointerdown', 'touchstart', 'keydown', 'focusin'];
    const detachGestures = () => gestures.forEach(event => scroller.removeEventListener(event, interrupt));
    const stop = () => {
      detachGestures();
      if (restorationOwner.current === owner) restorationOwner.current = null;
    };
    const interrupt = () => {
      if (restorationOwner.current !== owner) return;
      owner.interrupted = true;
      // No deferred index seek exists to reclaim the user's next movement.
      setSeekCommit({ key: seekKey, phase: 'retired' });
      stop();
    };
    const owner: NonNullable<typeof restorationOwner.current> = {
      key: seekKey, signature: cardsSignature, scroller, programmaticDelta: 0, interrupted: false, finish: stop,
    };
    restorationOwner.current = owner;
    gestures.forEach(event => scroller.addEventListener(event, interrupt, { passive: true }));
    return stop;
  }, [seekKey, collapsed]);

  const virtualRangeSignature = virtualItems.map((item) => `${item.index}:${cards[item.index]?.id ?? 'empty'}`).join('|');
  useLayoutEffect(() => {
    const owner = restorationOwner.current;
    if (!seekKey || !owner || owner.key !== seekKey || owner.interrupted) return;
    if (seekPhase === 'done' || seekPhase === 'retired') return;
    const scroller = scrollRef.current;
    const retire = () => {
      owner.finish();
      setSeekCommit({ key: seekKey, phase: 'retired' });
    };
    if (scroller !== owner.scroller || owner.signature !== cardsSignature || restoreTaskId === undefined) {
      retire();
      return;
    }
    if (seekPhase === 'measure' || seekPhase === 'releaseMeasure') {
      // Only the admitted contiguous viewport is mounted: never stage a hidden
      // prepend prefix (expanded cards can start checklist reads on mount).
      scroller.querySelectorAll<HTMLElement>('.kanban-virtual-row').forEach(row => {
        const index = Number(row.dataset.index);
        const card = cards[index];
        const id = Number(row.querySelector<HTMLElement>('[data-kanban-task-id]')?.dataset.kanbanTaskId);
        if (!card || card.id !== id) return;
        const size = Math.ceil(row.getBoundingClientRect().height);
        measuredSizes.current.set(id, size);
        virtualizer.resizeItem(index, size);
      });
      virtualizer.getTotalSize();
      // React commits layout-effect updates before paint. Land only after that
      // commit applies the measured transform, not against a provisional range.
      setSeekCommit({
        key: seekKey,
        phase: seekPhase === 'measure' ? 'land' : 'releaseLand',
        // Keep the ordinary release interval stable for its measured landing;
        // otherwise a changed range could mount new unknown prefix heights.
        indices: seekPhase === 'releaseMeasure' ? virtualItems.map(item => item.index) : undefined,
        bookmark: admittedBookmark ?? seekCommit?.bookmark,
      });
      return;
    }
    const bookmark = seekCommit?.key === seekKey ? seekCommit.bookmark : undefined;
    const targetId = bookmark?.taskId ?? restoreTaskId;
    const targetOffset = bookmark?.offset ?? restoreOffset;
    const row = scroller.querySelector<HTMLElement>(`[data-kanban-task-id="${targetId}"]`);
    if (!row || (seekPhase === 'land' && !targetAdmitted)) {
      retire();
      return;
    }
    const delta = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - targetOffset;
    if (delta !== 0) virtualizer.scrollToOffset(scroller.scrollTop + delta, { behavior: 'auto' });
    // Publish the real applied offset through the public observer contract so
    // ordinary range admission cannot briefly fall back to the pre-seek range.
    offsetObservation.current?.(scroller.scrollTop, false);
    if (seekPhase === 'land') {
      setSeekCommit({ key: seekKey, phase: 'releaseMeasure', bookmark });
    } else {
      owner.finish();
      setSeekCommit({ key: seekKey, phase: 'done', bookmark });
    }
  }, [seekKey, seekPhase, restoreOffset, restoreTaskId, virtualRangeSignature, cardsSignature, targetAdmitted, virtualizer]);

  // Re-measure the rows that are actually rendered, updating their cached heights in place.
  // An unconditional virtualizer.measure() would clear cached heights back to the estimate; mounted rows are not
  // re-measured afterwards (and the library skips measuring while scrolling), which inflated the
  // scroll height and blanked the viewport during scroll.
  const remeasureRenderedRows = () => {
    scrollRef.current?.querySelectorAll<HTMLElement>('.kanban-virtual-row').forEach((row) => {
      virtualizer.measureElement(row);
    });
  };

  useLayoutEffect(() => {
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      remeasureRenderedRows();
      secondFrame = window.requestAnimationFrame(remeasureRenderedRows);
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [cardContentSignature, cardsSignature, layoutVersion, virtualizer]);

  useLayoutEffect(() => {
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      remeasureRenderedRows();
      secondFrame = window.requestAnimationFrame(remeasureRenderedRows);
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [virtualRangeSignature, virtualizer]);

  if (collapsed) {
    return (
      <section className="kanban-column collapsed" data-testid={`kanban-column-${column.columnName}`}>
        <button
          aria-label={`Expand ${column.columnName}. ${itemCountLabel}.`}
          className="kanban-column-rail"
          onClick={onToggle}
          type="button"
          title={`Expand ${column.columnName}`}
        >
          <span className="kanban-column-rail-label" title={`${column.columnName} (${displayedCount})`}>
            {column.columnName} ({displayedCount})
          </span>
          <ChevronRight size={18} />
        </button>
      </section>
    );
  }

  const hasLimit = column.maxTaskLimit > 0;
  const overLimit = hasLimit && totalCount !== null && totalCount > column.maxTaskLimit;
  const isEmpty = cards.length === 0;
  const isWaitingForCards = isEmpty && Boolean(page && (!page.loaded || page.loading)
    && !page.error && !page.refreshRequired) && !(previewActive && dragTarget);
  const emptyMessage = page?.error ? 'Cards could not load.'
    : page?.refreshRequired ? 'Refresh cards to continue.'
      : isWaitingForCards ? 'Loading cards…' : 'Drop cards here';
  const cardCountLabel = `${itemCountLabel}, ${hasLimit ? `limit ${column.maxTaskLimit}` : 'no limit'}${overLimit ? ', over limit' : ''}`;

  return (
    <section className={`kanban-column${isDropTarget ? ' drop-target' : ''}`} aria-description={dragDisabled ? dragDisabledReason : undefined} data-loaded-card-count={cards.length} data-kanban-column-id={column.id} data-kanban-column-name={column.columnName} data-testid={`kanban-column-${column.columnName}`}>
      <header className="kanban-column-header">
        <div className="kanban-column-title">
          <strong title={column.columnName}>{column.columnName}</strong>
          {/* The count leads this first span's text; board QA parses it as the column's card count. */}
          <span className={`kanban-column-count${overLimit ? ' over-limit' : ''}${hasLimit ? '' : ' no-limit'}`} title={cardCountLabel}>
            <span aria-hidden="true">{hasLimit ? `${displayedCount} / ${column.maxTaskLimit}` : `${displayedCount} · No limit`}</span>
            <span className="kanban-column-count-label">{cardCountLabel}</span>
          </span>
        </div>
        <div className="kanban-column-actions">
          {onAddTask && (
            <button
              aria-label={`Add task to ${column.columnName}`}
              className="kanban-column-add"
              onClick={() => onAddTask(column)}
              title={`Add task to ${column.columnName}`}
              type="button"
            >
              <Plus size={16} />
            </button>
          )}
          {onEditColumn && (
            <button
              aria-label={`Edit ${column.columnName} column`}
              className="kanban-column-edit"
              onClick={() => onEditColumn(column)}
              title={`Edit ${column.columnName} column`}
              type="button"
            >
              <Pencil size={15} />
            </button>
          )}
          <button className="kanban-column-toggle" onClick={onToggle} type="button" title={`Collapse ${column.columnName}`}>
            <ChevronLeft size={17} />
          </button>
        </div>
      </header>
      <div className={`kanban-column-drop-surface${isEmpty ? ' empty' : ''}`} ref={ref}>
        {isEmpty ? (
          <div className={`kanban-column-empty${dragTarget?.position === 'end' ? ' drop-at-end' : ''}`}
            role={isWaitingForCards ? 'status' : undefined}
            aria-label={isWaitingForCards ? `Loading ${column.columnName} cards` : undefined}>
            {previewActive && dragTarget ? <DropPlaceholder target={dragTarget} height={dragHeight} y={0} />
              : emptyMessage}
          </div>
        ) : (
          <div
            aria-label={`${column.columnName} cards`}
            className="kanban-column-scroll"
            onKeyDownCapture={(event) => {
              if (activeTaskId !== null || event.defaultPrevented
                || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || !['Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
              const target = event.target;
              if (target !== event.currentTarget
                && !(target instanceof HTMLElement && target.matches('.kanban-card[data-kanban-task-id]'))) return;
              event.currentTarget.focus({ preventScroll: true });
            }}
            ref={scrollRef}
            role="region"
            style={{ overflowAnchor: 'none' }}
            tabIndex={0}
          >
            <ScrollContinuation reverse silentLoading state={page?.hasPrevious && !page.error && !page.refreshRequired
              ? { hasMore: true, loading: page.loading, retryAt: page.retryAt } : null}
              label={`earlier ${column.columnName} cards`} more={() => onLoadPrevious?.()} />
            <div className="kanban-virtual-spacer" style={{ height: Math.max(0, virtualizer.getTotalSize() + previewSizeDelta) }}>
              <div
                className="kanban-virtual-window"
                style={{ top: virtualWindowOffset }}
              >
                {virtualItems.map((virtualItem, renderedIndex) => {
                  const task = cards[virtualItem.index];
                  if (!task) {
                    return null;
                  }

                  const isActiveCard = activeTaskId === task.id;
                  const previousItem = virtualItems[renderedIndex - 1];
                  // Keep real keyed rows mounted under one parent, reserving the
                  // unrendered interval without measuring fake rows as tasks.
                  const skippedSpace = previousItem && virtualItem.index > previousItem.index + 1
                    ? Math.max(0, virtualItem.start - previousItem.end - kanbanCardRowGap) : 0;
                  return (
                    <div
                      className="kanban-virtual-row"
                      data-index={virtualItem.index}
                      data-drag-source={previewActive && isActiveCard ? 'true' : undefined}
                      style={{ transform: `translateY(${previewActive ? previewRowOffset(virtualItem.index, sourceIndex, previewIndex, previewExtent) : 0}px)`,
                        marginTop: skippedSpace,
                        transition: previewActive ? undefined : 'none' }}
                      key={task.id}
                      ref={virtualizer.measureElement}
                    >
                      <KanbanCard
                        active={isActiveCard}
                        areStepsExpanded={expandedStepTaskIds.has(task.id)}
                        disabled={dragDisabled}
                        columnName={column.columnName}
                        onCardPointerMove={onCardPointerMove}
                        onOpenTask={onOpenTask}
                        onStepExpansionToggle={onStepExpansionToggle}
                        onStepToggle={onStepToggle}
                        tagCatalog={tagCatalog}
                        task={task}
                      />
                    </div>
                  );
                })}
              </div>
              {previewActive && dragTarget && <DropPlaceholder target={dragTarget} height={dragHeight}
                anchor={{ cards, sourceIndex, extent: previewExtent }}
                y={placeholderOffset(cards, dragTarget, sourceIndex, previewExtent, virtualItems, virtualizer.getTotalSize())} />}
            </div>
            <ScrollContinuation silentLoading={page?.loaded} state={page?.error || page?.refreshRequired ? null : page} label={`${column.columnName} cards`} more={() => onLoadMore?.()} />
          </div>
        )}
      </div>
      {(page?.error || page?.refreshRequired || (isEmpty && page?.nextCursor && !isWaitingForCards)) && <div className="kanban-column-recovery">
        {page?.error && <p role="alert">{page.error}</p>}
        <ScrollContinuation silentLoading={page?.loaded} state={page} label={`${column.columnName} cards`} more={() => onLoadMore?.()} />
      </div>}
    </section>
  );
}

function targetSeekRange(cards: TaskDto[], taskId: number, activeTaskId: number | null, focusedTaskId: number | null, range: Range) {
  const index = cards.findIndex(card => card.id === taskId);
  if (index < 0) return null;
  const tail = Math.min(60, range.endIndex - range.startIndex + 1 + range.overscan);
  let end = Math.min(cards.length - 1, index + tail - 1);
  let start = index;
  for (const protectedId of [activeTaskId, focusedTaskId]) {
    if (!protectedId) continue;
    const protectedIndex = cards.findIndex(card => card.id === protectedId);
    // Do not steal focus or unmount a real drag source to satisfy a bookmark.
    // A discontiguous union is invalid for this one translated flex window.
    if (protectedIndex < 0 || protectedIndex < index - range.overscan) return null;
    start = Math.min(start, protectedIndex);
    end = Math.max(end, protectedIndex);
  }
  if (end - start + 1 > 60) return null;
  return Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
}

function projectSeekIds(cards: TaskDto[], ids: number[]) {
  if (!ids.length || ids.length > 60) return null;
  const indices = ids.map(id => cards.findIndex(card => card.id === id));
  if (indices.some((index, offset) => index < 0 || (offset > 0 && index !== indices[offset - 1] + 1))) return null;
  return indices;
}

function preserveRenderedBookmark(scroller: HTMLDivElement, cards: TaskDto[], activeTaskId: number | null, focusedTaskId: number | null) {
  const rows = [...scroller.querySelectorAll<HTMLElement>('.kanban-virtual-row')];
  if (!rows.length || rows.length > 60) return undefined;
  const renderedCards = rows.map(row => row.querySelector<HTMLElement>('[data-kanban-task-id]'));
  const ids = renderedCards.map(card => Number(card?.dataset.kanbanTaskId));
  if (!ids.some(id => id === activeTaskId || id === focusedTaskId) || !projectSeekIds(cards, ids)) return undefined;
  const top = scroller.getBoundingClientRect().top;
  const visible = renderedCards.find(card => {
    if (!card) return false;
    const rect = card.getBoundingClientRect();
    return rect.top + rect.height > top && rect.top < top + scroller.clientHeight;
  });
  if (!visible) return undefined;
  // Declining the requested seek must not evict the current real focus/drag
  // interval. Preserve this already-mounted bookmark in the same atomic path.
  return { taskId: Number(visible.dataset.kanbanTaskId), offset: visible.getBoundingClientRect().top - top, ids };
}

function cardContentSignaturePart(card: TaskDto, areStepsExpanded: boolean) {
  const summary = isTaskCardSummary(card) ? card : null;
  const steps = (summary ? summary.stepPreview : card.steps ?? [])
    .map((step) => `${step.id}:${step.position}:${step.isComplete ? 1 : 0}:${step.title}`)
    .join(',');
  return [
    card.id,
    card.title,
    summary?.descriptionPreview ?? card.description ?? '',
    summary?.stepCount ?? 0,
    summary?.completedStepCount ?? 0,
    card.dueAt ?? '',
    card.tags ?? '',
    areStepsExpanded ? 'expanded' : 'collapsed',
    steps,
  ].join('~');
}

function placeholderOffset(cards: TaskDto[], target: ResolvedDropTarget, sourceIndex: number, extent: number,
  items: Array<{ index: number; start: number; size: number }>, totalSize: number) {
  const remaining = cards.filter((_, index) => index !== sourceIndex);
  const nextId = remaining[target.index]?.id;
  const next = items.find(item => cards[item.index]?.id === nextId);
  if (next) return next.start - (sourceIndex >= 0 && next.index > sourceIndex ? extent : 0);

  const previousId = remaining[target.index - 1]?.id;
  const previous = items.find(item => cards[item.index]?.id === previousId);
  if (previous) return previous.start + previous.size + kanbanCardRowGap
    - (sourceIndex >= 0 && previous.index > sourceIndex ? extent : 0);

  return Math.max(0, totalSize - (sourceIndex >= 0 ? extent : 0) + kanbanCardRowGap);
}

function DropPlaceholder({ target, height, y, anchor }: {
  target: ResolvedDropTarget; height: number; y: number;
  anchor?: { cards: TaskDto[]; sourceIndex: number; extent: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const spacer = element?.parentElement;
    if (!element || !spacer || !anchor) return;

    const remaining = anchor.cards.filter((_, index) => index !== anchor.sourceIndex);
    const nextId = remaining[target.index]?.id;
    const previousId = remaining[target.index - 1]?.id;
    const next = spacer.querySelector<HTMLElement>(`[data-kanban-task-id="${nextId}"]`);
    const previous = spacer.querySelector<HTMLElement>(`[data-kanban-task-id="${previousId}"]`);
    const neighbor = next ?? previous;
    element.style.visibility = neighbor || remaining.length === 0 ? 'visible' : 'hidden';
    if (!neighbor) return;

    // The flex window uses fractional DOM heights, unlike rounded virtualizer
    // estimates. Read mounted geometry after layout, before the first paint.
    const bounds = unprojectedCardRect(neighbor);
    const index = anchor.cards.findIndex(card => card.id === Number(neighbor.dataset.kanbanTaskId));
    const removed = anchor.sourceIndex >= 0 && index > anchor.sourceIndex ? anchor.extent : 0;
    const boundary = next ? bounds.top : bounds.bottom + kanbanCardRowGap;
    element.style.top = `${Math.max(0, boundary - spacer.getBoundingClientRect().top - removed)}px`;
  });

  return <div ref={ref} aria-hidden="true" className="kanban-drop-placeholder"
    data-drop-column={target.columnName} data-drop-index={target.index}
    data-drop-task={target.taskId} data-drop-position={target.position} data-drop-type={target.type}
    style={{ height, top: Math.max(0, y) }} />;
}
