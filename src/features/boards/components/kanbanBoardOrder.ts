import type { ColumnDto, TaskDto } from '../../../models/kanban';
import type { GroupedCards, MoveDestination, ResolvedDropTarget } from './kanbanBoardTypes';

export function groupCards(cards: TaskDto[], columns: ColumnDto[], preserveInputOrder = false): GroupedCards {
  const knownColumns = new Set(columns.map((column) => column.columnName));
  const firstColumn = columns[0]?.columnName ?? 'Open';
  const groups = Object.fromEntries(columns.map((column) => [column.columnName, [] as TaskDto[]])) as GroupedCards;

  for (const card of preserveInputOrder ? cards : [...cards].sort(compareManualCards)) {
    const columnName = knownColumns.has(card.category) ? card.category : firstColumn;
    groups[columnName] ??= [];
    groups[columnName].push(card);
  }

  return groups;
}

export function compareManualCards(left: TaskDto, right: TaskDto) {
  return (left.positionKey ?? 0) - (right.positionKey ?? 0) || left.id - right.id;
}

export function resolveMoveDestination(groups: GroupedCards, taskId: number, target: ResolvedDropTarget): MoveDestination | null {
  const sourceColumn = findColumnForTask(groups, taskId);
  const targetColumn = target.columnName;
  if (!sourceColumn || !targetColumn) {
    return null;
  }

  const sourceCards = groups[sourceColumn] ?? [];
  const fromIndex = sourceCards.findIndex((card) => card.id === taskId);
  if (fromIndex < 0) {
    return null;
  }

  const nextSource = sourceCards.filter((card) => card.id !== taskId);
  const targetCards = sourceColumn === targetColumn
    ? nextSource
    : (groups[targetColumn] ?? []).filter((card) => card.id !== taskId);
  return {
    columnName: targetColumn,
    index: Math.max(0, Math.min(target.index, targetCards.length)),
  };
}

export function resolveMoveNeighbors(groups: GroupedCards, taskId: number, destination: MoveDestination) {
  const targetCards = (groups[destination.columnName] ?? [])
    .filter((card) => card.id !== taskId)
    .sort(compareManualCards);
  const index = Math.max(0, Math.min(destination.index, targetCards.length));
  return {
    afterTaskId: index > 0 ? targetCards[index - 1]?.id ?? null : null,
    beforeTaskId: targetCards[index]?.id ?? null,
  };
}

export function findColumnForTask(groups: GroupedCards, taskId: number) {
  return Object.entries(groups).find(([, cards]) => cards.some((card) => card.id === taskId))?.[0];
}
