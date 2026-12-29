import type { ScheduleOccurrenceDto } from './kanban';
import type { CollectionPage } from './paging';

export type ScheduleOccurrenceSeek = {
  anchorOccurrenceOrdinal?: number;
  beforeOccurrenceOrdinal?: number;
  collectionVersion?: string;
  requireReverse?: boolean;
};

export type ScheduleOccurrencePage = CollectionPage<ScheduleOccurrenceDto> & { projectionId?: string };

export interface ScheduleProjectionStatus {
  projectionId: string;
  status: 'queued' | 'processing' | 'ready' | 'failed';
  processedTaskCount: number;
  occurrenceCount: number;
  code?: string | null;
  expiresAt: string;
}

export type ScheduleProjectionRead = {
  kind: 'preparing';
  operation: ScheduleProjectionStatus;
  retryAfterMs: number;
} | {
  kind: 'page';
  page: ScheduleOccurrencePage;
};
