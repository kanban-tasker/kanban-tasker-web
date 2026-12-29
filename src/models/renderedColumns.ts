import type { ColumnDto } from './kanban';

/** Display projection only. Column editing reauthorizes through the exact detail route. */
export type RenderedColumnSummary = {
  id: number; boardId: number; name: string; groupKey: string; position: number;
  maxTaskLimit: number; width: number; colorHex: string;
  isArchive: boolean; isCompleted: boolean; isFuture: boolean;
  taskCount: number; defaultCategory: string;
};

export type RenderedColumnCard = ColumnDto & { readKind: 'summary'; taskCount: number; defaultCategory: string };

export const renderedColumnCard = (item: RenderedColumnSummary): RenderedColumnCard => ({
  id: item.id, boardId: item.boardId, columnName: item.name, position: item.position,
  maxTaskLimit: item.maxTaskLimit, width: item.width, colorHex: item.colorHex,
  isArchive: item.isArchive, isCompleted: item.isCompleted, isFuture: item.isFuture,
  taskCount: item.taskCount, defaultCategory: item.defaultCategory, readKind: 'summary',
});
