import { installGoogleIdentityMock } from '../../support/googleIdentityMock';

import { test, type Page, type Route } from '../../support/playwright';
import { expect } from '@playwright/test';

for (const [status, code] of [[503, 'google_sign_in_unavailable'], [503, 'other_failure'], [400, 'google_sign_in_unavailable']] as const) {
  test(`Google challenge failure ${status}/${code} preserves alternative providers without retries`, async ({ page, context, origin }) => {
    let challenges = 0;
    const external: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.addInitScript(() => {
      window._env_ = { VITE_GOOGLE_SIGN_IN_ENABLED: 'true', VITE_GOOGLE_CLIENT_ID: '000000000000-synthetic-client.apps.googleusercontent.com' };
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.pathname === '/mock-google-challenge') {
        challenges++;
        return route.fulfill({ status, json: { code, detail: 'Unrelated authentication failure' } });
      }
      return route.continue();
    });
    await page.goto(`${origin}/tests/fixtures/googleSignInError.html?challengeStatus=${status}`);
    const unavailable = status === 503 && code === 'google_sign_in_unavailable';
    await expect(page.getByRole('alert')).toContainText(unavailable ? 'Google sign-in is unavailable in this environment.' : 'Unrelated authentication failure');
    if (unavailable) {
      const fallback = page.getByRole('button', { name: 'Continue with Google', exact: true });
      await expect(fallback).toBeDisabled();
      const mark = fallback.locator('img');
      await expect(mark).toBeVisible();
      await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    } else {
      await expect(page.getByText('Google sign-in is unavailable in this environment.', { exact: false })).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Continue with Microsoft', exact: true }).click();
    await page.getByRole('button', { name: 'Continue with Apple', exact: true }).click();
    await expect(page.getByLabel('Microsoft attempts')).toHaveText('1');
    await expect(page.getByLabel('Apple attempts')).toHaveText('1');
    await page.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    expect(challenges).toBe(1);
    expect(await page.evaluate(() => window.__googleInitializeCount ?? 0)).toBe(0);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('google sign in error', async ({ browser, origin }) => {
  test.setTimeout(900_000);

  const context = await browser.newContext();

  await context.route('https://accounts.google.com/mock-button-frame', async (route: Route) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.fulfill({
      body: '<!doctype html><title>Google button ready</title>',
      contentType: 'text/html',
    });
  });

  await context.route('https://accounts.google.com/gsi/client', (route: Route) =>
    route.fulfill({
      body: '(' + installGoogleIdentityMock.toString() + ')()',
      contentType: 'application/javascript',
    }),
  );
  await context.route(`${origin}/mock-google-exchange*`, (route: Route) => {
    const code = new URL(route.request().url()).searchParams.get('code');
    const denied = code === 'environment_access_denied';

    return route.fulfill({
      body: JSON.stringify({
        code: denied ? 'environment_access_denied' : 'account_link_required',
        message: denied
          ? 'This environment is restricted.'
          : 'An account already uses this verified email.',
      }),
      contentType: 'application/json',
      status: denied ? 403 : 409,
    });
  });

  try {
    const page = await context.newPage();
    const pageErrors: string[] = [];

    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${origin}/tests/fixtures/googleSignInError.html`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    const googleButton = page.frameLocator('iframe[title="Google sign-in"]').getByRole('button', { name: 'Continue with Google' });

    const initialState = await page.evaluate(() => ({
      challenges: window.__googleChallengeCount || 0,
      loading: Boolean(
        document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]'),
      ),
      providerLabelVisible: Array.from(document.querySelectorAll<HTMLButtonElement>('button')).some(
        (button) => button.textContent?.trim() === 'Continue with Google',
      ),
    }));

    if (
      initialState.challenges !== 0 ||
      !initialState.loading ||
      initialState.providerLabelVisible
    ) {
      throw new Error(
        `Google sign-in did not retain its neutral bootstrap state: ${JSON.stringify(initialState)}`,
      );
    }

    try {
      await page.waitForFunction(
        () => window.__googleChallengeCount === 1 && window.__googleButtonOptions,
      );

      const pendingHandoff = await page.evaluate(() => {
        const iframe = document.querySelector<HTMLElement>(
          '[aria-label="Continue with Google"] iframe',
        );
        const mount = iframe?.closest<HTMLElement>('[aria-label="Continue with Google"]');

        return {
          placeholderVisible: Boolean(
            document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]'),
          ),
          providerOpacity: mount ? getComputedStyle(mount).opacity : null,
        };
      });

      if (!pendingHandoff.placeholderVisible || pendingHandoff.providerOpacity !== '0') {
        throw new Error(
          `Google provider was exposed before its iframe completed loading: ${JSON.stringify(pendingHandoff)}`,
        );
      }

      await page.waitForFunction(() => {
        const iframe = document.querySelector<HTMLElement>(
          '[aria-label="Continue with Google"] iframe',
        );
        const mount = iframe?.closest<HTMLElement>('[aria-label="Continue with Google"]');

        return mount && getComputedStyle(mount).opacity === '1';
      });

      const buttonOptions = await page.evaluate(() => window.__googleButtonOptions);

      if (
        buttonOptions.size !== 'medium' ||
        buttonOptions.text !== 'continue_with' ||
        buttonOptions.theme !== 'outline' ||
        buttonOptions.width <= 240
      ) {
        throw new Error(
          `Login-page GIS did not use the generic Continue with Google presentation: ${JSON.stringify(buttonOptions)}`,
        );
      }

      const googleMountStyles = await page
        .locator('[aria-label="Continue with Google"]')
        .evaluate((element) => {
          const styles = getComputedStyle(element);
          const outline = getComputedStyle(element, '::after');
          const transportBounds = element.firstElementChild?.getBoundingClientRect();
          const bounds = element.getBoundingClientRect();

          return {
            borderRadius: styles.borderRadius,
            height: styles.height,
            overflow: styles.overflow,
            outline: outline.borderRightWidth,
            outlinePointerEvents: outline.pointerEvents,
            transportScaled: transportBounds ? transportBounds.height === bounds.height : null,
          };
        });

      if (
        googleMountStyles.height !== '40px' ||
        googleMountStyles.borderRadius !== '4px' ||
        googleMountStyles.overflow !== 'hidden' ||
        googleMountStyles.outline !== '1px' ||
        googleMountStyles.outlinePointerEvents !== 'none' ||
        googleMountStyles.transportScaled !== true
      ) {
        throw new Error(
          `Login-page GIS did not retain its stable action boundary: ${JSON.stringify(googleMountStyles)}`,
        );
      }

      const initialRenderCount = await page.evaluate(
        () => window.__googleButtonOptionsHistory.length,
      );

      await page.setViewportSize({ height: 900, width: 390 });
      await page.waitForFunction((previousRenderCount) => {
        const history: Window['__googleButtonOptionsHistory'] =
          window.__googleButtonOptionsHistory || [];
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        if (history.length <= previousRenderCount || !mount) return false;

        const visualWidth = Math.min(
          400,
          Math.max(1, Math.floor(mount.getBoundingClientRect().width)),
        );

        const expectedProviderWidth = Math.min(400, Math.ceil(visualWidth / 1.25) + 2);

        return history.at(-1)?.width === expectedProviderWidth;
      }, initialRenderCount);
      await page.waitForFunction(() => {
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        return (
          mount?.childElementCount === 1 &&
          !document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]')
        );
      });

      const narrowRenderCount = await page.evaluate(
        () => window.__googleButtonOptionsHistory.length,
      );

      await page.setViewportSize({ height: 900, width: 1280 });
      await page.waitForFunction((previousRenderCount) => {
        const history: Window['__googleButtonOptionsHistory'] =
          window.__googleButtonOptionsHistory || [];
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        if (history.length <= previousRenderCount || !mount) return false;

        const visualWidth = Math.min(
          400,
          Math.max(1, Math.floor(mount.getBoundingClientRect().width)),
        );

        const expectedProviderWidth = Math.min(400, Math.ceil(visualWidth / 1.25) + 2);

        return history.at(-1)?.width === expectedProviderWidth;
      }, narrowRenderCount);
      await page.waitForFunction(() => {
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        return (
          mount?.childElementCount === 1 &&
          !document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]')
        );
      });

      const settledRenderCount = await page.evaluate(
        () => window.__googleButtonOptionsHistory.length,
      );

      await page.setViewportSize({ height: 900, width: 390 });
      await page.waitForFunction(
        (previousRenderCount) =>
          (window.__googleButtonOptionsHistory || []).length > previousRenderCount,
        settledRenderCount,
      );
      await page.setViewportSize({ height: 900, width: 1280 });
      await page.waitForTimeout(50);

      const cancelledResizeState = await page.evaluate(() => {
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        return {
          childCount: mount?.childElementCount ?? 0,
          placeholderVisible: Boolean(
            document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]'),
          ),
        };
      });

      if (cancelledResizeState.childCount > 1 && !cancelledResizeState.placeholderVisible) {
        throw new Error(
          `A cancelled Google resize exposed its pending provider: ${JSON.stringify(cancelledResizeState)}`,
        );
      }

      await page.waitForFunction(() => {
        const mount = document.querySelector<HTMLElement>('[aria-label="Continue with Google"]');

        return (
          mount?.childElementCount === 1 &&
          !document.querySelector<HTMLElement>('[aria-label="Loading Google sign-in"]')
        );
      });

      const responsiveInitialization = await page.evaluate(() => ({
        challenges: window.__googleChallengeCount,
        initializations: window.__googleInitializeCount,
        renders: window.__googleButtonOptionsHistory.length,
      }));

      if (
        responsiveInitialization.challenges !== 1 ||
        responsiveInitialization.initializations !== 1 ||
        responsiveInitialization.renders < 3
      ) {
        throw new Error(
          `Responsive Google rendering recreated its auth operation: ${JSON.stringify(responsiveInitialization)}`,
        );
      }

      await googleButton.click();
    } catch (error) {
      throw new Error(
        `Google button did not render. Page errors: ${pageErrors.join(' | ') || 'none'}`,
        { cause: error },
      );
    }

    const alerts = page.getByRole('alert');

    await alerts.first().waitFor();

    if ((await alerts.count()) !== 1) {
      throw new Error(`Expected exactly one Google sign-in alert, found ${await alerts.count()}.`);
    }

    const message = await alerts.first().innerText();

    if (!message.includes('Sign in with Microsoft or Apple, then link Google')) {
      throw new Error(`The account-link guidance was not shown: ${message}`);
    }

    if (message.includes('The request could not be completed')) {
      throw new Error('The generic Google error was rendered with the account-link guidance.');
    }

    const recoveryButton = page.getByRole('button', { name: 'Refresh Google sign-in' });

    await recoveryButton.waitFor();

    if ((await recoveryButton.count()) !== 1) {
      throw new Error(
        `Expected one consistent Google recovery action, found ${await recoveryButton.count()}.`,
      );
    }

    await assertRecoveryGeometry(page);

    if ((await page.getByText('Google sign-in needs a fresh secure request.').count()) !== 0) {
      throw new Error('The technical Google challenge-recovery message remained visible.');
    }

    const stableInitialization = await page.evaluate(() => ({
      challenges: window.__googleChallengeCount,
      initializations: window.__googleInitializeCount,
    }));

    if (stableInitialization.challenges !== 1 || stableInitialization.initializations !== 1) {
      throw new Error(
        `Signing-state rerenders recreated Google GIS: ${JSON.stringify(stableInitialization)}`,
      );
    }

    const deniedPage = await context.newPage();

    await deniedPage.goto(
      `${origin}/tests/fixtures/googleSignInError.html?errorCode=environment_access_denied`,
      { waitUntil: 'domcontentloaded', timeout: 30_000 },
    );
    await expect(deniedPage.frameLocator('iframe[title="Google sign-in"]').getByRole('button')).toBeVisible();
    await expect(deniedPage.getByRole('status', { name: 'Loading Google sign-in' })).toHaveCount(0);
    await deniedPage.frameLocator('iframe[title="Google sign-in"]').getByRole('button', { name: 'Continue with Google' }).click();

    const deniedAlerts = deniedPage.getByRole('alert');

    await deniedAlerts.first().waitFor();

    if ((await deniedAlerts.count()) !== 1) {
      throw new Error(
        `Expected exactly one environment-access alert, found ${await deniedAlerts.count()}.`,
      );
    }

    const deniedMessage = await deniedAlerts.first().innerText();

    if (!deniedMessage.includes('restricted to approved testers')) {
      throw new Error(`Environment-access guidance was not shown: ${deniedMessage}`);
    }

    if (deniedMessage.includes('expired') || deniedMessage.includes('could not be verified')) {
      throw new Error(
        `Environment denial was mislabeled as a Google credential failure: ${deniedMessage}`,
      );
    }

    await deniedPage.close();

    const expiryPage = await context.newPage();

    await expiryPage.clock.install();
    const navigations: string[] = [];
    expiryPage.on('framenavigated', frame => {
      if (frame === expiryPage.mainFrame()) navigations.push(frame.url());
    });
    await expiryPage.goto(`${origin}/tests/fixtures/googleSignInError.html`);
    const provider = expiryPage.frameLocator('iframe[title="Google sign-in"]').locator('[data-google-button-host] button');
    const loading = expiryPage.getByRole('status', { name: 'Loading Google sign-in' });
    await expect(provider).toBeVisible();
    await expect(loading).toHaveCount(0);

    for (const round of [2, 3]) {
      await expiryPage.clock.fastForward('05:01');
      await expect.poll(() => expiryPage.evaluate(() => window.__googleNonce))
        .toBe(`playwright-nonce-${round}`);
      await expect(loading).toHaveCount(0);
      await expect(provider).toHaveCount(1);
      await expiryPage.evaluate(() => window.__googlePreviousCallback?.({ credential: 'late' }));
      expect(await expiryPage.evaluate(() => window.__googleAttemptCount ?? 0)).toBe(0);
    }

    const exchange = expiryPage.waitForRequest('**/mock-google-exchange*');
    await provider.click();
    expect((await exchange).postData()).toBe('playwright-challenge-3');
    await expect(expiryPage.getByRole('alert')).toHaveCount(1);
    expect(navigations).toHaveLength(1);

    for (const width of [800, 390, 320, 1280]) {
      await expiryPage.setViewportSize({ height: 900, width });
      await assertRecoveryGeometry(expiryPage);
      await expect(expiryPage.locator('iframe[title="Google sign-in"]')).toHaveCount(0);
    }

    await expiryPage.getByRole('button', { name: 'Refresh Google sign-in' }).click();
    await expect(provider).toBeVisible();
    await expect(loading).toHaveCount(0);
    expect(await expiryPage.evaluate(() => window.__googleNonce)).toBe('playwright-nonce-4');
    expect(navigations).toHaveLength(1);
    await expiryPage.close();

    const background = await context.newPage();
    await background.clock.install();
    await background.goto(`${origin}/tests/fixtures/googleSignInError.html`);
    await expect(background.frameLocator('iframe[title="Google sign-in"]').getByRole('button')).toBeVisible();
    await expect(background.getByRole('status', { name: 'Loading Google sign-in' })).toHaveCount(0);
    await background.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await background.clock.fastForward('10:01');
    expect(await background.evaluate(() => window.__googleChallengeCount)).toBe(1);
    await background.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => background.evaluate(() => window.__googleNonce)).toBe('playwright-nonce-2');
    expect(await background.evaluate(() => window.__googleChallengeCount)).toBe(2);
    await background.close();

    const stalePage = await context.newPage();
    await stalePage.goto(`${origin}/tests/fixtures/googleSignInError.html?challengeTtlMs=-1`);
    await expect(stalePage.getByRole('button', { name: 'Refresh Google sign-in' })).toBeVisible();
    await expect(stalePage.getByRole('alert')).toHaveCount(1);
    expect(await stalePage.evaluate(() => window.__googleInitializeCount ?? 0)).toBe(0);
    expect(await stalePage.evaluate(() => window.__googleChallengeCount)).toBe(1);
    await stalePage.close();

    const cleanupPage = await context.newPage();
    let releaseExchange!: (value?: void) => void;
    const exchangeGate = new Promise((resolve) => {
      releaseExchange = resolve;
    });

    await cleanupPage.route('**/mock-google-exchange*', async (route: Route) => {
      await exchangeGate;
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: '{"code":"account_link_required"}',
      });
    });
    await cleanupPage.clock.install();
    await cleanupPage.goto(`${origin}/tests/fixtures/googleSignInError.html`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await expect(cleanupPage.frameLocator('iframe[title="Google sign-in"]').getByRole('button')).toBeVisible();
    await expect(cleanupPage.getByRole('status', { name: 'Loading Google sign-in' })).toHaveCount(0);
    await Promise.all([
      cleanupPage.waitForRequest('**/mock-google-exchange*'),
      cleanupPage.frameLocator('iframe[title="Google sign-in"]').getByRole('button', { name: 'Continue with Google' }).click(),
    ]);
    await cleanupPage.clock.fastForward('05:01');
    expect(await cleanupPage.evaluate(() => window.__googleChallengeCount)).toBe(1);
    await cleanupPage.evaluate(() => window.__unmountGoogleHarness!());

    const exchangeResponse = cleanupPage.waitForResponse('**/mock-google-exchange*');

    releaseExchange();
    await exchangeResponse;
    await cleanupPage.waitForTimeout(250);
    await cleanupPage.evaluate(() =>
      window.__googleCredentialCallback({ credential: 'mock-late-google-jwt' }),
    );

    const cleanupState = await cleanupPage.evaluate(() => ({
      attempts: window.__googleAttemptCount || 0,
      errors: window.__googleErrorCount || 0,
      children: document.getElementById('root')!.childElementCount,
    }));

    if (cleanupState.attempts !== 1 || cleanupState.errors !== 0 || cleanupState.children !== 0) {
      throw new Error(`Google callbacks continued after unmount: ${JSON.stringify(cleanupState)}`);
    }

    await cleanupPage.close();
  } finally {
    await context.close();
  }

  async function assertRecoveryGeometry(page: Page) {
    const state = await page
      .getByRole('button', { name: 'Refresh Google sign-in' })
      .evaluate((button: Element) => {
        const bounds = button.getBoundingClientRect();
        const peer = document.querySelector<HTMLElement>('.signin-apple-action');

        if (!peer) throw new Error('Recovery layout is missing the Apple peer action.');

        const peerBounds = peer.getBoundingClientRect();
        const icon = button.querySelector('img');

        if (!icon?.naturalWidth) throw new Error('Recovery action is missing the Google icon.');

        const iconBounds = icon.getBoundingClientRect();
        const label = Array.from(button.childNodes).find(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
        );

        if (!label) throw new Error('Recovery action is missing its text label.');

        const range = document.createRange();

        range.selectNodeContents(label);

        const labelBounds = range.getBoundingClientRect();

        return {
          width: bounds.width,
          peerWidth: peerBounds.width,
          height: bounds.height,
          fontSize: getComputedStyle(button).fontSize,
          peerFontSize: getComputedStyle(peer).fontSize,
          gap: labelBounds.left - iconBounds.right,
          labelInside: labelBounds.left >= bounds.left && labelBounds.right <= bounds.right,
        };
      });

    if (
      Math.abs(state.width - state.peerWidth) > 1 ||
      state.height !== 40 ||
      state.fontSize !== state.peerFontSize ||
      state.gap < 8 ||
      !state.labelInside
    ) {
      throw new Error(
        `Google recovery action shrank or crowded its label: ${JSON.stringify(state)}`,
      );
    }
  }
});
