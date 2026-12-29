export interface CalendarDaysQuery {
  scope: 'all' | 'current';
  workspaceId: number;
  fromDate: string;
  toDate: string;
  timeZoneId: string;
  sort?: 'raw-due' | 'effective-due';
  collectionVersion?: string;
  anchorTaskId?: number;
  beforeTaskId?: number;
}

export interface CalendarDaysSummary {
  days: { date: string; totalCount: number }[];
  collectionVersion: string;
}

export type CalendarMonthRead = { kind: 'paged'; summary: CalendarDaysSummary; anchorsSupported: boolean };
