import { failure } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { readPreparedCatalog } from '../../../src/services/readPreparedCatalog.ts';

describe('prepared catalog', () => {
  const pending = (delay: number) => ({
    status: 503,
    code: 'paging_catalog_preparing',
    retryAfterMs: delay,
  });

  test('waits only for explicit preparation then returns the catalog', async () => {
    const signal = new AbortController().signal;
    const delays: number[] = [];
    let reads = 0;

    const value = await readPreparedCatalog(
      async () => {
        if (++reads < 3) throw pending(5000);

        return [{ id: 1 }];
      },
      signal,
      async (delay) => {
        delays.push(delay);
      },
    );

    assert.deepEqual(value, [{ id: 1 }]);
    assert.equal(reads, 3);
    assert.deepEqual(delays, [5000, 5000]);
  });

  test.each([
    { status: 429, code: 'rate_limited', retryAfterMs: 5000 },
    { status: 401 },
    { status: 403 },
    { status: 409, code: 'paging_collection_changed' },
    { status: 503, code: 'paging_catalog_attention', retryAfterMs: 5000 },
    { status: 503, code: 'redis_unavailable', retryAfterMs: 5000 },
    { status: 503, code: 'paging_catalog_preparing' },
    pending(0),
    pending(NaN),
    pending(Infinity),
    pending(30_001),
    null,
    new Error('network failure'),
  ])('does not retry an unauthorized preparation failure %s', async (failure) => {
    const signal = new AbortController().signal;
    let count = 0;

    await assert.rejects(
      readPreparedCatalog(
        async () => {
          count++;

          throw failure;
        },
        signal,
        async () => {
          assert.fail('Not an authorized preparation retry');
        },
      ),
      (error) => error === failure,
    );

    assert.equal(count, 1);
  });

  test('bounds preparation by retry count', async () => {
    const signal = new AbortController().signal;
    const delays: number[] = [];
    let reads = 0;

    await assert.rejects(
      readPreparedCatalog(
        async () => {
          reads++;

          throw pending(5000);
        },
        signal,
        async (delay) => {
          delays.push(delay);
        },
      ),
      (error) => failure(error).code === 'paging_catalog_preparing',
    );

    assert.equal(reads, 4);
    assert.deepEqual(delays, [5000, 5000, 5000]);
  });

  test('bounds preparation by total wait budget', async () => {
    const signal = new AbortController().signal;
    const delays: number[] = [];
    let reads = 0;

    await assert.rejects(
      readPreparedCatalog(
        async () => {
          reads++;

          throw pending(20_000);
        },
        signal,
        async (delay) => {
          delays.push(delay);
        },
      ),
      (error) => failure(error).code === 'paging_catalog_preparing',
    );

    assert.equal(reads, 2);
    assert.deepEqual(delays, [20_000]);
  });

  test('does not read after cancellation during an injected wait', async () => {
    let reads = 0;
    const replaced = new AbortController();

    await assert.rejects(
      readPreparedCatalog(
        async () => {
          reads++;

          throw pending(5000);
        },
        replaced.signal,
        async () => {
          replaced.abort();
        },
      ),
      (error) => failure(error).name === 'AbortError',
    );

    assert.equal(reads, 1, 'Replaced workspace must not dispatch another read');
  });

  test('aborts the actual preparation delay', async () => {
    let reads = 0;
    const cancelled = new AbortController();

    const waiting = readPreparedCatalog(async () => {
      reads++;

      throw pending(5000);
    }, cancelled.signal);

    setTimeout(() => cancelled.abort(), 5);
    await assert.rejects(waiting, (error) => failure(error).name === 'AbortError');

    assert.equal(reads, 1);
  });

  test('rejects a result that arrives after cancellation', async () => {
    const late = new AbortController();

    await assert.rejects(
      readPreparedCatalog(async () => {
        late.abort();

        return [];
      }, late.signal),
      (error) => failure(error).name === 'AbortError',
    );
  });
});
