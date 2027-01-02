# Browser configuration and sign-in

[First run](../README.md#first-run) · [Hosting](hosting.md) · [Developer checks](development.md)

Choose one independent sign-in mode and configure the same installation on the API. Login and the Billing profile are separate decisions. The API enforces membership, access policies and [plan limits](development.md#account-and-plan-behavior).

## Choose a sign-in method

| Installation | Browser and API | What users see |
| --- | --- | --- |
| `SelfHosted` or `SelfHostedWithBilling` with an identity provider | Browser `oidc`, API `Oidc` | One sign-in action opens the API's [OpenID Connect flow](#single-sign-on). Configure any upstream providers at your issuer. There are no direct provider buttons in this mode. |
| Either self-hosted profile with your own provider registrations | Browser `direct`, API `Providers` | Enable [Microsoft, Google or Apple](#direct-sign-in) individually. Each needs its own registration and matching server configuration. |
| Managed installation | Use the environment supplied by the operator | The operator selects the API, registrations and approved Google client IDs. The independent Microsoft and Apple switches do not apply. |

Adding Billing to a self-hosted server does not change its sign-in options. A payment provider cannot authenticate a workspace user. The optional operator site has its own registration.

## Set up a checkout once

1. Choose the server first. With `SelfHosted`, the API supplies access and feature policy without a payment service. With `SelfHostedWithBilling`, configure the product and service credentials on the API. Both support [single sign-on](#single-sign-on) or [direct sign-in](#direct-sign-in). The React client needs only its public settings.
2. In this checkout, install the pinned dependencies with Node 24.15+ and `corepack yarn install --immutable`. Run `git check-ignore .env.local` and confirm it prints the filename. Keep any existing local overrides until you have reviewed them.
3. For one self-hosted site, put the fields from the matching sign-in section in `.env.local`. For several sites or a managed installation, use the [external file](#reuse-settings-across-checkouts) instead. If your operator supplies a profile, use it only in a trusted checkout. There is no configuration generation step.
4. Start the API and identity service. Run `corepack yarn dev` on the origin registered with the API. For the [local stack](../README.md#develop-against-the-api), use `corepack yarn dev --host 127.0.0.1 --port 51472 --strictPort`. Sign in with a test account, open Boards and reload. Confirm the browser requests the intended API origin and that signing out returns to the sign-in page.

**Before contributing, including from a fork**, use a clean checkout with fictional settings and a separate browser profile. Never commit the pointer, deployment JSON, generated runtime script, bundles, registrations, credentials, local paths, cookies or traces. Keep these out of issue attachments and pull requests too. Review `git status --short` and `git diff --cached` before pushing. Ignored files are still accessible to scripts running in your checkout.

## How settings load

Use an ignored `.env.local` at the repository root for development. Restart Vite after changes. Rebuild static files after changing build inputs. The [settings reader](../src/config/env.ts) evaluates each key at startup in this order.

1. A string on `window._env_` provided by the web host **before the entry module**.
2. The Vite value baked into the bundle.
3. The default in the table below.

Values are trimmed. Empty strings and unresolved placeholders such as `$VITE_API_SCOPE` fall through. A blank runtime value cannot clear a build value. Only the text `true`, ignoring case, enables a browser flag. Use the string `"false"` to override a true flag. The shipped [HTML](../index.html) does not load a runtime settings file automatically. A host providing its own script can set individual properties, for example the following.

```js
window._env_ = {
  VITE_API_BASE_URL: "https://api.example.invalid",
  VITE_AUTH_MODE: "oidc",
  VITE_GOOGLE_SIGN_IN_ENABLED: "false"
}
```

All browser settings, build arguments and runtime files are public. Keep private keys, client secrets, cookies, payment tokens and generated test identities on the server. Use a dedicated web origin and registrations for each installation.

## Reuse settings across checkouts

1. Create a separate private settings repository or clone your operator's reviewed revision. For example, keep `site-settings/` beside this checkout, outside the web root and all container build contexts. A local directory also works. The client reads files from disk and never needs Git credentials.
2. Use `site-settings/web.json` for this client. If you also run Admin, give it a separate `admin.json`. Review the origins and registration for each environment before use. Everything in a selected section can reach the browser.
3. In the web client's ignored `.env.local`, put only the pointer below. Replace the example with an absolute path, using forward slashes on Windows. Never prefix the pointer with `VITE_`.

```dotenv
KANBAN_SETTINGS_FILE=/home/developer/site-settings/web.json
```

Include only the sections you use. This example uses OpenID Connect locally and on one hosted site. You can omit `production` for local development. If you run the standard Compose demo, you can skip the file altogether.

```json
{
  "development": {
    "VITE_AUTH_MODE": "oidc",
    "VITE_API_BASE_URL": "http://127.0.0.1:51470"
  },
  "production": {
    "VITE_AUTH_MODE": "oidc",
    "VITE_API_BASE_URL": "https://api.example.invalid",
    "VITE_DEPLOYMENT_ENVIRONMENT": "production"
  }
}
```

Replace the example HTTPS origins with your own. Use the normal package commands in your IDE or terminal.

| Command | JSON section | Result |
| --- | --- | --- |
| `corepack yarn dev` | `development` | Local Vite server |
| `corepack yarn dev --mode play-local` | `play-local` | Optional local profile. Add this section first and follow the [Google checks](#google-deployment-checks) if enabled. |
| `corepack yarn build --mode staging` | `staging` | Optional pre-release site. Add this section with its own HTTPS API origin, registrations and `VITE_DEPLOYMENT_ENVIRONMENT` set to `staging`. |
| `corepack yarn build` | `production` | Release bundle in `dist/` |

The profile sets the API destination. Vite chooses its own listening address. For the [Compose sandbox](../README.md#develop-against-the-api), keep `--host 127.0.0.1 --port 51472 --strictPort` on the dev command even with a pointer. Plain `corepack yarn dev` normally listens on a different origin. If you change ports, update the allowed web origin and any sign-in redirects that use it.

**Check the selected API before signing in.** In the browser's Network panel find `/api/v1/auth/browser/session`. Its origin should match your API. A clean development server uses `http://127.0.0.1:51470`. A plain static build uses the page origin by default. If you see an unexpected host or HTML instead of JSON, check the runtime script, build mode and [reverse proxy routes](hosting.md#routing-order).

To move to another machine, check out the reviewed settings revision and recreate the pointer there. After updating the settings repository, restart the dev server or rebuild. To return to individual settings, remove the pointer from both the shell and local dotenv files.

The shell takes priority over dotenv files when selecting the pointer. A selected section **replaces** all Vite field inputs, including shell overrides. Omitted fields use application defaults unless the host supplies a [runtime value](#how-settings-load). Missing or empty sections, unknown fields, non-string values and conflicting deployment environment names stop startup or compilation. Check the mode spelling and restart Vite after edits. Each build replaces `dist/`. Opening a bundle can contact that environment.

Without the pointer, the [allowlist](../scripts/publicSettings.ts) selects documented fields from the shell and dotenv files. CI rejects the local pointer. Run [browser tests](development.md) from a clean checkout without it. Use explicit public inputs or runtime injection for CI and the listed build arguments for Docker. A local build never publishes or authorizes a managed release.

## Browser inputs

Every name in this table works as a Vite key and a runtime string key. The final column identifies build arguments accepted by [the community Dockerfile](../community/Dockerfile).

| Setting | Default and effect | Docker build |
| --- | --- | --- |
| `VITE_AUTH_MODE` | `oidc` except in Vite test mode, where it is `providers`. Independent choices are `oidc` and `direct`. See the mode notes below. | Use `BOARDS_SIGN_IN_MODE` instead |
| `VITE_API_BASE_URL` | `http://127.0.0.1:51470` in Vite development mode. Otherwise the page origin. Supply only the origin, without credentials, path, query or fragment. | Same name |
| `VITE_DEPLOYMENT_ENVIRONMENT` | `development` even for a release build. Select `development`, `play-local`, `staging` or `production`. Controls Google checks and the staging indicator. | Same name |
| `VITE_MICROSOFT_SIGN_IN_ENABLED` | `false` for direct sign-in. Enables Microsoft in that mode. | Same name |
| `VITE_ENTRA_CLIENT_ID` | All-zero UUID placeholder. Replace with the public Microsoft SPA application UUID. | Same name |
| `VITE_ENTRA_TENANT_ID` | `common`. Use the directory identifier or domain matching the API registration. | Same name |
| `VITE_API_SCOPE` | `api://00000000-0000-0000-0000-000000000000/access_as_user` placeholder. Use the full delegated API scope. | Same name |
| `VITE_GOOGLE_SIGN_IN_ENABLED` | `false`. Enables Google client validation at startup. Keep disabled for OIDC. | Same name |
| `VITE_GOOGLE_CLIENT_ID` | Empty. Public Google web client ID accepted by your API. | Same name |
| `VITE_APPROVED_GOOGLE_CLIENT_ID` | Empty. Independently approved production Google web client ID. | Same name |
| `VITE_APPROVED_TEST_GOOGLE_CLIENT_ID` | Empty. Approved Google web client ID for staging and play-local. | Same name |
| `VITE_APPLE_SIGN_IN_ENABLED` | `false` for direct sign-in. Enables the Apple authorization flow in that mode. | Same name |
| `VITE_APP_VERSION` | `development`. Public version attached to feedback. | Unavailable |
| `VITE_KANBAN_SURFACE` | `custom`. Read as metadata. This client does not select a server, plan or sign-in policy from it. | Unavailable |
| `VITE_LOCAL_DEV_USER` | `local-dev@example.invalid`. Fictional identity used only by the development authentication adapter. | Unavailable |
| `VITE_USE_HTTPS_FOR_LOCAL_API` | `false`. Legacy fallback selector in [the API client](../src/services/kanbanApi.ts) for `http://localhost:5002` or `https://localhost:7002`. Normal configuration always supplies an API origin first. Change `VITE_API_BASE_URL` to choose the endpoint. | Unavailable |

The Docker build defaults `BOARDS_SIGN_IN_MODE` to `oidc` and accepts only `oidc` or `direct`. Direct builds require at least one provider flag literally equal to `true`. The build context [excludes local settings](../community/Dockerfile.dockerignore). Rebuild after changing arguments. Setting variables on a running Nginx container cannot regenerate the bundle. `BOARDS_WEB_DIR` is a separate API Compose input locating this checkout. It defaults to `../kanban-tasker-web`.

### Mode and origin checks

- `oidc` and `direct` select independent behavior. Use HTTPS for both web and API origins outside loopback. The local origins may use HTTP on `127.0.0.1`, `localhost` or `[::1]`. Keep schemes, hosts and ports consistent with your registrations.
- `providers` and `browser-session` retain the managed client behavior, including its provider and plan presentation. These modes do not use the independent Microsoft and Apple button switches. The API setting `Authentication__Mode=Providers` corresponds to **`direct`** in the independent browser.
- `local-dev` is a development fixture. It requires Vite's `DEV` flag, the `development` deployment environment and two loopback origins. The supported independent API rejects local development authentication. Use a real local OIDC session for integration tests.
- Vite supplies `import.meta.env.MODE` and `import.meta.env.DEV`. An unrecognized authentication mode fails startup. Deployment environment and Vite mode have separate purposes.

## Single sign-on

For the disposable installation the Vite development defaults already point to the local API. To make those values explicit, use the following in `.env.local`.

```dotenv
VITE_AUTH_MODE=oidc
VITE_API_BASE_URL=http://127.0.0.1:51470
VITE_GOOGLE_SIGN_IN_ENABLED=false
```

On the API select `Authentication__Mode=Oidc`. Set `Authentication__Oidc__Authority`, `Authentication__Oidc__ClientId`, `Authentication__Oidc__ApiOrigin` and `Authentication__Oidc__WebOrigin`. Keep any required client secret there. The browser opens the API's `/signin` endpoint. Register the **API origin** followed by `/signin-oidc` at the issuer. The API validates the identity and returns the browser to the web origin.

## API checks for both independent modes

Configure these settings on the API. The disposable sandbox already supplies the workspace origin and its own approved users.

1. Include the exact web origin in `Cors__AllowedOrigins__0` and, when configured separately, `Authentication__BrowserSessions__AllowedOrigins__0`. Use the next free index for an additional origin. Prefer same-site HTTPS origins and allow credentialed requests.
2. Both self-hosted profiles require `Authentication__EnvironmentAccess__Mode=EmailAllowlist`. Add permitted verified email addresses at `Authentication__EnvironmentAccess__AllowedEmails__0`, `__1` and so on. Check the identity returned by the provider if sign-in succeeds there but the API refuses the user. Keep this list off the client.
3. Restart the API after configuration changes. Check `/health/ready` on the API origin, then sign in and reload the client. If the wrong API receives the session request, check the [runtime and build settings](#how-settings-load), the selected mode and any shell pointer before changing the identity registration.

## Direct sign-in

Select `Authentication__Mode=Providers` on the API and set `Installation__ApiOrigin` to its public origin for file transfers. Use the API repository's provider installation guide for allowed identities, tenant and audience validation, browser sessions and callbacks. Enable only the providers you own on both sides. This starting template has all buttons off. Replace the example origin and set at least one flag and its corresponding fields before use.

```dotenv
VITE_AUTH_MODE=direct
VITE_API_BASE_URL=https://api.example.invalid
VITE_DEPLOYMENT_ENVIRONMENT=staging
VITE_MICROSOFT_SIGN_IN_ENABLED=false
VITE_GOOGLE_SIGN_IN_ENABLED=false
VITE_APPLE_SIGN_IN_ENABLED=false
```

| Provider | Registration and settings |
| --- | --- |
| Microsoft | Set `Authentication__Microsoft__Enabled=true` on the API. Register the web origin and its `/msal-popup.html` URL as SPA redirects. Set `VITE_ENTRA_CLIENT_ID` to the nonzero SPA UUID, `VITE_ENTRA_TENANT_ID` to the tenant and `VITE_API_SCOPE` to a delegated `api://` or `https://` scope such as `api://YOUR-API-APPLICATION-ID/access_as_user`. Grant consent. [MSAL settings](../src/security/msalConfig.ts) use the web origin for sign-out. |
| Google | Set `Authentication__Google__Enabled=true` on the API. Register the exact web origin with Google. Match `VITE_GOOGLE_CLIENT_ID` to `Authentication__Google__ServerClientId`. Configure the allowed client IDs on the server. Preserve the same-origin button frame. |
| Apple | Set `Authentication__AppleSignIn__Enabled=true` on the API. Keep the Services ID, signing key and team settings there. Register the API's HTTPS `/api/v1/auth/apple/callback`. Allow the web origin plus `/auth/callback` for sign-in and `/account` for linking and verification. [Android App Links](../examples/android-app-links/README.md) use a different callback. |

### Google deployment checks

When Google is enabled, [the startup policy](../src/config/googleEnvironmentPolicy.ts) checks a web client ID shaped like `digits-name.apps.googleusercontent.com`. Unknown environments fail direct Google sign-in at startup. Choose the correct deployment environment explicitly.

| Environment | Required checks in addition to the client ID format |
| --- | --- |
| `development` | Independent origin rules apply. No approval pin required. |
| `play-local` | Client ID matches `VITE_APPROVED_TEST_GOOGLE_CLIENT_ID`. Both origins use HTTP on `localhost` or `127.0.0.1`. |
| `staging` | Matches `VITE_APPROVED_TEST_GOOGLE_CLIENT_ID`. Both origins use non-development HTTPS hosts. |
| `production` | Matches `VITE_APPROVED_GOOGLE_CLIENT_ID`. Both origins use non-development HTTPS hosts. |

Maintain the approved value separately from the enabled ID. In a disposable configuration, substitute a different sample client ID and confirm a protected mode refuses to start. Keep the API's provider validation active.

## Test tooling inputs

The following process values affect tests only. Leave optional flags unset for normal coverage. [Playwright](../playwright.config.ts) uses a single Chromium worker, zero retries and failure artifacts under `artifacts/playwright/`.

| Input | Default and effect |
| --- | --- |
| `CI` | Unset locally. Any nonempty value rejects focused-only browser tests and blocks a local settings pointer. |
| `GITHUB_ACTIONS` | Unset locally. A nonempty value also blocks `KANBAN_SETTINGS_FILE`, even if `CI` is unset. |
| `TZ` | [Vitest](../vitest.config.ts) sets this per date project to `UTC`, `America/New_York`, `Asia/Tokyo`, `America/Santiago` and `Australia/Lord_Howe`. Other projects use the process environment. |
| `BOARD_LOADING_SCREENSHOT_DIR` | Unset. Directory for optional board loading PNGs. |
| `BOARD_VIEW_SCREENSHOT_DIR` | Unset. Directory for optional board viewport PNGs. |
| `KANBAN_OVERLAY_LARGE` | Off. `1` adds paged board overlay fixture rows. |
| `KANBAN_OVERLAY_SLOW_CPU` | Off. `1` selects 6× CPU throttling in the overlay lifecycle test. |
| `KANBAN_SMOKE_FIXTURE_DIR` | Unset. An absolute path replaces the sibling fixture choices for the local and native OIDC scripts. See [custom fixture locations](development.md#custom-fixture-locations). |
| `KANBAN_TEST_CPU_THROTTLE` | `1`. The bounded board window test also accepts `4` for a slower CPU. |
| `KANBAN_TEST_KEYBOARD_PICKUP` | Off. `1` stops the bounded board window test after keyboard traversal, skipping later checks. |
| `SCHEDULE_WINDOW_CPU_RATE` | `1`. Integer from 1 to 4 for the schedule window test's CPU throttle. |

See [integration checks](development.md#disposable-integration-checks) for smoke script arguments and required local files.

## Attachment size

Independent web builds use the operator’s API for upload authorization. With Billing disabled, a positive integer in the server’s `attachments.max_file_size_bytes` feature sets a per-file limit in bytes. Zero means the operator has set no file cap. If an older server omits the setting, the browser asks the server to approve the upload. With Billing enabled, the server checks the plan and installation limits. No browser setting can grant extra storage.

Storage capacity, blocked extensions and proxy request limits still apply. For Azure block uploads, the block size must keep each file within [Azure’s 50,000 committed blocks](https://learn.microsoft.com/en-us/rest/api/storageservices/put-block-list). The managed web build retains its existing 150 MiB client check.
