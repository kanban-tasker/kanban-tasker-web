import { failure } from '../../support/transport';

import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test('durable deletion preserves recovery and fences stale owners without rediscovery', async ({
  context,
  page,
  vite,
  origin,
}) => {
  test.setTimeout(90_000);

  const html = await vite.transformIndexHtml(
    '/deletion-fixture',
    '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/tests/fixtures/deletionRecovery.tsx"></script></body></html>',
  );

  await context.addInitScript((url: string) => {
    window._env_ = { VITE_API_BASE_URL: url };
  }, origin);

  let operation:
    | {
        operationId: string;
        state: string;
        deleted: boolean;
        failureCode: null;
        retryAfterSeconds: number;
        statusReceipt: null;
      }
    | {
        state: string;
        retryAfterSeconds: number;
        operationId: string;
        deleted: boolean;
        failureCode: null;
        statusReceipt: null;
      }
    | {
        state: string;
        deleted: boolean;
        retryAfterSeconds: number;
        warnings: string[];
        operationId: string;
        failureCode: null;
        statusReceipt: null;
      }
    | {
        state: string;
        deleted: boolean;
        retryAfterSeconds: number;
        operationId: string;
        failureCode: null;
        statusReceipt: null;
      }
    | null = null;

  let createCount = 0;
  let statusCount = 0;
  let acknowledgeCount = 0;
  let discoveryCount = 0;
  let capabilitiesStatus = 200;
  let capabilitiesCode: string | null = null;
  let heldCurrent: Promise<unknown> | null = null;
  let currentAdmission: ((value?: void) => void) | null = null;
  let heldAcknowledgement: Promise<void> | null = null;
  let acknowledgementAdmission: (() => void) | null = null;

  const pending = {
    operationId: 'operation-one',
    state: 'pending',
    deleted: false,
    failureCode: null,
    retryAfterSeconds: 30,
    statusReceipt: null,
  };

  await context.route('**/*', async (route: Route) => {
    const path = new URL(route.request().url());

    if (path.origin !== origin) return route.abort();

    if (route.request().resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html });

    if (!path.pathname.startsWith('/api/')) return route.continue();

    const json = (
      value:
        | {
            operationId: string;
            state: string;
            deleted: boolean;
            failureCode: null;
            retryAfterSeconds: number;
            statusReceipt: null;
          }
        | { version: number; durableDeletion: boolean; code?: undefined }
        | { code: string; version?: undefined; durableDeletion?: undefined }
        | { version?: undefined; durableDeletion?: undefined; code?: undefined }
        | null,
      status = 200,
    ) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: status === 429 ? { 'Retry-After': '120' } : {},
        body: JSON.stringify(value),
      });

    if (path.pathname.endsWith('/capabilities')) {
      discoveryCount++;

      return json(
        capabilitiesStatus === 200
          ? { version: 1, durableDeletion: true }
          : capabilitiesCode
            ? { code: capabilitiesCode }
            : {},
        capabilitiesStatus,
      );
    }

    if (path.pathname.endsWith('/current')) {
      discoveryCount++;
      currentAdmission?.();
      currentAdmission = null;

      const current = operation;

      if (heldCurrent) await heldCurrent;

      return current ? json(current) : json({ code: 'account_deletion_operation_not_found' }, 404);
    }

    if (path.pathname.endsWith('/acknowledge')) {
      let saved;

      try {
        saved = await route
          .request()
          .frame()
          .evaluate(() =>
            Object.keys(localStorage)
              .filter((key) => key.startsWith('kanban:deletion-recovery:'))
              .map((key) => JSON.parse(localStorage.getItem(key)!)),
          );
      } catch (error) {
        if (/destroyed|closed/.test(failure(error).message!)) return route.abort().catch(() => {});

        throw error;
      }

      assert.ok(saved.some((marker) => marker.operationId === operation!.operationId));

      acknowledgeCount++;
      const acknowledged = operation;
      acknowledgementAdmission?.();
      acknowledgementAdmission = null;
      if (heldAcknowledgement) await heldAcknowledgement;

      return json(acknowledged);
    }

    if (path.pathname.endsWith('/status')) {
      statusCount++;

      assert.deepEqual(JSON.parse(route.request().postData()!), {});

      return json(operation);
    }

    if (path.pathname.endsWith('/operations')) {
      createCount++;
      operation = pending;

      return json(operation, 202);
    }

    return json({ code: 'unexpected_fixture_route' }, 500);
  });

  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));

  const fixedTime = new Date('2026-09-27T12:00:00Z');

  // No application timers exist yet. Install in the past so control-plane
  // latency cannot make pauseAt target an instant the running clock has passed.
  await page.clock.install({ time: new Date(fixedTime.getTime() - 60_000) });
  await page.clock.pauseAt(fixedTime);

  const initialDiscovery = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/current'),
  );

  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await initialDiscovery;

  const discoveryBeforeCallbackChange = discoveryCount;

  for (const version of [1, 2, 3]) {
    await page.evaluate((value) => window.deletionFixture.setCallbackVersion(value), version);
    await page.waitForFunction(
      (value) =>
        document.querySelector<HTMLElement>('[data-testid="callback-version"]')?.textContent ===
        String(value),
      version,
    );
    await page.waitForTimeout(100);

    assert.equal(
      discoveryCount,
      discoveryBeforeCallbackChange,
      'Changing only the completion callback must not repeat deletion discovery',
    );
  }

  await page.getByRole('button', { name: 'Delete fixture account', exact: true }).click();
  await page.getByRole('dialog').waitFor();

  assert.equal(await page.getByTestId('completed').textContent(), '0');
  assert.equal(createCount, 1);

  await page.waitForFunction(
    () => !document.querySelector<HTMLElement>('[aria-label="Checking deletion status"]'),
  );

  assert.ok(acknowledgeCount > 0);

  await page.evaluate(async () => {
    await window.deletionFixture.begin('DELETE', false).catch(() => {});
  });

  assert.equal(createCount, 1);
  assert.equal(statusCount, 0);

  await page.evaluate(() => window.deletionFixture.setAccount(''));
  await page.getByText('Account deletion is not yet confirmed.', { exact: false }).waitFor();

  assert.equal(await page.getByRole('dialog').count(), 0);

  const discoveryBeforeRestart = discoveryCount;

  await page.evaluate(() => window.deletionFixture.setAccount('kanban:1'));
  await page.getByRole('dialog').waitFor();
  await page.reload();
  await page.getByRole('dialog').waitFor();

  assert.equal(createCount, 1);
  assert.equal(discoveryCount, discoveryBeforeRestart);

  await page.clock.fastForward(29_999);

  assert.equal(statusCount, 0);
  assert.equal(discoveryCount, discoveryBeforeRestart);

  let releaseAcknowledgement!: () => void;
  heldAcknowledgement = new Promise<void>((resolve) => {
    releaseAcknowledgement = resolve;
  });
  const acknowledgementEntered = new Promise<void>((resolve) => {
    acknowledgementAdmission = resolve;
  });

  await page.clock.fastForward(1);
  await page.waitForFunction(() =>
    document.querySelector<HTMLElement>('[aria-label="Checking deletion status"]'),
  );
  await acknowledgementEntered;
  operation = { ...pending, state: 'reconciliation_required', retryAfterSeconds: 0 };
  await page.clock.fastForward(30_000);
  releaseAcknowledgement();
  heldAcknowledgement = null;

  // Advancing the browser clock does not finish intercepted network responses.
  // Wait for the held acknowledgement to persist its next retry before ticking it.
  await page.waitForFunction(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('kanban:deletion-recovery:'))
      .some((key) => JSON.parse(localStorage.getItem(key)!).retryAt === Date.now() + 30_000),
  );
  assert.equal(statusCount, 1);
  await page.clock.fastForward(29_999);
  assert.equal(statusCount, 1);
  await page.clock.fastForward(1);
  await page.getByText('This deletion needs support review.', { exact: false }).waitFor();
  assert.equal(statusCount, 2);

  const stopped = statusCount;

  await page.clock.fastForward(300_000);

  assert.equal(statusCount, stopped);
  assert.equal(await page.getByTestId('completed').textContent(), '0');

  operation = {
    ...pending,
    state: 'completed',
    deleted: true,
    retryAfterSeconds: 0,
    warnings: ['Cancel the subscription in the App Store.'],
  };
  await page.evaluate(() => sessionStorage.setItem('fixture-cleanup-fails', 'true'));
  await page.reload();
  await page.getByText('Fixture cleanup interrupted', { exact: false }).waitFor();

  assert.equal(await page.getByTestId('completed').textContent(), '0');

  const discoveryBeforePendingCallbackChange = discoveryCount;

  await page.evaluate(() => window.deletionFixture.setCallbackVersion(4));
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLElement>('[data-testid="callback-version"]')?.textContent === '4',
  );
  await page.waitForTimeout(100);

  assert.equal(discoveryCount, discoveryBeforePendingCallbackChange);
  assert.equal(await page.getByTestId('completed').textContent(), '0');

  await page.evaluate(() => {
    sessionStorage.removeItem('fixture-cleanup-fails');

    const key = Object.keys(localStorage).find((key) =>
      key.startsWith('kanban:deletion-recovery:'),
    );
    const saved = JSON.parse(localStorage.getItem(key!)!);

    if (!saved.completion) throw Error('Confirmed completion must survive cleanup failure');

    saved.startedAt = 0;
    localStorage.setItem(key!, JSON.stringify(saved));
  });
  capabilitiesStatus = 503;
  await page.reload();
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('[data-testid="completed"]')?.textContent === '1',
  );

  assert.equal(createCount, 1);

  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('kanban:deletion-recovery:')),
    ),
    false,
  );

  assert.match(
    (await page.getByTestId('completion-message').textContent()!)!,
    /Cancel the subscription in the App Store/,
  );

  assert.equal(await page.evaluate(() => window.deletionFixture.delayedOwner()), true);
  assert.equal(await page.evaluate(() => window.deletionFixture.delayedOwner(true)), true);
  assert.equal(createCount, 1);

  for (const status of [401, 403, 503, 404]) {
    capabilitiesStatus = status;
    capabilitiesCode = 'unavailable';

    assert.equal(
      await page.evaluate(() =>
        window.deletionFixture.capabilities().then(
          () => false,
          () => true,
        ),
      ),
      true,
    );
  }

  capabilitiesStatus = 404;
  capabilitiesCode = null;

  assert.equal(await page.evaluate(() => window.deletionFixture.capabilities()), false);

  capabilitiesStatus = 429;
  capabilitiesCode = 'rate_limited';
  operation = null;
  await page.evaluate((backend) => {
    const key = `kanban:deletion-recovery:v1:${encodeURIComponent(backend)}:${encodeURIComponent('kanban:1')}`;

    localStorage.setItem(
      key,
      JSON.stringify({
        backend,
        accountKey: 'kanban:1',
        operationId: null,
        startedAt: Date.now(),
        retryAt: 0,
      }),
    );
  }, origin);
  await page.reload();
  await page.waitForFunction(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('kanban:deletion-recovery:'))
      .some((key) => JSON.parse(localStorage.getItem(key)!).retryAt > Date.now()),
  );

  const throttledDiscovery = discoveryCount;
  const throttledStatus = statusCount;

  await page.reload();
  await page.getByRole('dialog').waitFor();
  await page.clock.fastForward(60_000);

  assert.equal(discoveryCount, throttledDiscovery);
  assert.equal(statusCount, throttledStatus);
  assert.equal(createCount, 1);
  assert.deepEqual(errors, []);

  // A held response uses the latest callback, without retiring its unchanged owner.
  await page.evaluate(() => localStorage.clear());
  capabilitiesStatus = 200;
  capabilitiesCode = null;
  operation = { ...pending, state: 'completed', deleted: true, retryAfterSeconds: 0 };

  let releaseCurrent!: (value?: void) => void;

  heldCurrent = new Promise((resolve) => {
    releaseCurrent = resolve;
  });

  const heldDiscovery = new Promise((resolve) => {
    currentAdmission = resolve;
  });

  await page.reload();
  await heldDiscovery;

  const discoveryBeforeHeldCallbackChange = discoveryCount;

  await page.evaluate(() => window.deletionFixture.setCallbackVersion(7));
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLElement>('[data-testid="callback-version"]')?.textContent === '7',
  );
  await page.waitForTimeout(100);

  assert.equal(discoveryCount, discoveryBeforeHeldCallbackChange);

  releaseCurrent();
  heldCurrent = null;
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('[data-testid="completed"]')?.textContent === '1',
  );

  assert.equal(await page.getByTestId('completed-version').textContent(), '7');

  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('kanban:deletion-recovery:')),
    ),
    false,
  );

  // Account loss still cancels a held old-owner completion and cannot save its marker.
  heldCurrent = new Promise((resolve) => {
    releaseCurrent = resolve;
  });

  const oldOwnerDiscovery = new Promise((resolve) => {
    currentAdmission = resolve;
  });

  await page.reload();
  await oldOwnerDiscovery;
  await page.evaluate(() => window.deletionFixture.setAccount(''));
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('[data-testid="account"]')?.textContent === '',
  );
  releaseCurrent();
  heldCurrent = null;
  await page.waitForTimeout(100);

  assert.equal(await page.getByTestId('completed').textContent(), '0');

  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('kanban:deletion-recovery:')),
    ),
    false,
  );

  // Replacing the API for the same account also fences the old discovery controller.
  heldCurrent = new Promise((resolve) => {
    releaseCurrent = resolve;
  });

  const oldApiDiscovery = new Promise((resolve) => {
    currentAdmission = resolve;
  });

  await page.reload();
  await oldApiDiscovery;
  operation = null;
  heldCurrent = null;

  const newApiDiscovery = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/current') && response.status() === 404,
  );

  await page.evaluate(() => window.deletionFixture.replaceApi());
  await newApiDiscovery;
  releaseCurrent();
  await page.waitForTimeout(100);

  assert.equal(await page.getByTestId('completed').textContent(), '0');

  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('kanban:deletion-recovery:')),
    ),
    false,
  );

  assert.equal(createCount, 1);
  assert.deepEqual(errors, []);
});
