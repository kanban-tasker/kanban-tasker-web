import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  defaultDueDate,
  formatDate,
  formatShortDate,
  formatTaskCardDue,
  formatTimeRemaining,
  isDateOnlyDue,
  isOverdue,
  isSameTaskDate,
  taskDueSortTime,
} from '../../../src/features/shared/taskUtils.ts';
import { task as taskFixture } from '../../support/models';

const boundaryDates = ['2026-03-08', '2026-09-05', '2026-11-01'];

describe.each(boundaryDates)('all-day deadline on %s', (date) => {
  const dueAt = `${date}T00:00:00Z`;
  const [year, month, day] = date.split('-').map(Number);
  const noon = new Date(year, month - 1, day, 12);
  const end = new Date(year, month - 1, day, 23, 59, 59, 999);
  const tomorrow = new Date(year, month - 1, day + 1);

  test('uses the calendar day and sorts at its local end', () => {
    const task = Object.freeze(taskFixture({ id: 1, dueAt }));

    assert.equal(isDateOnlyDue(task), true);
    assert.equal(isSameTaskDate(dueAt, noon, true), true);
    assert.equal(taskDueSortTime(dueAt, true), end.getTime());
  });

  test('becomes overdue only after the local day ends', () => {
    const task = Object.freeze(taskFixture({ id: 1, dueAt }));

    assert.equal(isOverdue(task, noon), false);
    assert.equal(isOverdue(task, end), false);
    assert.equal(isOverdue(task, tomorrow), true);
    assert.equal(isOverdue({ ...task, finishedAt: dueAt }, tomorrow), false);
    assert.equal(isOverdue({ ...task, isArchived: true }, tomorrow), false);
  });

  test('describes remaining time in calendar days', () => {
    assert.equal(formatTimeRemaining(dueAt, true, noon), 'Due today');
    assert.equal(
      formatTimeRemaining(dueAt, true, new Date(year, month - 1, day - 1, 12)),
      'Due tomorrow',
    );
    assert.equal(formatTimeRemaining(dueAt, true, tomorrow), 'Overdue by 1 day');
  });

  test('formats the stored date without a timezone shift or mutation', () => {
    const task = Object.freeze(taskFixture({ id: 1, dueAt }));
    const expectedDate = new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(dueAt));

    assert.equal(formatShortDate(dueAt, true), expectedDate);
    assert.equal(formatTaskCardDue(task), expectedDate);
    assert.equal(formatDate(dueAt, true), `${expectedDate} · All day`);
    assert.equal(task.dueAt, dueAt, 'Presentation must not rewrite stored values');
  });

  test.each(['startAt', 'endAt'] as const)(
    'treats midnight as timed when %s is present',
    (field) => {
      const workBlock = field === 'startAt' ? { startAt: dueAt } : { endAt: `${date}T01:00:00Z` };
      const timed = taskFixture({ id: 1, dueAt, ...workBlock });

      assert.equal(isDateOnlyDue(timed), false);
      assert.equal(formatTaskCardDue(timed), formatDate(dueAt));
      assert.equal(taskDueSortTime(dueAt, isDateOnlyDue(timed)), new Date(dueAt).getTime());
      assert.equal(
        isSameTaskDate(dueAt, noon, false),
        new Date(dueAt).toDateString() === noon.toDateString(),
      );
      assert.equal(
        formatShortDate(dueAt, false),
        new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
          new Date(dueAt),
        ),
      );
    },
  );
});

test.each([{ dueAt: '2026-09-05T00:00:00.001Z' }, {}, { dueAt: 'invalid' }])(
  'does not classify a non-midnight or missing/invalid deadline as all-day: %j',
  (task) => {
    assert.equal(isDateOnlyDue(task), false);
  },
);

test.each([undefined, '', 'invalid'])('omits the card due label for %j', (dueAt) => {
  assert.equal(
    formatTaskCardDue({ dueAt }),
    '',
    'Missing/invalid due values must not render a badge',
  );
});

describe.each(boundaryDates)('timed deadline on %s', (date) => {
  test.each([0, 9, 12, 17, 23])(
    'formats local hour %i without rewriting stored timestamps',
    (hour) => {
      const [year, month, day] = date.split('-').map(Number);
      const due = new Date(year, month - 1, day, hour, 0);

      // The work range distinguishes timed midnight from the date-only wire convention.
      const timed = Object.freeze({
        dueAt: due.toISOString(),
        startAt: new Date(due.getTime() - 3600000).toISOString(),
      });
      const before = JSON.stringify(timed);
      const expected = new Intl.DateTimeFormat(undefined, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(due);

      assert.equal(formatTaskCardDue(timed), expected);
      assert.equal(
        formatTaskCardDue(taskFixture({ id: 1, ...timed, finishedAt: due.toISOString() })),
        expected,
      );
      assert.equal(JSON.stringify(timed), before, 'Formatting must preserve stored timestamps');
    },
  );
});

test('returns safe fallbacks for invalid due dates', () => {
  assert.equal(formatDate('invalid', true), 'No due date');
  assert.equal(formatShortDate('invalid', true), '');
  assert.equal(formatTimeRemaining('invalid', true), 'No due time');
  assert.equal(taskDueSortTime('invalid', true), Infinity);
  assert.equal(isSameTaskDate('invalid', new Date('2026-09-05T12:00:00Z'), true), false);
});

test.each([
  ['2026-09-05T12:00:00Z', '1h 30m'],
  ['2026-09-05T13:30:00Z', 'Due now'],
  ['2026-09-05T13:30:01Z', 'Overdue by less than a minute'],
  ['2026-09-05T13:31:00Z', 'Overdue by 1m'],
  ['2026-09-05T15:00:00Z', 'Overdue by 1h 30m'],
  ['2026-09-08T15:30:00Z', 'Overdue by 3d 2h'],
])('describes a timed deadline at %s as %s', (now, label) => {
  assert.equal(formatTimeRemaining('2026-09-05T13:30:00Z', false, new Date(now)), label);
});

test('becomes overdue strictly after a timed deadline', () => {
  const timedDeadline = '2026-09-05T13:30:00Z';
  const task = taskFixture({ id: 1, dueAt: timedDeadline });

  assert.equal(isOverdue(task, new Date(timedDeadline)), false);
  assert.equal(isOverdue(task, new Date('2026-09-05T13:30:01Z')), true);
});

test('defaults to 5pm on the same day before 5pm', () => {
  const now = new Date(2026, 6, 27, 9, 30, 0, 0);
  const due = defaultDueDate(now);

  assert.equal(due.getFullYear(), now.getFullYear());
  assert.equal(due.getMonth(), now.getMonth());
  assert.equal(due.getDate(), now.getDate());
  assert.equal(due.getHours(), 17);
  assert.equal(due.getMinutes(), 0);
});

test('defaults to 5pm the next day from 5pm onward', () => {
  const now = new Date(2026, 6, 27, 17, 0, 0, 0);
  const due = defaultDueDate(now);

  assert.equal(due.getDate(), now.getDate() + 1);
  assert.equal(due.getHours(), 17);
  assert.equal(due.getMinutes(), 0);
});
