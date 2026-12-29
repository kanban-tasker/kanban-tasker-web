import type { BoardDto, TaskDto, TaskStepDto, TaskListDto } from './kanban';

export type ListCardSummary = Omit<TaskListDto, 'notes' | 'items'> & {
  readKind: 'summary';
  notes?: never;
  items?: never;
  notesPreview: string;
  itemCount: number;
  completedItemCount: number;
};

export type ListCardRead = TaskListDto | ListCardSummary;

export type BoardCardSummary = Omit<BoardDto, 'notes' | 'description'> & {
  readKind: 'summary';
  notes?: never;
  description?: never;
  notesPreview: string;
};

export type BoardCardRead = BoardDto | BoardCardSummary;

export interface BoardSummaryDto {
  id: number;
  workspaceId?: number | null;
  name: string;
  notesPreview: string;
  createdAt: string;
  archivedAt?: string | null;
  taskCount: number;
}

export interface TaskListSummaryDto {
  id: number;
  workspaceId?: number | null;
  name: string;
  notesPreview: string;
  colorHex: string;
  iconKey: string;
  sortOrder: number;
  createdAt: string;
  updatedAt?: string | null;
  archivedAt?: string | null;
  itemCount: number;
  completedItemCount: number;
}

/** Display-only card data. Read the complete task before opening an editable draft. */
export interface TaskSummaryDto {
  tagDisplay?: import('./tagDisplay').TagDisplayDto[] | null;
  id: number;
  boardId: number;
  title: string;
  descriptionPreview: string;
  category: string;
  positionKey: number;
  colorKey: string;
  tags: string;
  isArchived: boolean;
  isTitleCollapsed: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  startAt?: string | null;
  dueAt?: string | null;
  endAt?: string | null;
  finishedAt?: string | null;
  archivedAt?: string | null;
  stepCount: number;
  completedStepCount: number;
  attachmentCount: number;
  stepPreview?: Pick<TaskStepDto, 'id' | 'title' | 'isComplete' | 'position'>[];
  reminderTime?: string | null;
  reminderOffsetMinutes?: number | null;
  recurrenceKind?: string | null;
  recurrenceInterval?: number | null;
  recurrenceBehavior?: string;
  recurrenceTargetColumn?: string;
  recurrenceSourceTaskId?: number | null;
}

/** Read-only presentation shape, never an editable task. */
export type TaskCardSummary = Omit<TaskDto, 'description' | 'steps'> & {
  readKind: 'summary';
  description?: never;
  steps?: never;
  descriptionPreview: string;
  stepPreview: TaskStepDto[];
  stepCount: number;
  completedStepCount: number;
};

export type TaskCardRead = TaskDto | TaskCardSummary;

export function isTaskCardSummary(task: TaskCardRead): task is TaskCardSummary {
  return 'readKind' in task && task.readKind === 'summary';
}

export function taskSummaryCard(summary: TaskSummaryDto): TaskCardSummary {
  return {
    readKind: 'summary', id: summary.id, boardId: summary.boardId, title: summary.title,
    category: summary.category, positionKey: summary.positionKey, colorKey: summary.colorKey,
    tags: summary.tags, tagDisplay: summary.tagDisplay, isArchived: summary.isArchived, archivedAt: summary.archivedAt,
    dueAt: summary.dueAt ?? undefined, startAt: summary.startAt ?? undefined,
    endAt: summary.endAt ?? undefined, finishedAt: summary.finishedAt ?? undefined,
    reminderOffsetMinutes: summary.reminderOffsetMinutes ?? -1,
    recurrenceKind: summary.recurrenceKind ?? 'None', recurrenceInterval: summary.recurrenceInterval ?? 1,
    descriptionPreview: summary.descriptionPreview,
    stepPreview: (summary.stepPreview ?? []).map(step => ({ ...step, taskId: summary.id })),
    stepCount: summary.stepCount, completedStepCount: summary.completedStepCount,
  };
}
