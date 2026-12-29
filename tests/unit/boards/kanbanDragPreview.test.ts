import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  previewRowOffset,
  projectedRenderRange,
} from '../../../src/features/boards/components/kanbanDragPreview.ts';

test('preview shifts neighbors without changing their order or source layout', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((index) => previewRowOffset(index, 0, 2, 110)),
    [0, -110, -110, 0],
  );

  assert.deepEqual(
    [0, 1, 2, 3].map((index) => previewRowOffset(index, 3, 0, 110)),
    [110, 110, 110, 0],
  );

  assert.deepEqual(
    [0, 1, 2].map((index) => previewRowOffset(index, -1, 1, 110)),
    [0, 110, 110],
  );

  assert.deepEqual(
    [0, 1, 2].map((index) => previewRowOffset(index, 1, null, 110)),
    [0, 0, -110],
  );

  assert.deepEqual(
    [0, 1, 2].map((index) => previewRowOffset(index, 1, 1, 110)),
    [0, 0, 0],
  );
});

test('tall source removal realizes projected-visible short neighbors without changing measurements', () => {
  const sizes = [1200, ...Array(299).fill(56)];

  const range = projectedRenderRange(
    Array.from({ length: 9 }, (_, index) => index),
    sizes,
    0,
    700,
    0,
    null,
    1210,
    10,
  );

  assert.ok(range.includes(11));
  assert.ok(range.length < 60);
  assert.equal(sizes[0], 1200);

  assert.deepEqual(
    range,
    Array.from({ length: range.length }, (_, index) => index),
  );
});

test('scrolled tall-source preview retains disjoint visible intervals without their invisible prefix', () => {
  const sizes = [6000, ...Array(299).fill(56)];
  const base = Array.from({ length: 20 }, (_, index) => index);
  const range = projectedRenderRange(base, sizes, 6000, 700, 0, null, 6010, 10);

  assert.ok(range.includes(0), 'Keep the active source mounted');

  for (let index = 92; index <= 102; index++) assert.ok(range.includes(index));

  assert.ok(!range.includes(60), 'Do not mount the invisible interval between the ranges');
  assert.ok(range.length <= 60);
  assert.equal(sizes[0], 6000);
});
