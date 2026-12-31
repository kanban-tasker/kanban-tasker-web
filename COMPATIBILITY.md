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

## Compatibility checks for v0.1.0

From a full clone of this repository, open the exact source used for these checks in a new sibling directory. Run in Bash with an unused destination.

```sh
git fetch --no-tags origin refs/tags/v0.1.0 &&
  test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "4540d3122fa67885db69f2039109812de0c9d96e" &&
  git worktree add --detach ../kanban-tasker-web-v0.1.0 4540d3122fa67885db69f2039109812de0c9d96e
```

Keep the old static assets available while testing an existing browser tab. The default container in this release expects same-origin OpenID Connect. An installation using direct sign-in or a different API origin needs a matching build.

| Client | Counterpart | What was verified |
| --- | --- | --- |
| React 0.2.40 | [API 2.1.54](https://github.com/kanban-tasker/kanban-tasker/tree/v0.1.0), Keycloak 26.5.5, PostgreSQL 18 | Chromium signed in, reloaded Today and showed account preferences without subscription controls. A disallowed account was rejected. A separate member could not request a download link for the owner's attachment. |
| React 0.2.40 | Same API with Billing disabled | The authenticated web API client created a board and task, transferred files, submitted feedback and downloaded a workspace export again after recovery. |
| React 0.2.40 | Local test fixtures | 15 unit and component tests and five browser tests passed. Browser cases included Google sign-in errors, fallback choices and an independent catalog that could not grant access on its own. |

The browser rehearsal used a local OpenID Connect issuer. Verify your own provider callbacks and any live Billing integration before deployment.
