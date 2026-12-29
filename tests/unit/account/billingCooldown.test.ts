import type { BillingCheckoutFinalizeResponse } from '../../../src/models/kanban';
import { wireValue } from '../../support/transport';
import { memoryStorage } from '../../support/storage';

import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import {
  BillingReadCooldownError,
  BillingReadCoordinator,
  parseRetryAfter,
} from '../../../src/features/billing/BillingReadCoordinator.ts';

import {
  BillingCheckoutConfirmation,
  checkoutFulfillmentConfirmed,
} from '../../../src/features/billing/BillingCheckoutConfirmation.ts';

describe('billing cooldown and checkout confirmation', () => {
  const freshRead = async () => 'fresh-authority';

  test('coalesces access reads and respects per-route cooldown through expiry', async () => {
    let now = 1000;
    let calls = 0;
    let resolve!: (value: unknown) => void;
    const reads = new BillingReadCoordinator(() => now);

    const load = () => {
      calls++;

      return new Promise((r) => {
        resolve = r;
      });
    };

    const a = reads.read('/overview', load);
    const b = reads.read('/overview', load);

    assert.equal(calls, 1);

    resolve('fresh');

    assert.deepEqual(await Promise.all([a, b]), ['fresh', 'fresh']);

    await reads.throttle('/overview', 2000);
    await assert.rejects(reads.read('/overview', load), BillingReadCooldownError);

    assert.equal(calls, 1);
    assert.equal(await reads.read('/plans', async () => 'catalog'), 'catalog');

    now = 3001;

    assert.equal(
      await reads.read('/overview', async () => {
        calls++;

        return 'new-authority';
      }),
      'new-authority',
    );

    assert.equal(calls, 2);

    await reads.throttle('/overview', Infinity);
    now += 60001;

    assert.equal(await reads.read('/overview', async () => 'recovered'), 'recovered');
  });

  test('parses Retry-After with bounded fallbacks', () => {
    assert.equal(parseRetryAfter('30'), 30000);
    assert.equal(parseRetryAfter(null), 60000);
    assert.equal(parseRetryAfter('9'.repeat(400)), 60000);
    assert.equal(parseRetryAfter('86400'), 60000);
    assert.equal(parseRetryAfter('Wed, 01 Jan 2098 00:00:00 GMT'), 60000);
    assert.equal(parseRetryAfter('invalid'), 60000);
  });

  test('persists cooldown across reload without sliding expiry', async () => {
    let now = 100_000;
    const persistedValues = new Map<string, string>();
    const storage = memoryStorage(persistedValues);
    const persistence = { storage, key: 'disposable-account' };
    const beforeReload = new BillingReadCoordinator(() => now, persistence);

    await beforeReload.throttle('/overview', 30_000);

    const afterReload = new BillingReadCoordinator(() => now, persistence);
    let resumedReads = 0;

    const freshRead = async () => {
      resumedReads++;

      return 'fresh-authority';
    };

    await assert.rejects(afterReload.read('/overview', freshRead), BillingReadCooldownError);

    assert.equal(resumedReads, 0, 'reload must not send a read during the persisted cooldown');
    assert.equal(await afterReload.read('/plans', async () => 'catalog'), 'catalog');

    now += 30_001;

    assert.equal(await afterReload.read('/overview', freshRead), 'fresh-authority');
    assert.equal(resumedReads, 1, 'expiry requires a new successful access read');

    assert.equal(
      persistedValues.size,
      1,
      "expired state is ignored without deleting another tab's new write",
    );
  });

  test('ignores corrupt persisted deadlines', async () => {
    const now = 100_000;
    const storage = memoryStorage(new Map());
    const persistence = { storage, key: 'disposable-account' };
    for (const corrupt of ['invalid', 'Infinity', '-1', String(now + 1_000_000)]) {
      storage.setItem('disposable-account:access', corrupt);

      const recovered = new BillingReadCoordinator(() => now, persistence);

      assert.equal(await recovered.read('/overview', async () => 'fresh'), 'fresh');
    }
  });

  test('keeps in-memory cooldown when storage is denied', async () => {
    const now = 100_000;

    const deniedStorage = {
      getItem() {
        throw new Error('storage denied');
      },
      setItem() {
        throw new Error('storage denied');
      },
      removeItem() {
        throw new Error('storage denied');
      },
    };

    const memoryOnly = new BillingReadCoordinator(() => now, {
      storage: deniedStorage,
      key: 'denied',
    });

    await memoryOnly.throttle('/overview', 2000);
    await assert.rejects(memoryOnly.read('/overview', freshRead), BillingReadCooldownError);
  });

  test('scopes account cooldown to backend, identity and route', async () => {
    const storage = memoryStorage(new Map());

    vi.stubGlobal('window', { localStorage: storage, sessionStorage: storage });

    try {
      await BillingReadCoordinator.forAccount('http://local.test', 'account-a').throttle(
        '/overview',
        30_000,
      );

      const recreated = BillingReadCoordinator.forAccount('http://local.test', 'account-a');

      await assert.rejects(recreated.read('/overview', freshRead), BillingReadCooldownError);

      assert.equal(
        await BillingReadCoordinator.forAccount('http://local.test', 'account-b').read(
          '/overview',
          freshRead,
        ),
        'fresh-authority',
      );

      assert.equal(
        await BillingReadCoordinator.forAccount('https://staging.test', 'account-a').read(
          '/overview',
          freshRead,
        ),
        'fresh-authority',
      );

      assert.equal(await recreated.read('/plans', async () => 'catalog'), 'catalog');

      await recreated.throttle('/plans', 5000);

      await assert.rejects(
        BillingReadCoordinator.forAccount('http://local.test', 'account-a').read(
          '/plans',
          freshRead,
        ),
        BillingReadCooldownError,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('isolates fallback cooldown across tabs without Web Locks', async () => {
    // Browsers without Web Locks preserve reload pacing in isolated tab storage.
    const sharedFallbackValues = new Map<string, string>();
    const makeStorage = memoryStorage;
    const tabOneStorage = makeStorage(new Map());
    const tabTwoStorage = makeStorage(new Map());
    const sharedFallbackStorage = makeStorage(sharedFallbackValues);

    vi.stubGlobal('window', {
      localStorage: sharedFallbackStorage,
      sessionStorage: tabOneStorage,
    });

    try {
      await BillingReadCoordinator.forAccount('https://fallback.test', 'account-a').throttle(
        '/overview',
        30_000,
      );
      window.sessionStorage = tabTwoStorage;
      await BillingReadCoordinator.forAccount('https://fallback.test', 'account-a').throttle(
        '/overview',
        2000,
      );
      window.sessionStorage = tabOneStorage;

      const tabOneReload = BillingReadCoordinator.forAccount('https://fallback.test', 'account-a');

      await assert.rejects(
        tabOneReload.read('/overview', freshRead),
        (error) => error instanceof BillingReadCooldownError && error.retryAfterMs > 20_000,
      );

      assert.equal(
        sharedFallbackValues.size,
        0,
        'uncoordinated tabs must not overwrite shared cooldown state',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('prevents an older shorter deadline from overwriting a longer locked deadline', async () => {
    let now = 100_000;
    const storage = memoryStorage(new Map());
    const persistence = { storage, key: 'disposable-account' };

    // Simulate separate browser tabs queued behind the same Web Lock.
    const pendingLocks: (() => void)[] = [];

    const queuedLock: LockManager['request'] = <T>(
      _name: string,
      options: LockOptions | LockGrantedCallback<T>,
      callback?: LockGrantedCallback<T>,
    ) =>
      new Promise<T>((resolve, reject) => {
        const action = callback ?? (options as LockGrantedCallback<T>);

        pendingLocks.push(() => {
          try {
            resolve(action(null));
          } catch (error) {
            reject(error);
          }
        });
      });

    const lockedPersistence = {
      ...persistence,
      key: 'shared-tabs',
      locks: { request: queuedLock },
    };

    const shorter = new BillingReadCoordinator(() => now, lockedPersistence).throttle(
      '/overview',
      2000,
    );

    const longer = new BillingReadCoordinator(() => now, lockedPersistence).throttle(
      '/overview',
      30_000,
    );

    // A shorter response queued first may persist after a longer response from another tab.
    pendingLocks[1]();
    pendingLocks[0]();
    await Promise.all([shorter, longer]);

    assert.equal(Number(storage.getItem('shared-tabs:access')), now + 30_000);

    const reloadedTab = new BillingReadCoordinator(() => now, lockedPersistence);

    now += 2500;
    await assert.rejects(reloadedTab.read('/overview', freshRead), BillingReadCooldownError);
  });

  test('coalesces checkout confirmation and never replays a pending result', async () => {
    const confirmations = new BillingCheckoutConfirmation();
    let sends = 0;
    let complete!: (value: BillingCheckoutFinalizeResponse) => void;

    const send = () => {
      sends++;

      return new Promise<BillingCheckoutFinalizeResponse>((resolve) => {
        complete = resolve;
      });
    };

    const accountAttempt = confirmations.confirm('stripe', 'session', send);
    const aiAttempt = confirmations.confirm('stripe', 'session', send);

    assert.equal(sends, 1);

    complete(wireValue({ fulfilled: false, checkoutMode: 'payment' }));

    assert.equal((await accountAttempt).fulfilled, false);
    assert.equal(await accountAttempt, await aiAttempt);

    await confirmations.confirm('stripe', 'session', send);

    assert.equal(sends, 1, 'navigation after a pending result must not replay a mutation');
  });

  test('requires explicit fresh retry after a failed checkout confirmation', async () => {
    const confirmations = new BillingCheckoutConfirmation();
    let failures = 0;

    const fail = () => {
      failures++;

      return Promise.reject(new Error('test failure'));
    };

    await assert.rejects(confirmations.confirm('stripe', 'failed', fail));
    await assert.rejects(confirmations.confirm('stripe', 'failed', fail));

    assert.equal(failures, 1, 'failed mutations also wait for explicit fresh page retry');
  });

  test('requires a positive purchased credit grant for top-up fulfillment', () => {
    for (const creditGrant of [
      null,
      {},
      { grantType: 'purchased_topup', creditsGranted: 0 },
      { grantType: 'purchased_topup', creditsGranted: -1 },
      { grantType: 'bonus', creditsGranted: 500 },
    ]) {
      assert.equal(
        checkoutFulfillmentConfirmed(
          wireValue({ fulfilled: true, checkoutMode: 'payment', creditGrant }),
          'topup',
        ),
        false,
      );
    }

    assert.equal(
      checkoutFulfillmentConfirmed(
        wireValue({
          fulfilled: true,
          checkoutMode: 'payment',
          creditGrant: { grantType: 'purchased_topup', creditsGranted: 500 },
        }),
        'topup',
      ),
      true,
    );
  });

  test('recognizes fulfilled subscriptions', () => {
    assert.equal(
      checkoutFulfillmentConfirmed(
        wireValue({ fulfilled: true, checkoutMode: 'subscription' }),
        'subscription',
      ),
      true,
    );
  });
});
