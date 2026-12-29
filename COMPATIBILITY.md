# Web client compatibility

## Supported setup

Use Node 24 with the repository lockfile and Corepack. Run browser tests in a disposable Chromium profile. Set the API origin and the allowed web origin together before building the static site.

The browser supports `oidc` and `direct` sign-in on both self-hosted API profiles. The selected API decides whether Billing is enabled and who can open a workspace. A sign-in method cannot grant paid access. A missing or unavailable Billing result must never be interpreted as Billing disabled. Use the [setup guide](README.md) to select the exact issuer, redirects and origins.

Install at the site root on a dedicated origin. Use a modern browser with JavaScript and cookies enabled. Reminders additionally require the Push API, a service worker, notification permission and configured server delivery. Losing permission must leave tasks accessible. This project does not promise a particular support period.

## Upgrade checks

1. Record the web and API revisions, schema version, public settings, proxy rules and identity registrations. Keep a copy of the complete previous `dist/` tree, including root files. Store any private operator settings separately.
2. Rehearse on a disposable installation with synthetic users. Check both the old and new web clients against the target API. Resolve any incompatible API or authentication change before replacing the web bundle. A static site deployment runs no database migrations.
3. Publish assets before switching HTML. Preserve older hashed assets for open tabs. Update the worker at the same `/push-sw.js` path and scope. Keep HTML, runtime settings and worker responses revalidatable. Never serve the SPA shell as JavaScript.
4. Keep a signed-in tab open through the upgrade and use a second fresh profile. Verify a single active registration in a push-enabled browser, a valid task deep link, renewal of the session and a reload of the same account. Confirm no permission change. If reminders are offered, test delivery only to a consenting test account.

Check login, logout and reload. Keep a browser tab open across a server update and repeat a task edit. Test Today in both layouts with a narrow viewport and a keyboard. Check focus after closing dialogs. With Billing disabled, Account and workspace views must omit offers, purchase controls and credit prompts. With Billing enabled, check a denied account can still reach the supported owner export path.

## Rollback

If sign-in, task data, permissions or navigation regress, switch the entire site and its matching public settings back to the last compatible version. Restore the previous worker at the same URL and make the browser revalidate it. Repeat the open-tab and fresh-session checks above. Retain both versions' assets during the transition. Do not clear user storage, unregister subscriptions or revert database state to roll back a web release. If the previous site cannot work with the current server, follow the server's compatibility procedure first.
