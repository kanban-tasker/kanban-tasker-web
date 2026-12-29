import type { ColumnDto } from './kanban';

export type ColumnOrderIntent = { columnId: number; direction: -1 | 1 };
export type ColumnMutationResult = { column: ColumnDto | null; collectionVersion: string };
