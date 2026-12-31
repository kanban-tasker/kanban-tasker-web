# Develop and test the web client

[First run](../README.md) · [Configuration](configuration.md) · [Hosting](hosting.md)

## Follow a session

```mermaid
flowchart LR
  Browser["React client"] -->|Sign-in and browser session| API["Kanban Tasker API"]
  Browser -->|Workspace requests| API
  API --> Provider["OIDC issuer or enabled providers"]
  API --> DB["PostgreSQL"]
  API --> Files["Attachment and export storage"]
  API -. Optional .-> Billing["Billing service"]
  Browser -. Reminders .-> Worker["Browser service worker"]
```

1. [The entry module](../src/main.tsx) initializes the Microsoft callback handler before rendering the router. [App.tsx](../src/App.tsx) coordinates sign-in, account changes, workspace selection, feature access and navigation.
2. [The session controller](../src/features/auth/browserSessionController.ts) coordinates sign-in attempts, restores the browser session and synchronizes tabs. Independent clients include the authentication mode and API origin in session coordination and migration keys. Keep unrelated installations on distinct web origins.
3. [The API client](../src/services/kanbanApi.ts) reads `/api/v1/auth/browser/session` with credentials. Authenticated writes use the session's `X-Kanban-Csrf` header. Keep cookies and session material out of traces and examples.
4. Once server access is known, [feature views](../src/features) and [hooks](../src/hooks) load workspace data. Trace a change from the relevant feature to the shared API method and [models](../src/models). Check account switches, empty results, pagination and failed saves with the corresponding tests.
5. [The push service worker](../public/push-sw.js) handles notification events separately from the React page. Reminder delivery also requires server configuration, a supported browser and user permission. The local integration scripts block service workers.

## Account and plan behavior

| Server response | Expected browser behavior |
| --- | --- |
| `SelfHosted` with Billing explicitly disabled | Workspace permissions come from the server. Account omits Billing, subscription offers, hosted checkout and credit prompts. Attachment support still depends on server policy. |
| `SelfHostedWithBilling` | Account compares the API's catalog in server order. The account's effective entitlements govern access. Advertised plan limits alone cannot grant it. |
| Access unavailable or unverified | Keep workspace data locked and offer recovery. A failed overview request gives no evidence that Billing is disabled. |
| Managed installation | Uses its own provider and plan conventions. Independent installations use their own registrations and catalog. The independent Microsoft To Do page reports that the integration is unavailable. |

[Independent plan selection](../src/features/billing/independentCatalog.ts) separates one-time credit packs from subscription tiers. A tier can be visible while checkout is disabled. Only eligible users can choose an explicitly available subscription. If several qualify, compare them in **Account → Billing**. A locked workspace offers a single eligible plan only if it includes workspace access. Configure names, prices, limits and provider mappings on the server.

When Billing is disabled, the client still asks Kanban for the workspace, attachment and assistant permissions in the overview. Ordinary workspace requests wait for access. Kora can run with the server operator's provider key if the API enables the assistant and approves the region. Keep provider credentials on the API server. Even a conversation created before disabling Billing should open without price estimates or credit totals.

The [optional Billing browser checks](../tests/browser/account/optionalCommerce.test.ts) hold the overview response to exercise loading and stale data. A Stripe return must wait for Billing to be available on independent installations. Pending returns stay in the current tab for up to an hour and are tied to the signed-in account and API. A successful redirect alone never grants workspace access.

For a regression check use two fictional subscription tiers, a disabled mapping and paid, free and Billing-disabled accounts. Confirm there is no duplicate checkout invitation on a paid account. Check that a denied workspace owner can still reach the supported export path. The [catalog browser test](../tests/browser/account/independentCatalog.test.ts) exercises synthetic plans without making a purchase.

## Local test commands

Use Node 24.15+, Corepack and a clean checkout. Run `corepack yarn install --immutable` once. [The pinned Yarn version](../package.json) uses `node_modules` with telemetry disabled in [.yarnrc.yml](../.yarnrc.yml). Run the commands below from this checkout.

| Command | Scope |
| --- | --- |
| `corepack yarn typecheck` | Runs `typecheck:app` and `typecheck:tests`. |
| `corepack yarn lint` | Runs Oxlint on `src/`. |
| `corepack yarn vitest run` | All logic, date, component and operations projects. For a subset use `test:unit`, `test:components` or `test:operations`. The date projects exercise five time zones. Cases restricted to one zone skip the others. |
| `corepack yarn build` | TypeScript and the Vite bundle, including the separate Microsoft popup entry. `corepack yarn preview` serves the build locally. Its URL must match the configured origin for sign-in. |
| `corepack yarn playwright install chromium` | Installs the browser needed by Playwright and the integration scripts. |
| `corepack yarn test:browser` | Chromium suite excluding `@scale`. The [fixture](../tests/support/playwright.ts) starts Vite on an available loopback port. |
| `corepack yarn test:scale` | Separate `@scale` cases for larger collections. |
| `corepack yarn test` | Vitest followed by the ordinary browser suite. |

[CI](../.github/workflows/ci.yml) also checks a container build, deep links and missing assets. See [test tooling inputs](configuration.md#test-tooling-inputs) for optional screenshots, CPU throttling and fixture sizes. Keep failure reports private until reviewed.

## Disposable integration checks

These checks use **a running disposable installation** and can create, archive and delete test records. Use a clean fixture with one default workspace and the API's generated `realm.json`. An interrupted run can leave test records. Keep the output ZIP private.

The [fixture reader](../scripts/smoke-fixture.mts) accepts the two sibling directories below. Inside either directory, `realm.json` must be a regular file with a single link. Each local export replaces `smoke.zip` without following an existing link.

Run from the React checkout. Use the actual fixture directory as the first argument before flags. With no argument the OIDC scripts use `../kanban-tasker/.community`. The [Compose example](../README.md#run-the-local-stack) uses its `compose` subdirectory. The scripts expect `127.0.0.1` on ports 51470 (API), 51471 (issuer), 51472 (web) and optionally 51474.

| Running fixture | Command |
| --- | --- |
| Vite with the [Compose API and identity service](../README.md#develop-against-the-api) | `corepack yarn smoke:local ../kanban-tasker/.community/compose` |
| Vite with a SelfHosted API launched from source | `corepack yarn smoke:local ../kanban-tasker/.community` |
| Vite with a one-workspace SelfHostedWithBilling fixture and attachments enabled | `corepack yarn smoke:local ../kanban-tasker/.community --capped` |
| Packaged UI with the default Compose stack | `corepack yarn smoke:local ../kanban-tasker/.community/compose --static` |
| Packaged UI with the optional fictional Billing demo | `corepack yarn smoke:local ../kanban-tasker/.community/compose --static --demo` |

[The local script](../scripts/local-smoke.mts) checks login refusal, owner login, simultaneous default workspace requests, task changes, export ZIP creation, reload, account presentation, logout and second-user denial. It leaves `smoke.zip` in the fixture directory. The default case creates and archives an extra workspace. Both limited profiles expect a 402 at the cap. The demo allows three workspaces and disables attachments. Other runs verify attachment bytes.

With `--static` Playwright supplies an API driver to its test page for writes. The packaged UI handles sign-in, reload and account rendering. This check covers a narrower path than manual testing of the board editor.

### Custom fixture locations

If the API checkout is elsewhere, set `KANBAN_SMOKE_FIXTURE_DIR` in a dedicated shell to the absolute directory containing your disposable `realm.json`. Choose this path independently of any supplied command. It becomes the only trusted fixture for both OIDC scripts until you unset it. A directory symlink is supported. You can omit the directory argument or pass the same directory before flags.

```sh
export KANBAN_SMOKE_FIXTURE_DIR=/home/developer/test-api/.community/compose
corepack yarn smoke:local "$KANBAN_SMOKE_FIXTURE_DIR" --static
unset KANBAN_SMOKE_FIXTURE_DIR
```

### Direct provider buttons

With the API checkout's `compose/providers.yaml` example running on loopback, pass only enabled names to [the direct script](../scripts/direct-smoke.mts).

```sh
node --experimental-strip-types scripts/direct-smoke.mts microsoft google apple
```

It checks visible buttons and frame policy before and after reload. For Google it uses the local API challenge with a substitute button. It blocks external calls and performs no provider login.

### Native callback contract

Allow a fresh rate-limit window after other sign-in checks. Run [the native script](../scripts/native-smoke.mts) against the OIDC fixture. Append `--connected` only for SelfHostedWithBilling.

```sh
node --experimental-strip-types scripts/native-smoke.mts ../kanban-tasker/.community/compose
```

The script exercises Android, iOS and WinUI callback schemes, platform and verifier mismatches, replay refusal, startup and entitlement responses. It waits for a new rate-limit window during the run. Device installation, verified links and native user interaction need separate testing.
