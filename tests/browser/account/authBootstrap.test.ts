import { readFile } from 'node:fs/promises';
import { test, expect } from '../../support/playwright';

const documentHtml = (await readFile(new URL('../../../index.html', import.meta.url), 'utf8'))
  .replace('<script src="/env-config.js"></script>', '');

for (const mode of ['ordinary', 'code', 'error', 'history-unavailable', 'apple-return'] as const) {
  test(`real authentication bootstrap / ${mode}`, async ({ browser, vite, origin }) => {
    const context = await browser.newContext();
    const externalRequests: string[] = [];
    const exchanges: string[] = [];
    const warnings: Promise<unknown[]>[] = [];
    const html = await vite.transformIndexHtml('/', documentHtml);

    try {
      await context.addInitScript(({ origin, mode }) => {
        window._env_ = {
          VITE_API_BASE_URL: origin,
          VITE_AUTH_MODE: '',
          VITE_ENTRA_CLIENT_ID: '00000000-0000-0000-0000-000000000002',
          VITE_ENTRA_TENANT_ID: 'common',
          VITE_API_SCOPE: 'api://00000000-0000-0000-0000-000000000001/access_as_user',
          VITE_GOOGLE_SIGN_IN_ENABLED: 'false',
        };
        localStorage.setItem('msal.other-client.sentinel', 'synthetic-local');
        sessionStorage.setItem('msal.other-client.sentinel', 'synthetic-session');

        if (mode === 'apple-return') {
          sessionStorage.setItem('kanban-tasker:interactive-sign-in-pending:v1',
            JSON.stringify({ provider: 'apple', startedAt: Date.now() }));
        }

        if (mode === 'history-unavailable') {
          history.replaceState = () => { throw new DOMException('private-history-detail', 'SecurityError'); };
        }
      }, { origin, mode });

      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());

        if (url.origin !== origin) {
          externalRequests.push(url.origin);
          return route.abort();
        }

        if (request.resourceType() === 'document') {
          return route.fulfill({ contentType: 'text/html', body: html });
        }

        if (url.pathname === '/api/v1/auth/browser/session') {
          return route.fulfill({ status: 401, json: {} });
        }

        if (url.pathname.includes('/exchange')) {
          exchanges.push(url.pathname);
          return route.fulfill({ status: 401, json: { detail: 'Synthetic provider return rejected' } });
        }

        if (url.pathname.startsWith('/api/')) {
          throw new Error('Unexpected protected fixture request: ' + url.pathname);
        }

        return route.continue();
      });

      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'warning' && message.text().startsWith('Kanban Tasker sign-in')) {
          warnings.push(Promise.all(message.args().map(argument => argument.jsonValue())));
        }
      });

      const fragment = mode === 'error'
        ? '#error=private-provider-error&error_description=private-detail&state=private-state'
        : '#code=private-code&state=private-state';
      const target = mode === 'apple-return' ? '/auth/callback?code=synthetic-apple'
        : mode === 'ordinary' ? '/#section' : '/?returnProbe=keep' + fragment;
      await page.goto(origin + target);

      if (mode === 'ordinary' || mode === 'apple-return') {
        if (mode === 'apple-return') await expect(page).toHaveURL(origin + '/');
        await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
        expect(warnings).toEqual([]);
        expect(exchanges).toEqual(mode === 'apple-return'
          ? ['/api/v1/auth/browser/session/exchange-code'] : []);
      } else {
        const alert = page.getByRole('alert');
        await expect(alert).toContainText('Your sign-in could not be completed');
        await expect(alert).toContainText('KT-AUTH-CALLBACK');
        await expect(alert).not.toContainText('private-');
        expect(exchanges).toEqual([]);

        const diagnostics = await Promise.all(warnings);
        expect(diagnostics[0]).toEqual(['Kanban Tasker sign-in bootstrap failed.', {
          event: 'auth_bootstrap_failed', stage: 'redirect', reason: 'callback_unhandled',
        }]);
        expect(JSON.stringify(diagnostics)).not.toMatch(/private-|https?:\/\//);

        if (mode === 'history-unavailable') {
          expect(diagnostics[1]).toEqual(['Kanban Tasker sign-in callback cleanup failed.', {
            event: 'auth_bootstrap_failed', stage: 'callback_cleanup', reason: 'history_unavailable',
          }]);
        } else {
          expect(page.url()).toBe(origin + '/?returnProbe=keep');
          await page.getByRole('button', { name: 'Try sign-in again', exact: true }).click();
          await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
          expect(page.url()).toBe(origin + '/');
          expect(await page.evaluate(() => ({
            local: localStorage.getItem('msal.other-client.sentinel'),
            session: sessionStorage.getItem('msal.other-client.sentinel'),
          }))).toEqual({ local: 'synthetic-local', session: 'synthetic-session' });
          expect(exchanges).toEqual([]);
        }
      }

      expect(externalRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
