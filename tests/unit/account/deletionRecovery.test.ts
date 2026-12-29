import { wireValue } from '../../support/transport';
import { memoryStorage } from '../../support/storage';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  deletionMarkerExpired,
  forgetCompletedDeletion,
  observeDeletion,
  readDeletionMarker,
  rememberDeletion,
  savedDeletionCompletion,
} from '../../../src/features/account/deletionRecovery.ts';
import { validateDeletionOperation } from '../../../src/models/accountDeletion.ts';

describe('deletion recovery', () => {
  const pending: ReturnType<typeof validateDeletionOperation> = {
    operationId: '33333333-2222-1111-aaaa-777777777777',
    state: 'pending',
    deleted: false,
    failureCode: null,
    retryAfterSeconds: 30,
    statusReceipt: null,
  };

  const complete: ReturnType<typeof validateDeletionOperation> = {
    ...pending,
    state: 'completed',
    deleted: true,
    retryAfterSeconds: 0,
  };

  test('validates explicit operation completion', () => {
    for (const invalid of [
      { ...pending, deleted: true },
      { ...complete, deleted: false },
      { ...pending, retryAfterSeconds: -1 },
      { ...pending, state: 'unknown' },
    ]) {
      assert.throws(() => validateDeletionOperation(wireValue(invalid)));
    }

    assert.equal(validateDeletionOperation(complete), complete);
  });

  test('scopes durable completion to account and backend without persisting receipts', () => {
    const data = new Map<string, string>();
    const storage = memoryStorage(data);

    const marker = rememberDeletion(
      storage,
      'https://development.invalid',
      'kanban:1',
      100,
      pending,
    );

    assert.equal(marker.retryAt, 30100);
    assert.equal(readDeletionMarker(storage, 'https://production.invalid', 'kanban:1'), null);
    assert.equal(readDeletionMarker(storage, 'https://development.invalid', 'kanban:2'), null);

    assert.equal(
      rememberDeletion(storage, marker.backend, marker.accountKey, 200, pending).startedAt,
      100,
    );

    forgetCompletedDeletion(storage, marker.backend, marker.accountKey, pending);

    assert.ok(readDeletionMarker(storage, marker.backend, marker.accountKey));
    assert.equal(deletionMarkerExpired(marker, 100 + 7 * 86400000), true);

    const confirmed = rememberDeletion(storage, marker.backend, marker.accountKey, 500, {
      ...complete,
      warnings: ['Store cancellation required'],
    });

    assert.equal(savedDeletionCompletion(confirmed)?.deleted, true);
    assert.deepEqual(savedDeletionCompletion(confirmed)?.warnings, ['Store cancellation required']);
    assert.ok(readDeletionMarker(storage, marker.backend, marker.accountKey));

    forgetCompletedDeletion(storage, marker.backend, marker.accountKey, complete);

    assert.equal(readDeletionMarker(storage, marker.backend, marker.accountKey), null);

    assert.equal(
      [...data.values()].some((value) => value.includes('statusReceipt')),
      false,
    );
  });

  test('bounds polling and stops for terminal operations', async () => {
    let reads = 0;
    const waits: number[] = [];
    const controller = new AbortController();

    await observeDeletion(
      pending,
      async () => {
        reads++;

        return pending;
      },
      () => {},
      controller.signal,
      async (milliseconds) => {
        waits.push(milliseconds);
      },
    );

    assert.equal(reads, 2);
    assert.deepEqual(waits, [30000, 30000]);

    for (const state of [
      'reauthorization_required',
      'reconciliation_required',
      'completed',
    ] as const) {
      await observeDeletion(
        { ...pending, state },
        async () => {
          throw Error('No polling of terminal/attention states');
        },
        () => {},
        controller.signal,
      );
    }
  });

  test('does not publish a completion received after cancellation', async () => {
    const controller = new AbortController();
    let published = false;

    await assert.rejects(
      observeDeletion(
        pending,
        async () => {
          controller.abort();

          return complete;
        },
        () => {
          published = true;
        },
        controller.signal,
        async () => {},
      ),
      /cancel|abort/i,
    );

    assert.equal(published, false);
  });
});
