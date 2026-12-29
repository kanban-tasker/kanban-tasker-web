import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test('todo reconnect', async ({ browser, vite, origin }) => {
  test.setTimeout(900_000);
  // Real component with isolated synthetic transport; never signs in or contacts a provider.

  const html = await vite.transformIndexHtml(
    '/todo-harness',
    '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/fixtures/todoReconnect.tsx"></script></body></html>',
  );

  for (const width of [1280, 390])
    for (const mode of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });

      await context.route('**/*', (route: Route) => {
        if (!route.request().url().startsWith(`${origin}/`)) return route.abort();

        if (new URL(route.request().url()).pathname === '/todo-harness')
          return route.fulfill({ body: html, contentType: 'text/html' });

        return route.continue();
      });

      const page = await context.newPage();

      page.setDefaultTimeout(10000);

      const errors: string[] = [];

      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${origin}/todo-harness?theme=${mode}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
      const manage = page.getByRole('button', { name: 'Manage connection', exact: true });
      const connect = page.getByRole('button', { name: 'Connect', exact: true });

      await manage.waitFor();
      await page.waitForFunction(() => window.todoReconnectFixture.refreshes === 1);
      await page.evaluate(() => {
        window.todoReconnectFixture.failure = 'service';
      });
      await refresh.click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Microsoft To Do is unavailable.' })
        .waitFor();

      assert.equal(
        await manage.isVisible(),
        true,
        '503 must not pretend authorization was revoked',
      );

      assert.equal(await connect.count(), 0);

      await page.evaluate(() => {
        window.todoReconnectFixture.failure = 'connection';
      });
      await refresh.click();
      await connect.waitFor();

      assert.equal(
        await manage.isVisible(),
        true,
        'the owned connection must remain available for cleanup after reconnect is required',
      );

      assert.equal(await page.getByText(/Connected: synthetic/).count(), 0);

      await page
        .getByRole('alert')
        .filter({ hasText: 'Reconnect Microsoft To Do to restore access.' })
        .waitFor();

      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );

      await connect.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.todoReconnectFixture.connects === 1);
      await refresh.click();
      await manage.waitFor();

      assert.equal(await connect.count(), 0);
      assert.deepEqual(errors, []);

      await context.close();
      console.log(`To Do reconnect: ${width}px/${mode} passed`);
    }

  for (const width of [1280, 390])
    for (const mode of ['light', 'dark'])
      for (const textScale of [1, 2])
        for (const connection of ['connected', 'unreadable', 'none']) {
          const context = await browser.newContext({ viewport: { width, height: 900 } });

          await context.route('**/*', (route: Route) => {
            if (!route.request().url().startsWith(`${origin}/`)) return route.abort();

            if (new URL(route.request().url()).pathname === '/todo-harness')
              return route.fulfill({ body: html, contentType: 'text/html' });

            return route.continue();
          });

          const page = await context.newPage();

          page.setDefaultTimeout(10000);

          const errors: string[] = [];

          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(
            `${origin}/todo-harness?theme=${mode}&plan=free&connection=${connection}&failure=status`,
            { waitUntil: 'domcontentloaded', timeout: 30_000 },
          );
          await page.evaluate((scale) => {
            document.documentElement.style.fontSize = `${16 * scale}px`;
          }, textScale);
          await page
            .getByRole('alert')
            .filter({ hasText: 'Connection status temporarily unavailable.' })
            .waitFor();
          await page.evaluate(() => {
            window.todoReconnectFixture.failure = null;
          });
          await page
            .getByRole('button', { name: 'Refresh connection status', exact: true })
            .click();
          await page.waitForFunction(() => window.todoReconnectFixture.statuses === 2);

          const manage = page.getByRole('button', { name: 'Manage connection', exact: true });

          if (connection === 'none') {
            assert.equal(await manage.count(), 0, 'no owned connection must not offer disconnect');

            await page
              .getByText('No Microsoft To Do account is connected.', { exact: true })
              .waitFor();
          } else {
            await manage.waitFor();
            await manage.click();

            const details = page.getByRole('dialog', {
              name: 'Microsoft To Do connection',
              exact: true,
            });

            await details
              .getByText('Disconnecting only stops this integration.', { exact: false })
              .waitFor();
            await details.getByRole('button', { name: 'Disconnect', exact: true }).click();

            const confirmation = page.getByRole('dialog', {
              name: 'Disconnect Microsoft To Do?',
              exact: true,
            });

            await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();

            assert.equal(
              await page.evaluate(() => window.todoReconnectFixture.disconnects),
              0,
              'cancel never disconnects',
            );

            await manage.click();
            await details.getByRole('button', { name: 'Disconnect', exact: true }).click();
            await page.evaluate(() => {
              window.todoReconnectFixture.failure = 'disconnect';
            });
            await confirmation.getByRole('button', { name: 'Disconnect', exact: true }).click();
            await confirmation
              .getByRole('alert')
              .filter({ hasText: 'Disconnect temporarily unavailable.' })
              .waitFor();

            assert.equal(await page.evaluate(() => window.todoReconnectFixture.disconnects), 1);

            await page.evaluate(() => {
              window.todoReconnectFixture.failure = null;
            });
            await confirmation.getByRole('button', { name: 'Disconnect', exact: true }).click();
            await page
              .getByRole('alert')
              .filter({ hasText: 'Microsoft To Do disconnected.' })
              .waitFor();

            assert.equal(await manage.count(), 0);
            assert.equal(await page.evaluate(() => window.todoReconnectFixture.disconnects), 2);
          }

          assert.equal(await page.getByRole('button', { name: 'Connect', exact: true }).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Refresh', exact: true }).count(), 0);
          assert.equal(await page.getByRole('button', { name: /Import/ }).count(), 0);

          assert.deepEqual(
            await page.evaluate(() => ({
              refreshes: window.todoReconnectFixture.refreshes,
              connects: window.todoReconnectFixture.connects,
            })),
            { refreshes: 0, connects: 0 },
          );

          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            true,
          );

          assert.deepEqual(errors, []);

          await context.close();
          console.log(
            `To Do Free cleanup: ${width}px/${mode}/${textScale * 100}%/${connection} passed`,
          );
        }
});
