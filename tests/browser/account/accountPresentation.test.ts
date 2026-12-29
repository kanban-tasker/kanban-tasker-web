import assert from 'node:assert/strict';
import { test, type Page, type Route } from '../../support/playwright';

test.use({ reducedMotion: 'reduce' });

// Real Account component, isolated services: no customer session, provider or purchase.
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 900, 390]) {
    test(`Account presentation (${theme}/${width})`, async ({ context, page, vite, origin }) => {
      test.setTimeout(60_000);

      const html = await vite.transformIndexHtml(
        '/account',
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/accountPresentation.tsx"></script></body></html>',
      );

      await page.setViewportSize({ width, height: 900 });

      const externalRequests: string[] = [];

      await context.route('**/*', (route: Route) => {
        const url = new URL(route.request().url());

        if (url.origin !== origin) {
          externalRequests.push(url.origin);

          return route.abort();
        }

        if (route.request().resourceType() === 'document')
          return route.fulfill({ body: html, contentType: 'text/html' });

        return route.continue();
      });

      const errors: string[] = [];

      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${origin}/account?theme=${theme}&provider=stripe&presentation=1`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
      await page.getByText('3 boards', { exact: true }).waitFor();
      await page.getByText('75 tasks total across your account', { exact: true }).waitFor();
      await page.getByText('25 GB account attachment storage', { exact: true }).waitFor();

      assert.equal(await page.getByRole('button', { name: /Unlink Microsoft/ }).isEnabled(), false);

      await page.getByText('No subscription', { exact: true }).waitFor();
      await page.getByText('Board limit', { exact: true }).waitFor();
      await page.getByText('Task limit', { exact: true }).waitFor();

      if (width === 390) {
        const links = page.locator('.account-section-links');
        const right = page.getByRole('button', { name: 'Scroll sections right' });
        const left = page.getByRole('button', { name: 'Scroll sections left' });
        assert.ok(await left.isDisabled());
        const initialHeight = await page.locator('.account-section-nav').evaluate(nav => nav.clientHeight);
        assert.ok(initialHeight < 64, 'Phone section links stay on one row');
        await right.click();
        await page.waitForFunction(() => document.querySelector('.account-section-links')!.scrollLeft > 0);
        await left.click();
        assert.equal(await links.evaluate(strip => strip.scrollLeft), 0);
        await page.waitForFunction(() => document.querySelector('.account-section-nav button')!.ariaDisabled === 'true');
        assert.ok(await left.evaluate(button => document.activeElement === button), 'Reaching an edge retains focus');
      }

      assert.equal(await page.locator('.billing-benefit-unavailable').count(), 3);

      assert.deepEqual(await page.locator('.billing-section-heading h3').allTextContents(), [
        'Current access',
        'Usage',
        'Plans',
        'Access and limits',
        'Billing details',
        'AI credit packs',
      ]);

      const initialUrl = page.url();
      const initialHistory = await page.evaluate(() => history.length);
      const initialReads = await page.evaluate(() => window.accountFixture.reads);
      const agenda = page.getByRole('switch', { name: 'Show agenda across all workspaces' });

      await agenda.check();

      assert.equal(
        await page
          .getByRole('link', { name: 'Import from Microsoft To Do', exact: true })
          .getAttribute('href'),
        '/microsoft-todo',
      );

      await page
        .getByText(
          'Bring selected tasks into your Kanban boards. Imported tasks are independent copies, not an ongoing sync.',
          { exact: true },
        )
        .waitFor();

      for (const label of [
        'Profile & sign-in',
        'Billing',
        'Import & integrations',
        'Preferences',
        'Updates',
        'Account deletion',
      ]) {
        const link = page.getByRole('link', { name: label, exact: true });

        await link.press('Enter');

        const href = await link.getAttribute('href');

        await page.waitForFunction(
          (id) =>
            document
              .querySelector<HTMLElement>(`.account-section-nav a[href="${id}"]`)
              ?.getAttribute('aria-current') === 'location',
          href,
        );

        const navBounds = await page.locator('.account-section-nav').boundingBox();
        const targetBounds = await page.locator(href!).boundingBox();
        const linkVisible = await link.evaluate(anchor => {
          const linkRect = anchor.getBoundingClientRect();
          const strip = anchor.parentElement!.getBoundingClientRect();
          return linkRect.left >= strip.left - 1 && linkRect.right <= strip.right + 1;
        });
        assert.ok(linkVisible, `${label} stays visible in the navigation strip`);

        assert.ok(
          navBounds!.y >= 0 && navBounds!.y + navBounds!.height < 900,
          `${label}: navigation stays visible`,
        );

        assert.ok(
          targetBounds!.y >= navBounds!.y + navBounds!.height - 1,
          `${label}: target is not obscured by navigation: ${JSON.stringify({ navBounds, targetBounds })}`,
        );

        assert.equal(
          await page.evaluate(() => document.activeElement!.id),
          href!.slice(1),
          `${label}: keyboard focus follows jump`,
        );

        assert.equal(
          page.url(),
          initialUrl,
          'Jump must not rewrite provider/checkout query or hash',
        );

        assert.equal(
          await page.evaluate(() => history.length),
          initialHistory,
          'Jump must not add navigation history',
        );

        assert.equal(await agenda.isChecked(), true, 'Setting survives section navigation');
      }

      assert.equal(
        await page.evaluate(() => window.accountFixture.reads),
        initialReads,
        'Jumps must not reload Billing',
      );

      assert.deepEqual(await page.evaluate(() => window.accountFixture.changes), [true]);
      assert.deepEqual(await page.evaluate(() => window.accountFixture.mutations), []);

      await page.getByRole('button', { name: 'Delete account', exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Delete account', exact: true }).click();

      const deletion = page.getByRole('dialog');

      const confirm = deletion.getByRole('textbox', { name: 'Confirmation', exact: true });
      const remove = deletion.getByRole('button', { name: 'Delete account', exact: true });
      assert.equal(await remove.isDisabled(), true);
      await confirm.fill('delete');
      assert.equal(await remove.isDisabled(), true);
      await confirm.fill('DELETE');
      assert.equal(await remove.isEnabled(), true);
      await remove.click();
      await deletion.waitFor({ state: 'hidden' });

      assert.deepEqual(await page.evaluate(() => window.accountFixture.mutations), ['delete']);

      for (const scale of [1, 2]) {
        await page.evaluate((value) => {
          document.documentElement.style.fontSize = `${value * 100}%`;
        }, scale);
        await page.getByRole('link', { name: 'Profile & sign-in', exact: true }).click();

        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          true,
          `${theme}/${width}/${scale}: document overflow`,
        );

        const overflow = await page
          .locator('.account-card, .account-section-nav')
          .evaluateAll((elements) =>
            elements.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
          );

        assert.deepEqual(overflow, [], `${theme}/${width}/${scale}: settings content overflow`);

        await page.getByRole('link', { name: 'Preferences', exact: true }).click();

        const taskDisplay = page.locator('.account-card').filter({
          has: page.getByRole('heading', { name: 'Task display', exact: true }),
        });
        assert.equal(await taskDisplay.count(), 1);
        assert.equal(await taskDisplay.getByRole('spinbutton').count(), 2);
        assert.equal(await taskDisplay.getByRole('combobox').count(), 3);
        const displayOverflow = await taskDisplay.evaluate((element) =>
          element.scrollWidth > element.clientWidth + 2,
        );
        assert.equal(displayOverflow, false, `${theme}/${width}/${scale}: task display overflow`);

        const agendaScope = page.locator('.account-card').filter({
          has: page.getByRole('heading', { name: 'Agenda scope', exact: true }),
        });
        assert.equal(await agendaScope.count(), 1);
        const agendaGap = await agendaScope.evaluate((element) => {
          const header = element
            .querySelector<HTMLElement>('.account-card-header')!
            .getBoundingClientRect();
          const toggle = element
            .querySelector<HTMLElement>('.account-preference-toggle')!
            .getBoundingClientRect();

          return toggle.top - header.bottom;
        });

        assert.ok(
          agendaGap >= 0 && agendaGap <= 24,
          `${theme}/${width}/${scale}: agenda toggle follows its description`,
        );
      }

      // Exercise manual scrolling independently of anchor navigation/focus.
      await page.locator('.account-page-frame').evaluate((_frame) => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      // Re-apply the scroll on each poll so late layout (async data, fonts) cannot leave the frame short of its end.
      await waitForCurrentSection(page, '#account-deletion', 'end', `${theme}/${width}`);
      await waitForCurrentSection(page, '#account-profile', 'start', `${theme}/${width}`);

      if (width === 390) {
        const profileLink = page.getByRole('link', { name: 'Profile & sign-in', exact: true });
        await profileLink.focus();
        await waitForCurrentSection(page, '#account-deletion', 'end', `${theme}/${width} with keyboard focus`);
        assert.ok(await profileLink.evaluate(link => {
          const strip = link.parentElement!.getBoundingClientRect();
          const bounds = link.getBoundingClientRect();
          return bounds.left < strip.right && bounds.right > strip.left;
        }), 'The focused link stays visible when scrolling the page');
      }

      for (const [state, expected] of [
        ['paid', 'Renews '],
        ['trial', 'Renews '],
        ['canceling', 'Cancels on '],
        ['unknown', 'Renewal date unavailable'],
        ['complimentary', 'Renewal date unavailable'],
      ] as const) {
        await page.goto(`${origin}/account?theme=${theme}&billingState=${state}`, {
          waitUntil: 'domcontentloaded',
          timeout: 30_000,
        });
        await page
          .locator('.billing-current-access')
          .getByText(expected, { exact: false })
          .waitFor();

        assert.equal(
          await page.getByText('No subscription', { exact: true }).count(),
          0,
          `${state}: no false free-plan label`,
        );
      }

      await page.goto(`${origin}/account?theme=${theme}&billingState=lapsed-free`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.getByText('No subscription', { exact: true }).waitFor();

      assert.deepEqual(errors, []);
      assert.deepEqual(externalRequests, []);

      console.log(
        `${theme}/${width}: content, sticky/current section, keyboard jumps, state/history, Billing labels, dialog cancel and 100%/200% layouts passed.`,
      );
    });
  }
}

// Scrolls the account frame to 'start' or 'end' on every poll, then checks the highlighted section.
async function waitForCurrentSection(
  page: Page,
  expected: string,
  position: 'start' | 'end',
  label: string,
) {
  try {
    await page.waitForFunction(
      ({ expected, position }) => {
        const frame = document.querySelector<HTMLElement>('.account-page-frame');

        frame!.scrollTop = position === 'end' ? frame!.scrollHeight : 0;

        return (
          document
            .querySelector<HTMLElement>('.account-section-nav a[aria-current="location"]')
            ?.getAttribute('href') === expected
        );
      },
      { expected, position },
      { polling: 250, timeout: 30000 },
    );
  } catch (error) {
    const state = await page
      .locator('.account-page-frame')
      .evaluate((frame) => ({
        scrollTop: frame.scrollTop,
        clientHeight: frame.clientHeight,
        scrollHeight: frame.scrollHeight,
        current: document
          .querySelector<HTMLElement>('.account-section-nav a[aria-current="location"]')
          ?.getAttribute('href'),
        active: document.activeElement?.id || document.activeElement?.tagName,
        sections: [...frame.querySelectorAll<HTMLElement>('.account-jump-target')].map((el) => ({
          id: el.id,
          top: Math.round(el.getBoundingClientRect().top),
          bottom: Math.round(el.getBoundingClientRect().bottom),
        })),
        navBottom: Math.round(
          document.querySelector<HTMLElement>('.account-section-nav')!.getBoundingClientRect()
            .bottom,
        ),
        fontSize: document.documentElement.style.fontSize,
      }))
      .catch(() => null);

    throw new Error(
      `${label}: expected current section ${expected}; page state ${JSON.stringify(state)}`,
      { cause: error },
    );
  }
}
