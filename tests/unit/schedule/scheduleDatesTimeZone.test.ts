import { expect, test } from 'vitest';
import { getVisibleRange, moveDate, ScheduleDay } from '../../../src/features/scheduler/scheduleDates';
import { formatScheduleTime, formatScheduleTimeRange } from '../../../src/features/scheduler/scheduleDateTime';
import { toLocalOffsetIso } from '../../../src/utils/localOffsetDate';
import { buildTimedLayout, hourHeight } from '../../../src/features/scheduler/scheduleLayout';
import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';

test.runIf(Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York')(
  'fall-back work blocks occupy the union of the actual clock segments', () => {
    const day = new Date(2026, 10, 1);
    const block: ScheduleOccurrenceDto = {
      id: 'fold', taskId: 1, boardId: 1, workspaceId: 1, title: 'Fold', sourceType: 'Task',
      descriptionPreview: '', workspaceName: '', boardName: '', columnName: '', tags: '', priority: 'None',
      colorKey: '', kind: 'WorkBlock', isAllDay: false, isCompleted: false, isArchived: false,
      isOverdue: false, isRecurring: false, recurrenceKind: 'None', recurrenceInterval: 0,
      startsAt: '2026-11-01T05:30:00Z', endsAt: '2026-11-01T06:15:00Z',
    };
    const split = buildTimedLayout([block], day);
    expect(split.map(item => item.top)).toEqual([hourHeight, 1.5 * hourHeight]);
    const merged = buildTimedLayout([{ ...block, endsAt: '2026-11-01T06:35:00Z' }], day);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ top: hourHeight, height: hourHeight });
  },
);

test('the September 6 day ends at the next civil midnight even when its own midnight is skipped', () => {
  const range = getVisibleRange(new ScheduleDay(2026, 8, 6), 'Day');
  expect(range.to).toEqual(new Date(2026, 8, 7, 0));
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Santiago') {
    expect(toLocalOffsetIso(range.from)).toBe('2026-09-06T01:00:00-03:00');
    expect(range.to.getTime() - range.from.getTime()).toBe(23 * 3_600_000);
  }
});

test.each([[2, 8, 23], [10, 1, 25]])('civil day in month %i preserves both boundary offsets', (month, day, dstHours) => {
  const date = new Date(2026, month, day, 12);
  const range = getVisibleRange(ScheduleDay.fromLocal(date), 'Day');
  const eastern = Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York';
  expect((range.to.getTime() - range.from.getTime()) / 3_600_000).toBe(eastern ? dstHours : 24);
  expect(range.from.getHours()).toBe(0);
  expect(range.to.getHours()).toBe(0);
  expect(Date.parse(toLocalOffsetIso(range.from))).toBe(range.from.getTime());
  expect(Date.parse(toLocalOffsetIso(range.to))).toBe(range.to.getTime());
});

test('November month resolves its start independently of the selected date offset', () => {
  const range = getVisibleRange(new ScheduleDay(2026, 10, 12), 'Month');
  const eastern = Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York';
  expect(toLocalOffsetIso(range.from)).toContain('2026-11-01T00:00:00');
  expect(toLocalOffsetIso(range.to)).toContain('2026-12-13T00:00:00');
  if (eastern) {
    expect(toLocalOffsetIso(range.from)).toContain('-04:00');
    expect(toLocalOffsetIso(range.to)).toContain('-05:00');
  }
});

test.each([
  [2026, 1, 31, 1, '2026-02-28'],
  [2024, 3, 31, -1, '2024-02-29'],
  [2026, 5, 31, -1, '2026-04-30'],
  [2026, 12, 31, 1, '2027-01-31'],
  [2026, 1, 15, -1, '2025-12-15'],
] as const)('moves %i-%i-%i by %i month to %s', (year, month, day, direction, expected) => {
  const moved = moveDate(new ScheduleDay(year, month - 1, day), 'Month', direction);
  expect(moved.calendarDate.toISOString().slice(0, 10)).toBe(expected);
});

test('the Lord Howe half-hour rollback is distinguished only where these clock times repeat', () => {
  const first = new Date('2026-04-04T14:45:00Z');
  const second = new Date('2026-04-04T15:15:00Z');
  const options = { hour: 'numeric', minute: '2-digit' } as const;
  const localClock = new Intl.DateTimeFormat(undefined, options);
  const isLordHowe = localClock.resolvedOptions().timeZone === 'Australia/Lord_Howe';
  const expected = isLordHowe ? new Intl.DateTimeFormat(undefined, { ...options, timeZoneName: 'shortOffset' }) : localClock;

  expect(formatScheduleTime(first)).toBe(expected.format(first));
  expect(formatScheduleTime(second)).toBe(expected.format(second));
  expect(formatScheduleTimeRange(first, second)).toBe(`${expected.format(first)}-${expected.format(second)}`);
  expect(formatScheduleTime(new Date('2026-04-04T16:00:00Z'))).toBe(localClock.format(new Date('2026-04-04T16:00:00Z')));
});
