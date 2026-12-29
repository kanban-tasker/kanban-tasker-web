import type { ScheduleOccurrenceDto } from '../../models/kanban';
import { sameDay, type ScheduleDay } from './scheduleDates';

export function scheduleDate(value: string) {
  return new Date(value);
}

export function occurrenceStart(occurrence: ScheduleOccurrenceDto) {
  return scheduleDate(occurrence.startsAt);
}

export function occurrenceEnd(occurrence: ScheduleOccurrenceDto) {
  return scheduleDate(occurrence.endsAt);
}

export function occurrenceTaskStart(occurrence: ScheduleOccurrenceDto) {
  return occurrence.taskStartAt ? scheduleDate(occurrence.taskStartAt) : null;
}

export function occurrenceTaskDue(occurrence: ScheduleOccurrenceDto) {
  return occurrence.taskDueAt ? scheduleDate(occurrence.taskDueAt) : null;
}

export function occurrenceTaskEnd(occurrence: ScheduleOccurrenceDto) {
  return occurrence.taskEndAt ? scheduleDate(occurrence.taskEndAt) : null;
}

export function formatScheduleTime(value: Date) {
  return clockFormatter(isRepeatedLocalTime(value)).format(value);
}

export function formatScheduleTimeRange(start: Date, end: Date, includeDates = false) {
  const showOffsets = start.getTimezoneOffset() !== end.getTimezoneOffset() || isRepeatedLocalTime(start) || isRepeatedLocalTime(end);
  const formatter = clockFormatter(showOffsets, includeDates);
  return `${formatter.format(start)}-${formatter.format(end)}`;
}

function clockFormatter(showOffset: boolean, includeDates = false) {
  return new Intl.DateTimeFormat(undefined, {
    month: includeDates ? 'short' : undefined,
    day: includeDates ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: showOffset ? 'shortOffset' : undefined,
  });
}

function isRepeatedLocalTime(value: Date) {
  // Try the offsets on either side of this date. A second instant must actually map back to the same wall time.
  const dayMs = 24 * 60 * 60_000;
  const time = value.getTime();
  const offset = value.getTimezoneOffset();
  const before = new Date(time - dayMs).getTimezoneOffset();
  const after = new Date(time + dayMs).getTimezoneOffset();
  if (after <= before) return false;
  const otherOffset = offset === before ? after : before;
  return new Date(time + (otherOffset - offset) * 60_000).getTimezoneOffset() === otherOffset;
}

export function formatScheduleDateTime(value: Date) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(value);
}

export function formatScheduleDate(value: Date) {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(value);
}

export function isMultiDayWorkRange(occurrence: ScheduleOccurrenceDto) {
  const start = occurrenceStart(occurrence);
  const end = occurrenceEnd(occurrence);
  return occurrence.kind === 'WorkBlock'
    && occurrence.isAllDay
    && end > start && !sameDay(start, new Date(end.getTime() - 1));
}

// Split at a missing day so even a multi-day appointment leaves its column empty.
export function visibleDaySpans(occurrence: ScheduleOccurrenceDto, days: ScheduleDay[]) {
  const spans: Array<{ start: number; end: number }> = [];
  const from = occurrenceStart(occurrence);
  const to = occurrenceEnd(occurrence);
  for (const [index, day] of days.entries()) {
    if (!day.exists || day.end <= from || day.start >= to) continue;
    const previous = spans.at(-1);
    if (previous?.end === index) previous.end++;
    else spans.push({ start: index, end: index + 1 });
  }
  return spans;
}
