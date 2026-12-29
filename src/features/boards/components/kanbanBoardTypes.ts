import type { TaskDto } from '../../../models/kanban';

export type DragData = {
  columnName: string;
  taskId?: number;
  type: 'card' | 'column';
};

export type GroupedCards = Record<string, TaskDto[]>;

export type ClientPoint = {
  x: number;
  y: number;
};

export type DropPosition = 'after' | 'before' | 'end';

export type ResolvedDropTarget = DragData & {
  index: number;
  position: DropPosition;
};

export type RectSnapshot = {
  bottom: number;
  left: number;
  right: number;
  top: number;
};

export type DragRectSnapshot = {
  cards: Array<{
    columnName: string;
    rect: RectSnapshot;
    taskId: number;
  }>;
  columns: Array<{
    columnName: string;
    rect: RectSnapshot;
  }>;
};

export type DragSession = {
  sourceColumnName: string;
  sourceIndex: number;
  taskId: number;
};

export type MoveDestination = {
  columnName: string;
  index: number;
};

const cardPrefix = 'card:';
const columnPrefix = 'column:';

export const kanbanCardEstimatedHeight = 174;
export const kanbanCardRowGap = 10;

export function cardId(taskId: number) {
  return `${cardPrefix}${taskId}`;
}

export function columnId(columnName: string) {
  return `${columnPrefix}${columnName}`;
}
