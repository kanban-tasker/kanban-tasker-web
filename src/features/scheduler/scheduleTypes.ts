import type { ScheduleDisplayMode, ScheduleOccurrenceDto, ScheduleViewMode } from '../../models/kanban';

export type SchedulerFilters = {
  boardId: number | 'all';
  columnName: string;
  priority: string;
  query: string;
  tag: string;
  excludeCompleted: boolean;
};

export type SchedulerState = {
  selectedDate: Date;
  viewMode: ScheduleViewMode;
  displayMode: ScheduleDisplayMode;
  filters: SchedulerFilters;
};

export type TimedOccurrenceLayout = {
  occurrence: ScheduleOccurrenceDto;
  top: number;
  height: number;
  displayTop: number;
  displayHeight: number;
  leftPercent: number;
  widthPercent: number;
  lane: number;
  laneCount: number;
  isPacked: boolean;
  stackIndex: number;
  stackCount: number;
  stackRowIndex: number;
  stackRowCount: number;
};

export type PackedTimeSegment = {
  startMinute: number;
  endMinute: number;
  top: number;
  height: number;
};

export type PackedTimeTick = {
  minute: number;
  top: number;
  label: string;
  isMinor: boolean;
};

export type PackedTimeScale = {
  totalHeight: number;
  segments: PackedTimeSegment[];
  ticks: PackedTimeTick[];
};

export const displayModeOptions: Array<{ label: string; value: ScheduleDisplayMode }> = [
  { label: 'Due tasks', value: 'DueTasks' },
  { label: 'Start dates', value: 'Starts' },
  { label: 'Work blocks', value: 'WorkBlocks' },
  { label: 'Schedule', value: 'All' },
];

export const viewModeOptions: Array<{ label: string; value: ScheduleViewMode }> = [
  { label: 'Day', value: 'Day' },
  { label: 'Week', value: 'Week' },
  { label: 'Work week', value: 'WorkWeek' },
  { label: 'Month', value: 'Month' },
];
