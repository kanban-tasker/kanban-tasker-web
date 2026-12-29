import type {
  ClientPoint,
  DragData,
  DragRectSnapshot,
  DragSession,
  DropPosition,
  GroupedCards,
  MoveDestination,
  RectSnapshot,
  ResolvedDropTarget,
} from './kanbanBoardTypes';
import { createClientId } from '../../../utils/clientIds';
import type { DragEndEvent } from '@dnd-kit/react';

export function getDragData(value: unknown): DragData | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const data = value as Partial<DragData>;
  return data.type && data.columnName ? (data as DragData) : null;
}

export function resolveDropTarget(
  source: DragData | null,
  detectedTarget: DragData | null,
  point: ClientPoint | null,
  groups: GroupedCards,
  snapshot: DragRectSnapshot | null,
): ResolvedDropTarget | null {
  if (!source?.taskId) {
    return null;
  }

  return targetFromPoint(source, point, groups, snapshot) ?? resolveDetectedTarget(source, detectedTarget, groups);
}

export function isNoOpDrop(
  session: DragSession,
  destination: MoveDestination,
  target: ResolvedDropTarget,
  point: ClientPoint,
  snapshot: DragRectSnapshot | null,
) {
  const occupiedSlot = placeholderAtPoint(point);
  if (!occupiedSlot && currentSourceCardContainsPoint(session.taskId, point)) {
    return true;
  }

  if (destination.columnName === session.sourceColumnName && destination.index === session.sourceIndex) {
    return true;
  }

  if (!occupiedSlot && target.columnName === session.sourceColumnName && target.position === 'end') {
    return !isBelowLastNonSourceCard(session, point, snapshot);
  }

  return false;
}

export function captureDragRectSnapshot(sourceTaskId?: number): DragRectSnapshot {
  const cards = [...document.querySelectorAll<HTMLElement>('[data-kanban-task-id]')]
    .filter((candidate) => Number(candidate.dataset.kanbanTaskId) !== sourceTaskId)
    .flatMap((candidate) => {
      const taskId = Number(candidate.dataset.kanbanTaskId);
      const columnName = candidate.dataset.kanbanColumnName;
      if (!taskId || !columnName) {
        return [];
      }

      return [{
        columnName,
        rect: toRectSnapshot(candidate.getBoundingClientRect()),
        taskId,
      }];
    });

  const columns = [...document.querySelectorAll<HTMLElement>('.kanban-column[data-kanban-column-name]')]
    .flatMap((candidate) => {
      const columnName = candidate.dataset.kanbanColumnName;
      if (!columnName) {
        return [];
      }

      return [{
        columnName,
        rect: toRectSnapshot(candidate.getBoundingClientRect()),
      }];
    });

  return { cards, columns };
}

export function toRectSnapshot(rect: DOMRect): RectSnapshot {
  return {
    bottom: rect.bottom,
    left: rect.left,
    right: rect.right,
    top: rect.top,
  };
}

export function resolveCardTarget(
  source: DragData,
  target: DragData,
  groups: GroupedCards,
  position: Exclude<DropPosition, 'end'>,
): ResolvedDropTarget | null {
  if (!target.taskId) {
    return null;
  }

  const targetCards = (groups[target.columnName] ?? []).filter((card) => card.id !== source.taskId);
  const targetIndex = targetCards.findIndex((card) => card.id === target.taskId);
  if (targetIndex < 0) {
    return resolveColumnTarget(source, { columnName: target.columnName, type: 'column' }, groups);
  }

  return {
    ...target,
    index: position === 'after' ? targetIndex + 1 : targetIndex,
    position,
  };
}

export function keepPreciseTarget(previous: ResolvedDropTarget | null, next: ResolvedDropTarget | null) {
  if (!previous || !next) {
    return next;
  }

  if (next.position !== 'end' || previous.position === 'end' || previous.columnName !== next.columnName) {
    return next;
  }

  return previous;
}

export function preferFinalDropTarget(previous: ResolvedDropTarget | null, finalTarget: ResolvedDropTarget | null) {
  if (finalTarget && finalTarget.position !== 'end') {
    return finalTarget;
  }

  if (previous && previous.position !== 'end') {
    return previous;
  }

  return previous ?? finalTarget;
}

export function readClientPoint(nativeEvent?: Event): ClientPoint | null {
  if (!nativeEvent || !('clientX' in nativeEvent) || !('clientY' in nativeEvent)) {
    return null;
  }

  const pointerEvent = nativeEvent as PointerEvent;
  const point = {
    x: pointerEvent.clientX,
    y: pointerEvent.clientY,
  };
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

type DragPointOperation = Pick<DragEndEvent['operation'], 'activatorEvent' | 'position'>;

export function isKeyboardDrag(operation: Pick<DragPointOperation, 'activatorEvent'>): boolean {
  return operation.activatorEvent?.type === 'keydown';
}

export function readDragPoint(
  operation: DragPointOperation,
  nativeEvent?: Event,
  gesturePointerPoint: ClientPoint | null = null,
): ClientPoint | null {
  // The keyboard sensor starts at the card center and advances this position.
  // An unrelated mouse event must not replace the current keyboard intention.
  const current = operation.position.current;
  const operationPoint = Number.isFinite(current.x) && Number.isFinite(current.y)
    ? { x: current.x, y: current.y }
    : null;
  if (isKeyboardDrag(operation)) {
    return operationPoint;
  }

  const pointerPoint = gesturePointerPoint && Number.isFinite(gesturePointerPoint.x) && Number.isFinite(gesturePointerPoint.y)
    ? gesturePointerPoint
    : null;
  return readClientPoint(nativeEvent) ?? pointerPoint ?? operationPoint;
}

export function createClientMoveId() {
  return createClientId('move');
}

function isBelowLastNonSourceCard(session: DragSession, point: ClientPoint, snapshot: DragRectSnapshot | null) {
  const columnCards = snapshot?.cards.filter((card) => card.columnName === session.sourceColumnName && card.taskId !== session.taskId) ?? [];
  if (columnCards.length === 0) {
    return false;
  }

  const lastBottom = Math.max(...columnCards.map((card) => card.rect.bottom));
  return point.y > lastBottom + 8;
}

function currentSourceCardContainsPoint(taskId: number, point: ClientPoint) {
  const sourceElement = document.querySelector<HTMLElement>(`[data-kanban-task-id="${taskId}"]`);
  if (!sourceElement || sourceElement.closest('[data-drag-source="true"]')) {
    return false;
  }

  return rectContainsPoint(toRectSnapshot(sourceElement.getBoundingClientRect()), point);
}

function targetFromPoint(
  source: DragData,
  point: ClientPoint | null,
  groups: GroupedCards,
  snapshot: DragRectSnapshot | null,
): ResolvedDropTarget | null {
  if (!point) {
    return null;
  }

  const placeholder = placeholderAtPoint(point);
  if (placeholder) {
    return {
      columnName: placeholder.dataset.dropColumn!,
      index: Number(placeholder.dataset.dropIndex),
      taskId: placeholder.dataset.dropTask ? Number(placeholder.dataset.dropTask) : undefined,
      position: placeholder.dataset.dropPosition as DropPosition,
      type: placeholder.dataset.dropType as DragData['type'],
    };
  }

  const cardFromGeometry = findCardElementAtPoint(point, source.taskId);
  if (cardFromGeometry?.dataset.kanbanTaskId && cardFromGeometry.dataset.kanbanColumnName) {
    const targetTaskId = Number(cardFromGeometry.dataset.kanbanTaskId);
    const rect = toRectSnapshot(cardFromGeometry.getBoundingClientRect());
    const position: DropPosition = point.y > rect.top + (rect.bottom - rect.top) / 2 ? 'after' : 'before';
    return resolveCardTarget(source, {
      columnName: cardFromGeometry.dataset.kanbanColumnName,
      taskId: targetTaskId,
      type: 'card',
    }, groups, position);
  }

  const columnFromGeometry = findColumnElementAtPoint(point);
  if (columnFromGeometry?.dataset.kanbanColumnName) {
    return resolveColumnGapTarget(source, columnFromGeometry, point, groups) ?? resolveColumnTarget(source, {
      columnName: columnFromGeometry.dataset.kanbanColumnName,
      type: 'column',
    }, groups);
  }

  const cardSnapshot = findCardSnapshotAtPoint(point, snapshot);
  if (cardSnapshot) {
    const position: DropPosition = point.y > cardSnapshot.rect.top + (cardSnapshot.rect.bottom - cardSnapshot.rect.top) / 2 ? 'after' : 'before';
    return resolveCardTarget(source, {
      columnName: cardSnapshot.columnName,
      taskId: cardSnapshot.taskId,
      type: 'card',
    }, groups, position);
  }

  const columnSnapshot = findColumnSnapshotAtPoint(point, snapshot);
  if (columnSnapshot) {
    return resolveColumnTarget(source, {
      columnName: columnSnapshot.columnName,
      type: 'column',
    }, groups);
  }

  const elements = document.elementsFromPoint(point.x, point.y);
  const card = elements
    .map((element) => element.closest<HTMLElement>('[data-kanban-task-id]'))
    .find((candidate) => {
      if (!candidate?.dataset.kanbanTaskId) {
        return false;
      }

      return Number(candidate.dataset.kanbanTaskId) !== source.taskId;
    });
  if (card?.dataset.kanbanTaskId && card.dataset.kanbanColumnName) {
    const targetTaskId = Number(card.dataset.kanbanTaskId);
    const rect = card.getBoundingClientRect();
    const position: DropPosition = point.y > rect.top + rect.height / 2 ? 'after' : 'before';
    return resolveCardTarget(source, {
      columnName: card.dataset.kanbanColumnName,
      taskId: targetTaskId,
      type: 'card',
    }, groups, position);
  }

  const column = elements
    .map((element) => {
      const sourceCard = element.closest<HTMLElement>('[data-kanban-task-id]');
      if (Number(sourceCard?.dataset.kanbanTaskId) === source.taskId) {
        return null;
      }

      return element.closest<HTMLElement>('[data-kanban-column-name]');
    })
    .find((candidate) => candidate?.dataset.kanbanColumnName);
  if (column?.dataset.kanbanColumnName) {
    return resolveColumnGapTarget(source, column, point, groups) ?? resolveColumnTarget(source, {
      columnName: column.dataset.kanbanColumnName,
      type: 'column',
    }, groups);
  }

  return null;
}

function resolveColumnGapTarget(source: DragData, column: HTMLElement, point: ClientPoint, groups: GroupedCards) {
  const viewport = column.querySelector<HTMLElement>('.kanban-column-scroll');
  if (!viewport || !rectContainsPoint(toRectSnapshot(viewport.getBoundingClientRect()), point)) return null;
  const cards = [...viewport.querySelectorAll<HTMLElement>('[data-kanban-task-id]')]
    .filter(card => Number(card.dataset.kanbanTaskId) !== source.taskId && card.dataset.kanbanColumnName === column.dataset.kanbanColumnName)
    .map(card => ({ taskId: Number(card.dataset.kanbanTaskId), rect: card.getBoundingClientRect() }))
    .filter(card => card.taskId > 0 && card.rect.height > 0)
    .sort((left, right) => left.rect.top - right.rect.top);
  if (!cards.length) return null;
  const next = cards.find(card => point.y < card.rect.top);
  const adjacent = next ?? cards[cards.length - 1];
  // A virtualized row gap is not the collection tail. The ordinary neighbor/partial-edge guard still applies.
  return resolveCardTarget(source, { columnName: column.dataset.kanbanColumnName!, taskId: adjacent.taskId, type: 'card' },
    groups, next ? 'before' : 'after');
}

function findCardElementAtPoint(point: ClientPoint, sourceTaskId?: number) {
  return [...document.querySelectorAll<HTMLElement>('[data-kanban-task-id]')]
    .filter((candidate) => Number(candidate.dataset.kanbanTaskId) !== sourceTaskId)
    .find((candidate) => rectContainsPoint(toRectSnapshot(candidate.getBoundingClientRect()), point));
}

function placeholderAtPoint(point: ClientPoint) {
  return [...document.querySelectorAll<HTMLElement>('.kanban-drop-placeholder')]
    .find(element => {
      const viewport = element.closest('.kanban-column-scroll, .kanban-column-empty');
      return getComputedStyle(element).visibility !== 'hidden' && viewport && rectContainsPoint(toRectSnapshot(viewport.getBoundingClientRect()), point)
        && rectContainsPoint(toRectSnapshot(element.getBoundingClientRect()), point);
    });
}

function findColumnElementAtPoint(point: ClientPoint) {
  return [...document.querySelectorAll<HTMLElement>('.kanban-column[data-kanban-column-name]')]
    .find((candidate) => rectContainsPoint(toRectSnapshot(candidate.getBoundingClientRect()), point));
}

function findCardSnapshotAtPoint(point: ClientPoint, snapshot: DragRectSnapshot | null) {
  return snapshot?.cards.find((candidate) => rectContainsPoint(candidate.rect, point));
}

function findColumnSnapshotAtPoint(point: ClientPoint, snapshot: DragRectSnapshot | null) {
  return snapshot?.columns.find((candidate) => rectContainsPoint(candidate.rect, point));
}

function rectContainsPoint(rect: RectSnapshot, point: ClientPoint) {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function resolveDetectedTarget(source: DragData, target: DragData | null, groups: GroupedCards): ResolvedDropTarget | null {
  if (!target) {
    return null;
  }

  if (target.type === 'card') {
    if (target.taskId === source.taskId && target.columnName === source.columnName) {
      return null;
    }

    return resolveCardTarget(source, target, groups, 'before');
  }

  return resolveColumnTarget(source, target, groups);
}

function resolveColumnTarget(source: DragData, target: DragData, groups: GroupedCards): ResolvedDropTarget {
  return {
    columnName: target.columnName,
    index: (groups[target.columnName] ?? []).filter((card) => card.id !== source.taskId).length,
    position: 'end',
    type: 'column',
  };
}
