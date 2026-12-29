import type { ScheduleOccurrenceDto } from '../../../src/models/kanban';
import type { CollectionPage } from '../../../src/models/paging';
import type { ScheduleProjectionStatus } from '../../../src/models/schedulePaging';
import { wireValue } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { ScheduleProjectionReader } from '../../../src/features/scheduler/scheduleProjectionReader.ts';

describe('schedule projection', () => {
  const operation = (status: ScheduleProjectionStatus['status']): ScheduleProjectionStatus => ({
    projectionId: 'fixture-id',
    status,
    processedTaskCount: 1,
    occurrenceCount: 0,
    expiresAt: 'future',
  });

  const preparing = {
    kind: 'preparing' as const,
    operation: operation('queued'),
    retryAfterMs: 2000,
  };

  const page = wireValue<CollectionPage<ScheduleOccurrenceDto>>({
    items: [{ id: 'event-1' }],
    nextCursor: null,
    collectionVersion: 'v1',
    totalCount: 1,
  });

  test('waits for readiness, publishes progress and then reads the projection', async () => {
    let now = 0;
    let polls = 0;
    const reads: (string | null)[][] = [];
    const progress: ('failed' | 'ready' | 'queued' | 'processing' | null)[] = [];

    const reader = new ScheduleProjectionReader({
      now: () => now,
      pause: async (delay) => {
        now += delay;
      },
      preparing: (value) => progress.push(value?.status ?? null),
      readPage: async (id, cursor) => {
        reads.push([id, cursor]);

        return id ? { kind: 'page', page } : preparing;
      },
      readStatus: async () => ({
        operation: operation(++polls === 2 ? 'ready' : 'processing'),
        retryAfterMs: 2000,
      }),
    });

    assert.deepEqual(await reader.load(null, new AbortController().signal), page);

    assert.deepEqual(reads, [
      [null, null],
      ['fixture-id', null],
    ]);

    assert.deepEqual(progress, ['queued', 'processing', 'ready', null]);
    assert.equal(now, 4000);
  });

  test('bounds polling and reuses the accepted projection on manual retry', async () => {
    let now = 0;
    let polls = 0;
    const pendingIds: (string | null)[] = [];

    const pending = new ScheduleProjectionReader({
      now: () => now,
      pause: async (delay) => {
        now += delay;
      },
      preparing: () => {},
      readPage: async (id) => {
        pendingIds.push(id);

        return preparing;
      },
      readStatus: async () => {
        polls++;

        return { operation: operation('processing'), retryAfterMs: 2000 };
      },
    });

    await assert.rejects(pending.load(null, new AbortController().signal), /still being prepared/);

    assert.equal(polls, 15);

    await assert.rejects(pending.load(null, new AbortController().signal), /still being prepared/);

    assert.deepEqual(pendingIds, [null, 'fixture-id'], 'manual retry reuses accepted projection');
  });

  test('prevents manual retry from bypassing server cooldown', async () => {
    let requests = 0;

    const cooldown = new ScheduleProjectionReader({
      now: () => 0,
      pause: async () => {
        throw new Error('Must not poll early');
      },
      preparing: () => {},
      readPage: async () => {
        requests++;

        return { ...preparing, retryAfterMs: 60000 };
      },
      readStatus: async () => {
        throw new Error('Must not poll early');
      },
    });

    await assert.rejects(cooldown.load(null, new AbortController().signal));
    await assert.rejects(cooldown.load(null, new AbortController().signal));

    assert.equal(requests, 1, 'manual retries cannot bypass server preparation cooldown');
  });

  test('does not publish or poll after cancellation', async () => {
    const abort = new AbortController();
    let published = false;

    const canceled = new ScheduleProjectionReader({
      preparing: () => {
        published = true;
      },
      readPage: async () => {
        abort.abort();

        return preparing;
      },
      readStatus: async () => {
        throw new Error('Must not poll stale scope');
      },
    });

    await assert.rejects(canceled.load(null, abort.signal));

    assert.equal(published, false);
  });

  test('rejects a status belonging to another projection', async () => {
    const mismatched = new ScheduleProjectionReader({
      preparing: () => {},
      pause: async () => {},
      readPage: async () => preparing,
      readStatus: async () => ({
        operation: { ...operation('ready'), projectionId: 'different' },
        retryAfterMs: 2000,
      }),
    });

    await assert.rejects(
      mismatched.load(null, new AbortController().signal),
      /unexpected operation/,
    );
  });
});
