import type { CollectionPage } from '../../../src/models/paging';
import type { PagingCapabilities } from '../../../src/services/pagingCapabilities';
import { deferred, wireValue } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { PagedCollection } from '../../../src/features/shared/pagedCollection.ts';
import {
  discoverPaging,
  PagingCapabilityObservation,
} from '../../../src/services/pagingCapabilities.ts';

describe('paged collection', () => {
  const page = (ids: number[], nextCursor: string | null = null, collectionVersion = 'v1') => ({
    items: ids.map((id) => ({ id })),
    nextCursor,
    collectionVersion,
    totalCount: 3,
  });

  const stale = { status: 409, code: 'paging_collection_changed' };

  const descriptor = () => ({
    version: 1,
    defaultPageSize: 50,
    maxPageSize: 100,
    collections: ['workspaces', 'tasks'],
  });

  test('deduplicates page boundaries and stops after the final cursor', async () => {
    let calls = 0;

    const collection = new PagedCollection(
      async (cursor) => {
        calls += 1;

        return cursor ? page([2, 3]) : page([1, 2], 'next');
      },
      (item) => item.id,
      () => {},
    );

    await collection.refresh();
    await collection.loadMore();
    await collection.loadMore();

    assert.deepEqual(
      collection.snapshot().items.map((item) => item.id),
      [1, 2, 3],
    );

    assert.equal(calls, 2);
    assert.equal(collection.snapshot().totalCount, 3);
  });

  test('does not publish a held completion after disposal', async () => {
    const delayed = deferred<CollectionPage<{ id: number }>>();
    let cancelledSignal!: AbortSignal;
    let publications = 0;

    const abandoned = new PagedCollection(
      async (_, signal) => {
        cancelledSignal = signal;

        return delayed.promise;
      },
      (item) => item.id,
      () => {
        publications += 1;
      },
    );

    const pending = abandoned.refresh();

    abandoned.dispose();
    delayed.resolve(page([99]));
    await pending;

    assert.equal(cancelledSignal.aborted, true);
    assert.equal(publications, 1, 'late response must not publish after account/workspace unmount');
  });

  test('recovers stale revisions once without an automatic retry loop', async () => {
    let calls = 0;

    const churn = new PagedCollection(
      async () => {
        calls += 1;

        if (calls === 1) return page([1], 'next');

        throw stale;
      },
      (item) => item.id,
      () => {},
    );

    await churn.refresh();
    await churn.loadMore();

    assert.equal(calls, 3, 'one automatic refresh only');
    assert.equal(churn.snapshot().refreshRequired, true);

    await churn.loadMore();

    assert.equal(calls, 3, 'no automatic retry loop');

    assert.deepEqual(
      churn.snapshot().items,
      [{ id: 1 }],
      'preserve rendered anchors on refresh conflict',
    );
  });

  test('rejects a repeated continuation cursor', async () => {
    let calls = 0;

    const repeatedCursor = new PagedCollection(
      async () => page([++calls], 'same'),
      (item) => item.id,
      () => {},
    );

    await repeatedCursor.refresh();
    await repeatedCursor.loadMore();

    assert.match(repeatedCursor.snapshot().error!, /no longer valid/);
    assert.equal(repeatedCursor.snapshot().refreshRequired, true);
    assert.deepEqual(repeatedCursor.snapshot().items, [{ id: 1 }]);
  });

  test.each([401, 402, 403, 404])('clears cached cloud items after HTTP %s', async (status) => {
    let calls = 0;
    calls = 0;

    const denied = new PagedCollection(
      async () => {
        if (++calls === 1) return page([1], 'next');

        throw { status, message: 'Access denied' };
      },
      (item) => item.id,
      () => {},
    );

    await denied.refresh();
    await denied.loadMore();

    assert.deepEqual(denied.snapshot().items, [], `status ${status} must clear cached cloud items`);
    assert.equal(denied.snapshot().totalCount, null);
  });

  test('treats only absent capability endpoints as unsupported', async () => {
    for (const status of [404, 405])
      assert.equal(
        await discoverPaging(async () => {
          throw { status };
        }),
        null,
      );
  });

  test.each([400, 401, 402, 403, 409, 429, 500, 503])(
    'propagates capability HTTP %s',
    async (status) => {
      await assert.rejects(
        discoverPaging(async () => {
          throw { status };
        }),
        (error: { status?: number }) => error.status === status,
      );
    },
  );

  test('rejects unsupported capability versions', async () => {
    await assert.rejects(
      discoverPaging(async () => ({
        version: 2,
        defaultPageSize: 50,
        maxPageSize: 100,
        collections: [],
      })),
    );
  });

  test('retains rendered data and the original server cooldown on background throttle', async () => {
    let rejectBackground: boolean;

    const retained = new PagedCollection(
      async () => {
        if (!rejectBackground) {
          rejectBackground = true;

          return page([1]);
        }

        throw { status: 429, retryAfterMs: 120000 };
      },
      (item) => item.id,
      () => {},
    );

    await retained.refresh();

    const beforeThrottle = Date.now();

    await retained.refresh();

    assert.equal(
      retained.snapshot().loaded,
      true,
      'A background throttle must retain the known loaded state',
    );

    assert.deepEqual(retained.snapshot().items, [{ id: 1 }]);

    assert.ok(
      retained.snapshot().retryAt! >= beforeThrottle + 120000,
      'Retry-After above 60 seconds cannot be shortened',
    );

    const retryAt = retained.snapshot().retryAt;

    await retained.refresh();
    await retained.loadMore();

    assert.equal(
      retained.snapshot().retryAt,
      retryAt,
      'A cooldown cannot dispatch another read or reset the deadline',
    );
  });

  test('clones capability snapshots and expires the fixed TTL', async () => {
    let capabilityCalls = 0;
    let observationClock = 0;
    const originalDescriptor = descriptor();

    const observed = new PagingCapabilityObservation(
      async () => {
        capabilityCalls += 1;

        return originalDescriptor;
      },
      () => {},
      () => observationClock,
    );

    const firstDescriptor = await observed.read();

    originalDescriptor.collections.push('wire-poison');
    firstDescriptor!.collections.push('caller-poison');

    for (let request = 0; request < 21; request++) {
      const value = await observed.read();

      assert.deepEqual(value!.collections, ['workspaces', 'tasks']);

      value!.collections.length = 0;
    }

    assert.equal(
      capabilityCalls,
      1,
      '21 page admissions share one positive capability observation',
    );

    observationClock = 59_000;
    await observed.read();

    assert.equal(capabilityCalls, 1);

    observationClock = 60_000;
    await observed.read();

    assert.equal(capabilityCalls, 2, 'hits do not slide the fixed one-minute TTL');
  });

  test('coalesces capability reads while giving each waiter its own copy', async () => {
    const sharedResponse = deferred<PagingCapabilities>();
    let concurrentCalls = 0;

    const shared = new PagingCapabilityObservation(
      () => {
        concurrentCalls += 1;

        return sharedResponse.promise;
      },
      () => {},
    );

    const concurrent = Array.from({ length: 20 }, () => shared.read());

    sharedResponse.resolve(descriptor());

    const concurrentValues = await Promise.all(concurrent);

    assert.equal(concurrentCalls, 1);

    concurrentValues[0]!.collections.length = 0;

    assert.equal(
      concurrentValues[1]!.collections.length,
      2,
      'every coalesced waiter receives its own copy',
    );
  });

  test.each([404, 405, 401, 403, 429, 503])(
    'does not cache absent endpoints or capability errors HTTP %s',
    async (status) => {
      let failedCalls = 0;

      const failure = new PagingCapabilityObservation(
        async () => {
          failedCalls++;

          throw { status };
        },
        () => {},
      );

      for (let attempt = 0; attempt < 2; attempt++) {
        if (status === 404 || status === 405) assert.equal(await failure.read(), null);
        else
          await assert.rejects(
            failure.read(),
            (error: { status?: number }) => error.status === status,
          );
      }

      assert.equal(failedCalls, 2, 'errors and absent endpoints are never cached');
    },
  );

  test.each([
    { ...descriptor(), version: 2 },
    { ...descriptor(), defaultPageSize: 49 },
    { ...descriptor(), maxPageSize: 101 },
    { ...descriptor(), collections: null },
  ])('does not cache malformed capability descriptors %j', async (invalid) => {
    let malformedCalls = 0;

    const malformed = new PagingCapabilityObservation(
      async () => {
        malformedCalls++;

        return wireValue<PagingCapabilities>(invalid);
      },
      () => {},
    );

    await assert.rejects(malformed.read());
    await assert.rejects(malformed.read());
    assert.equal(malformedCalls, 2);
  });

  test('fences capability completion after owner replacement', async () => {
    let currentEpoch = 1;
    const heldCapability = deferred<PagingCapabilities>();
    const capturedEpoch = currentEpoch;

    const oldOwner = new PagingCapabilityObservation(
      () => heldCapability.promise,
      () => {
        if (currentEpoch !== capturedEpoch)
          throw new DOMException('Superseded owner', 'AbortError');
      },
    );

    const heldRead = oldOwner.read();

    currentEpoch++;
    heldCapability.resolve(descriptor());
    await assert.rejects(heldRead, (error: Error) => error.name === 'AbortError');
    await assert.rejects(oldOwner.read(), (error: Error) => error.name === 'AbortError');

    const newOwner = new PagingCapabilityObservation(
      async () => descriptor(),
      () => {},
    );

    assert.deepEqual(
      await newOwner.read(),
      descriptor(),
      'replacement instance cannot receive old-owner metadata',
    );
  });

  test('does not reuse stale capabilities after expiry failure', async () => {
    let expiredClock = 0;
    let expiredCalls = 0;

    const expired = new PagingCapabilityObservation(
      async () => {
        if (++expiredCalls > 1) throw { status: 503 };

        return descriptor();
      },
      () => {},
      () => expiredClock,
    );

    await expired.read();
    expiredClock = 60_000;
    await assert.rejects(expired.read(), (error: { status?: number }) => error.status === 503);
    await assert.rejects(expired.read(), (error: { status?: number }) => error.status === 503);

    assert.equal(expiredCalls, 3, 'expiry failure never returns stale observation');
  });
});
