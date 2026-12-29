import type { AgendaTaskDto, TodayAgendaDto } from './kanban';

export interface TodaySummaryDto {
  upcoming: AgendaTaskDto[];
  highPriority: AgendaTaskDto[];
  listItemsDueToday: TodayAgendaDto['listItemsDueToday'];
  dueTodayCount: number;
  overdueCount: number;
  collectionVersion: string;
}

export type TodayOverviewRead = { kind: 'paged'; summary: TodaySummaryDto };

export type AgendaTaskSection = 'today-due' | 'today-overdue' | 'my-plate' | 'calendar';

export interface AgendaBoardSummaryDto {
  id: number;
  workspaceId: number;
  workspaceName: string;
  name: string;
  notesPreview: string;
  taskCount: number;
}
