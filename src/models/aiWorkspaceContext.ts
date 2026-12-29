import type { TaskActivityEntryDto } from './kanban';

/** Bounded, authoritative model context. These are not editable entities. */
export interface AiWorkspaceContextDto {
  workspaceId: number;
  workspaceName: string;
  profile: 'web-v1';
  collectionVersion: string;
  activeTaskCount: number;
  boards: Array<{ id: number; name: string; columns: Array<{ id: number; columnName: string; position: number }> }>;
  tasks: Array<{
    id: number;
    boardId: number;
    title: string;
    category: string;
    colorKey: string;
    tags: string;
    positionKey: number;
    dueAt: string | null;
    startAt: string | null;
    endAt: string | null;
    activityEntries: TaskActivityEntryDto[];
  }>;
}
