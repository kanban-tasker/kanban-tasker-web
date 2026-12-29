import type { ScheduleViewMode } from '../../models/kanban';

// Calendar arithmetic uses UTC fields so even a date skipped by the local zone has its own column.
export class ScheduleDay {
  readonly calendarDate: Date;
  readonly start: Date;
  readonly end: Date;

  constructor(year: number, month: number, day: number) {
    this.calendarDate = new Date(0);
    this.calendarDate.setUTCFullYear(year, month, day);
    this.start = localMidnight(year, month, day);
    this.end = localMidnight(year, month, day + 1);
  }

  static fromLocal(date: Date) {
    return new ScheduleDay(date.getFullYear(), date.getMonth(), date.getDate());
  }

  get exists() {
    return this.start < this.end;
  }

  addDays(count: number) {
    const date = this.calendarDate;
    return new ScheduleDay(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + count);
  }

  format(options: Intl.DateTimeFormatOptions) {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(this.calendarDate);
  }
}

function localMidnight(year: number, month: number, day: number) {
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function sameDay(left: Date, right: Date) {
  return left.toDateString() === right.toDateString();
}

export function startOfDay(date: Date) {
  return localMidnight(date.getFullYear(), date.getMonth(), date.getDate());
}

export function nextDayStart(date: Date) {
  return localMidnight(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

export function getVisibleDays(selected: ScheduleDay, viewMode: ScheduleViewMode) {
  if (viewMode === 'Day') return [selected];
  const first = viewMode === 'Month' ? selected.addDays(1 - selected.calendarDate.getUTCDate()) : selected;
  const weekStart = first.addDays(-first.calendarDate.getUTCDay());
  const offset = viewMode === 'WorkWeek' ? 1 : 0;
  const count = viewMode === 'Month' ? 42 : viewMode === 'WorkWeek' ? 5 : 7;
  return Array.from({ length: count }, (_, index) => weekStart.addDays(offset + index));
}

export function getVisibleRange(selected: ScheduleDay, viewMode: ScheduleViewMode) {
  const days = getVisibleDays(selected, viewMode);
  return { from: days[0].start, to: days[days.length - 1].end };
}

export function moveDate(selected: ScheduleDay, viewMode: ScheduleViewMode, direction: number) {
  if (viewMode === 'Month') {
    const date = selected.calendarDate;
    const endOfTargetMonth = new Date(date);
    endOfTargetMonth.setUTCMonth(date.getUTCMonth() + direction + 1, 0);
    return new ScheduleDay(endOfTargetMonth.getUTCFullYear(), endOfTargetMonth.getUTCMonth(),
      Math.min(date.getUTCDate(), endOfTargetMonth.getUTCDate()));
  }
  return selected.addDays(viewMode === 'Day' ? direction : 7 * direction);
}

export function formatRangeTitle(selected: ScheduleDay, viewMode: ScheduleViewMode) {
  if (viewMode === 'Day') return selected.format({ dateStyle: 'full' });
  if (viewMode === 'Month') return selected.format({ month: 'long', year: 'numeric' });

  const days = getVisibleDays(selected, viewMode);
  const options = { day: 'numeric', month: 'short' } as const;
  return `${days[0].format(options)} - ${days[days.length - 1].format(options)}`;
}
