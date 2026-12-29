import type { ScheduleOccurrenceDto } from '../../models/kanban';
import type { PackedTimeScale, TimedOccurrenceLayout } from './scheduleTypes';
import { nextDayStart, sameDay, startOfDay, type ScheduleDay } from './scheduleDates';
import { isMultiDayWorkRange, occurrenceEnd, occurrenceStart, visibleDaySpans } from './scheduleDateTime';
import { findFloorIndex } from './scheduleScaleSearch';

export const hourHeight = 64;
const minBlockHeight = 24;
export const stackedCardHeight = 28;
export const stackedCardGap = 4;
export const stackedCardStep = stackedCardHeight + stackedCardGap;
const minutesPerDay = 24 * 60;
const markerLayoutMinutes = 30;
const denseLaneThreshold = 2;

export function occurrenceIntersectsDay(occurrence: ScheduleOccurrenceDto, day: Date) {
  const start = startOfDay(day).getTime();
  const end = nextDayStart(day).getTime();
  const anchor = occurrenceStart(occurrence).getTime();
  return start < end && anchor < end && (occurrence.kind === 'WorkBlock' ? occurrenceEnd(occurrence).getTime() > start : anchor >= start);
}

export function buildPackedTimeScale(occurrences: ScheduleOccurrenceDto[], days: Date[]): PackedTimeScale {
  const packedStartCounts = new Map<number, number>();
  for (const day of days) {
    const timed = getTimedOccurrencesForDay(occurrences, day);
    for (const group of buildOverlapGroups(timed)) {
      const assigned = assignLanes(group);
      const startCounts = getStartCounts(group);
      const isPackedGroup = shouldPackGroup(assigned.laneCount, startCounts, group);
      if (!isPackedGroup) {
        continue;
      }

      for (const [minute, count] of startCounts) {
        packedStartCounts.set(minute, Math.max(packedStartCounts.get(minute) ?? 0, count));
      }
    }
  }

  const boundaries = new Set<number>([0, minutesPerDay]);
  for (let hour = 1; hour < 24; hour++) {
    boundaries.add(hour * 60);
  }

  for (const minute of packedStartCounts.keys()) {
    boundaries.add(minute);
  }

  const sorted = [...boundaries].sort((left, right) => left - right);
  const segments: PackedTimeScale['segments'] = [];
  let cursor = 0;
  for (let index = 0; index < sorted.length - 1; index++) {
    const startMinute = sorted[index];
    const endMinute = sorted[index + 1];
    const baseHeight = ((endMinute - startMinute) / 60) * hourHeight;
    const stackCount = packedStartCounts.get(startMinute) ?? 0;
    const requiredHeight = stackCount > 0 ? (stackCount * stackedCardStep) + stackedCardGap : 0;
    const height = Math.max(baseHeight, requiredHeight);
    segments.push({ startMinute, endMinute, top: cursor, height });
    cursor += height;
  }

  const ticks = sorted
    .filter((minute) => minute < minutesPerDay)
    .filter((minute) => minute % 60 === 0 || packedStartCounts.has(minute))
    .map((minute) => ({
      minute,
      top: mapMinuteToTop({ totalHeight: cursor, segments, ticks: [] }, minute),
      label: formatMinuteLabel(minute),
      isMinor: minute % 60 !== 0,
    }));

  return { totalHeight: cursor, segments, ticks };
}

export function mapMinuteToTop(scale: PackedTimeScale, minute: number) {
  const clamped = Math.max(0, Math.min(minutesPerDay, minute));
  const segmentIndex = findFloorIndex(scale.segments, clamped, (item) => item.startMinute);
  const segment = scale.segments[segmentIndex < 0 ? scale.segments.length - 1 : segmentIndex];
  if (!segment) {
    return (clamped / 60) * hourHeight;
  }

  const segmentMinutes = Math.max(1, segment.endMinute - segment.startMinute);
  return segment.top + ((clamped - segment.startMinute) / segmentMinutes) * segment.height;
}

export function buildTimedLayout(occurrences: ScheduleOccurrenceDto[], day: Date, timeScale = buildPackedTimeScale(occurrences, [day])): TimedOccurrenceLayout[] {
  const timed = getTimedOccurrencesForDay(occurrences, day);
  const layouts: TimedOccurrenceLayout[] = [];
  for (const group of buildOverlapGroups(timed)) {
    const assigned = assignLanes(group);
    const startCounts = getStartCounts(group);
    const isPackedGroup = shouldPackGroup(assigned.laneCount, startCounts, group);
    const stackIndexes = getStackIndexes(group);

    for (const { interval, lane } of assigned.items) {
      const { occurrence, startMinute, endMinute } = interval;
      const stackIndex = stackIndexes.get(interval) ?? 0;
      const stackCount = startCounts.get(startMinute) ?? 1;
      const displayStart = mapMinuteToTop(timeScale, startMinute);
      const displayEnd = mapMinuteToTop(timeScale, endMinute);
      const isPointMarker = occurrence.kind !== 'WorkBlock';
      const displayTop = isPackedGroup ? displayStart + 2 + (stackIndex * stackedCardStep) : displayStart + 2;
      const displayHeight = isPackedGroup || isPointMarker
        ? stackedCardHeight
        : Math.max(22, displayEnd - displayStart - 4);
      const laneCount = isPackedGroup ? 1 : assigned.laneCount;
      layouts.push({
        occurrence,
        top: (startMinute / 60) * hourHeight,
        height: Math.max(minBlockHeight, ((endMinute - startMinute) / 60) * hourHeight),
        displayTop,
        displayHeight,
        leftPercent: isPackedGroup ? 0 : lane / laneCount,
        widthPercent: isPackedGroup ? 1 : 1 / laneCount,
        lane: isPackedGroup ? 0 : lane,
        laneCount,
        isPacked: isPackedGroup,
        stackIndex,
        stackCount,
        stackRowIndex: stackIndex,
        stackRowCount: stackCount,
      });
    }
  }

  return layouts;
}

interface GridInterval {
  occurrence: ScheduleOccurrenceDto;
  startMinute: number;
  endMinute: number;
}

function getTimedOccurrencesForDay(occurrences: ScheduleOccurrenceDto[], day: Date): GridInterval[] {
  const start = startOfDay(day);
  const end = nextDayStart(start).getTime();
  return occurrences.flatMap(occurrence => {
    const instant = occurrenceStart(occurrence).getTime();
    const from = Math.max(instant, start.getTime());
    const to = Math.min(occurrenceEnd(occurrence).getTime(), end);
    if (occurrence.isAllDay || from >= end || to <= start.getTime()) return [];
    if (occurrence.kind !== 'WorkBlock') {
      if (instant < start.getTime()) return [];
      const startMinute = minuteOfDay(instant, start);
      // The API's marker window reserves card space on the grid; only work spans clock changes.
      const endMinute = Math.min(minutesPerDay, startMinute + markerLayoutMinutes);
      return [{ occurrence, startMinute, endMinute }];
    }
    return wallIntervals(occurrence, from, to, start);
  }).sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute
    || occurrenceStart(a.occurrence).getTime() - occurrenceStart(b.occurrence).getTime()
    || a.occurrence.title.localeCompare(b.occurrence.title));
}

function wallIntervals(occurrence: ScheduleOccurrenceDto, from: number, to: number, day: Date): GridInterval[] {
  const startMinute = minuteOfDay(from, day);
  // The final occupied millisecond is still on the old clock when a block ends exactly at rollback.
  const last = Math.max(from, to - 1);
  const endMinute = minuteOfDay(last, day) + 1;
  const oldOffset = new Date(from).getTimezoneOffset();
  const offsetChange = new Date(last).getTimezoneOffset() - oldOffset;
  if (offsetChange <= 0) return [{ occurrence, startMinute, endMinute }];

  // Within one local day there is at most one rollback. Locate its first new-offset instant.
  let lo = from;
  let hi = last;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (new Date(mid).getTimezoneOffset() === oldOffset) lo = mid;
    else hi = mid;
  }
  const after = minuteOfDay(hi, day);
  const before = minuteOfDay(hi - 1, day) + 1;
  if (endMinute < startMinute) {
    return [{ occurrence, startMinute: after, endMinute }, { occurrence, startMinute, endMinute: before }];
  }
  return [{ occurrence, startMinute: Math.min(startMinute, after), endMinute: Math.max(before, endMinute) }];
}

function assignLanes(group: GridInterval[]) {
  const lanes: number[] = [];
  const items: Array<{ interval: GridInterval; lane: number }> = [];
  for (const interval of group) {
    const { startMinute: start, endMinute: end } = interval;
    const lane = lanes.findIndex((laneEnd) => start >= laneEnd);
    const laneIndex = lane >= 0 ? lane : lanes.length;
    lanes[laneIndex] = end;
    items.push({ interval, lane: laneIndex });
  }

  return { items, laneCount: Math.max(1, lanes.length) };
}

function getStartCounts(occurrences: GridInterval[]) {
  const counts = new Map<number, number>();
  for (const { startMinute: minute } of occurrences) {
    counts.set(minute, (counts.get(minute) ?? 0) + 1);
  }

  return counts;
}

function getStackIndexes(occurrences: GridInterval[]) {
  const counts = new Map<number, number>();
  const indexes = new Map<GridInterval, number>();
  for (const interval of occurrences) {
    const minute = interval.startMinute;
    const index = counts.get(minute) ?? 0;
    indexes.set(interval, index);
    counts.set(minute, index + 1);
  }

  return indexes;
}

function shouldPackGroup(laneCount: number, startCounts: Map<number, number>, occurrences: GridInterval[]) {
  const densestStart = Math.max(1, ...startCounts.values());
  return laneCount > denseLaneThreshold || densestStart > denseLaneThreshold || hasStackedPointMarkers(occurrences);
}

function hasStackedPointMarkers(occurrences: GridInterval[]) {
  const pointCounts = new Map<number, number>();
  for (const { occurrence, startMinute: minute } of occurrences) {
    if (occurrence.kind === 'WorkBlock') {
      continue;
    }

    const count = (pointCounts.get(minute) ?? 0) + 1;
    if (count > 1) {
      return true;
    }

    pointCounts.set(minute, count);
  }

  return false;
}

function buildOverlapGroups(occurrences: GridInterval[]) {
  const groups: GridInterval[][] = [];
  let current: GridInterval[] = [];
  let currentEnd = 0;
  for (const interval of occurrences) {
    const { startMinute: start, endMinute: end } = interval;
    if (current.length && start >= currentEnd) {
      groups.push(current);
      current = [];
      currentEnd = 0;
    }

    current.push(interval);
    currentEnd = Math.max(currentEnd, end);
  }

  if (current.length) {
    groups.push(current);
  }

  return groups;
}

function minuteOfDay(value: number, dayStart: Date) {
  const clock = new Date(value);
  return sameDay(clock, dayStart) ? clock.getHours() * 60 + clock.getMinutes() : minutesPerDay;
}

function formatMinuteLabel(minute: number) {
  const hour = Math.floor(minute / 60);
  const minutes = minute % 60;
  const options: Intl.DateTimeFormatOptions = minutes === 0 ? { hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' };
  return new Intl.DateTimeFormat(undefined, options).format(new Date(2026, 0, 1, hour, minutes));
}

export function priorityClass(occurrence: ScheduleOccurrenceDto) {
  if (occurrence.kind === 'Start') {
    return 'start';
  }

  if (occurrence.kind === 'WorkBlock') {
    return 'work-block';
  }

  return `priority-${(occurrence.priority || 'None').toLowerCase()}`;
}

export function buildRangeLayouts(occurrences: ScheduleOccurrenceDto[], days: ScheduleDay[]) {
  const layouts: Array<{ occurrence: ScheduleOccurrenceDto; start: number; end: number; lane: number }> = [];
  const laneEnds: number[] = [];
  const sorted = occurrences
    .filter(isMultiDayWorkRange)
    .flatMap(occurrence => visibleDaySpans(occurrence, days).map(span => ({ occurrence, ...span })))
    .sort((left, right) =>
      left.start - right.start
      || right.end - right.start - (left.end - left.start)
      || occurrenceStart(left.occurrence).getTime() - occurrenceStart(right.occurrence).getTime()
      || left.occurrence.title.localeCompare(right.occurrence.title));

  for (const item of sorted) {
    let lane = laneEnds.findIndex((end) => item.start >= end);
    if (lane < 0) {
      lane = laneEnds.length;
    }

    laneEnds[lane] = item.end;
    layouts.push({ ...item, lane });
  }

  return layouts;
}
