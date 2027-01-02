# Kanban Tasker web client

Plan work in Today, Boards, lists and the scheduler. This React and TypeScript client connects to a Kanban Tasker API that stores workspace data, authenticates members and enforces access. You can run the client and API without Billing, a payment account or an Admin site.

[First run](#first-run) · [Architecture](docs/architecture.md) · [Configuration](docs/configuration.md) · [Contributing](CONTRIBUTING.md)

![Spring planting board with garden tasks in Backlog, Ready, In progress and Done](docs/images/boards.png)

[Plan a planting day on the web (40 s, silent MP4)](docs/demos/planting-day.mp4) · Create a high-priority, all-day task with two steps. Finish sorting the seeds, drag that card to Done and find the new task in Today.

The examples use fictional data in dark mode. Both light and dark modes are supported.

## First run

**For a working local workspace, start with the Docker Compose stack.** It supplies the API, a database and a local OpenID Connect (OIDC) provider. The default demo needs no external account, Billing service, Staging environment or React settings file.

| Goal | Start with |
| --- | --- |
| Try the UI without an API or sign-in credentials | [Run a browser test](#try-the-client-without-an-api) with fictional records. |
| Sign in and save test records | [Start the disposable stack](#run-the-local-stack) with Docker Compose and the API checkout. |
| Edit the React client with live reload | [Run Vite](#develop-against-the-api) alongside the loopback API and identity service. |
| Connect to your own infrastructure | Choose [single sign-on or direct providers](docs/configuration.md) and [configure your web host](docs/hosting.md). |

### Try the client without an API

From this checkout, use Node 24.15+ and Corepack with the pinned Yarn 4.12.0. Playwright starts a temporary loopback server and supplies the test data.

```sh
corepack yarn install --immutable
corepack yarn playwright install chromium
corepack yarn playwright test tests/browser/tasks/taskChecklistSave.test.ts
```

The two tests check that an uncertain save never adds a step twice, at phone and desktop widths. Add `--headed` to watch them run. For an interactive workspace that keeps your changes, use the local stack below.

### Run the local stack

Place the [Kanban Tasker API checkout](https://github.com/kanban-tasker/kanban-tasker) and `kanban-tasker-web` side by side. Use PowerShell 7.4+ and Docker Compose v2 with Linux containers. For a different layout set `$env:BOARDS_WEB_DIR` to this React checkout's absolute path in the PowerShell session running Compose. Keep loopback ports 51470–51472 free. Check `docker compose ls` before starting so you do not reuse another checkout's `boards-sandbox` project.

Run these commands in a **fresh API checkout**. The first command generates private local settings and test identities. Run it once. Keep the generated files and data volumes together.

```powershell
./tools/New-LocalSandbox.ps1 -Compose
docker compose up --build -d
docker compose ps
```

Once [API readiness](http://127.0.0.1:51470/health/ready) returns 200, open [the web app](http://127.0.0.1:51472). Choose **Continue with single sign-on**. The Keycloak page under `127.0.0.1:51471/realms/boards` is the demo identity provider. In the API checkout's ignored `.community/compose/realm.json`, find `owner` under `users` and use that user's `credentials[0].value` as the password. Keep the file private. Use `127.0.0.1` consistently. Switching to `localhost` changes the origin.

Create a board, save a task and reload its page. Check `member` in a second browser profile. That user must have no access to the owner's private board. Confirm the API rejects `denied`. Use `docker compose down` in the API checkout to stop the demo. Resume with `docker compose up -d`. Keep this disposable stack on loopback.

### Develop against the API

For the [local stack](#run-the-local-stack), start Compose and then run `docker compose stop web` in the API checkout to release port 51472. Leave the API, database and identity service running. The sandbox uses the React development defaults, so a clean checkout needs no `.env.local` or provider registration. For your own API, [configure the matching origins and sign-in method](docs/configuration.md) instead.

In this **React checkout**, use Node 24.15+ and Corepack with the pinned Yarn 4.12.0. For the sandbox, start in a shell without `KANBAN_SETTINGS_FILE` or `VITE_*` overrides.

```sh
corepack yarn install --immutable
corepack yarn dev --host 127.0.0.1 --port 51472 --strictPort
```

Open [the sandbox web origin](http://127.0.0.1:51472) in a fresh browser profile. In the Network panel check that `/api/v1/auth/browser/session` goes to `http://127.0.0.1:51470`. Choose **Continue with single sign-on** and check that the browser visits the API's `/signin` endpoint. Sign in as `owner`, create a test task and reload. Sign out and confirm the workspace closes.

For [automated integration checks](docs/development.md#disposable-integration-checks) on a fresh disposable stack, use `corepack yarn smoke:local ../kanban-tasker/.community/compose` from a second React terminal with Playwright Chromium installed. For another checkout layout, [configure the trusted fixture directory](docs/development.md#custom-fixture-locations) in that terminal first. This command creates and removes records and writes a private export. Use `--static` only when testing the packaged site.

After stopping Vite, `docker compose start web` in the API checkout restores the packaged client.

## Settings

For an independent installation select `oidc` for server-managed OpenID Connect or `direct` for individual sign-in buttons. Both work with the `SelfHosted` and `SelfHostedWithBilling` API profiles. The API decides whether Billing is enabled. Use an ignored `.env.local` for public Vite overrides or [link an external configuration file](docs/configuration.md#reuse-settings-across-checkouts). Never submit your deployment settings or local paths with a contribution. See [all browser inputs](docs/configuration.md#browser-inputs).

### Optional direct sign-in

Enable only the Microsoft, Google or Apple registrations you own. Match the API's `Providers` mode and configure the exact redirects described in [direct sign-in](docs/configuration.md#direct-sign-in). Keep confidential settings on the API.

## Static hosting

`corepack yarn build` writes `dist/`, including the three [license and notice files](docs/hosting.md#static-build). Serve the entire directory at the site root. A static build defaults to the page origin for API calls. See [hosting and troubleshooting](docs/hosting.md) for a standalone Docker build, reverse proxy ordering, access checks and upgrades.

## Checks

From a clean React checkout with Node 24.15+ and Corepack, run the following. These tests use fictional data and need no external registration.

```sh
corepack yarn install --immutable
corepack yarn typecheck
corepack yarn lint
corepack yarn vitest run
corepack yarn build
corepack yarn playwright install chromium
corepack yarn test:browser
```

For a quick browser check use `corepack yarn playwright test tests/browser/account/independentCatalog.test.ts`. See [architecture and local testing](docs/development.md) for the source layout, scale tests and optional checks against a disposable installation.

## Forks and branding

Local builds include the official Kanban Tasker icons. You can clone, fork, test and contribute with them in place. Before distributing your own app or offering your own service, choose a distinct name and replace the official artwork. The [artwork terms](ARTWORK.md) list the files to replace. You may describe your project as “based on Kanban Tasker.”

Use your own site title, favicon, web app manifest and support links. Configure your own domain and sign-in registrations. Keep provider logos with their sign-in controls and follow the [provider notices](THIRD_PARTY_NOTICES.md).

The [MIT license](LICENSE.txt) covers original code and neutral sample artwork. Keep its copyright and license notices. The official icons and logos have separate terms.

## Project guides

[Architecture](docs/architecture.md) · [Development and tests](docs/development.md) · [Settings and sign-in](docs/configuration.md) · [Hosting and troubleshooting](docs/hosting.md) · [Android App Links](examples/android-app-links/README.md) · [Release versions](docs/releases.md)

[Compatibility and upgrades](COMPATIBILITY.md) · [Contributing](CONTRIBUTING.md) · [Getting help](SUPPORT.md) · [Private reporting](SECURITY.md) · [Changes](CHANGELOG.md)

[License](LICENSE.txt) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Third-party licenses](THIRD_PARTY_LICENSES.txt)
