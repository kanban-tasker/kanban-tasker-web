import { expect, test } from 'vitest';
import { findFloorIndex } from '../../../src/features/scheduler/scheduleScaleSearch.ts';

test.each(['startMinute', 'top'] as const)('finds the floor segment by %s', (field) => {
  const segments: { startMinute: number; top: number; height: number }[] = [];

  for (let index = 0; index < 1_440; index++) {
    segments.push({
      startMinute: index,
      top: index === 0 ? 0 : segments[index - 1].top + segments[index - 1].height,
      height: index % 7 === 0 ? 3 : 1,
    });
  }

  const totalHeight = segments.at(-1)!.top + segments.at(-1)!.height;
  const upperBound = field === 'startMinute' ? 1_441 : totalHeight + 1;

  for (let value = -1; value <= upperBound; value += 0.25) {
    const expected = segments.findLastIndex((segment) => segment[field] <= value);
    const actual = findFloorIndex(segments, value, (segment) => segment[field]);

    expect(actual, `Floor lookup at ${value}`).toBe(expected);
  }

  expect(findFloorIndex([], 0, () => 0)).toBe(-1);
});
