# Host and verify the web client

[First run](../README.md) · [Browser configuration](configuration.md) · [Compatibility and rollback](../COMPATIBILITY.md)

## Choose the API origin

For local development use the [disposable stack](../README.md#run-the-local-stack). For remote hosting use HTTPS and a dedicated web origin. Keep the API and web host on the same site where practical. Configure credentialed CORS, browser session origins and cookie policy on the API.

| Layout | API selection | What the host must do |
| --- | --- | --- |
| Separate origins | Set `VITE_API_BASE_URL` to the public API origin, for example `https://api.example.invalid`. | Serve the client at the web root. The browser must reach the API directly. A container service name generally cannot resolve from the browser. |
| Shared origin | Omit the API value for a normal static build. It defaults to the page origin. | Forward API routes and server callbacks to the API before applying browser navigation fallback. |

## Static build

From the React checkout with Node 24.15+ and Corepack, configure [your public inputs](configuration.md) and run the following.

```sh
corepack yarn install --immutable
corepack yarn build
```

Serve the contents of `dist/` at the site root. The [Vite build](../vite.config.ts) includes [LICENSE.txt](../LICENSE.txt), [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and [THIRD_PARTY_LICENSES.txt](../THIRD_PARTY_LICENSES.txt) beside `index.html`. Keep those files together when publishing a static build or packaging a container.

### Routing order

1. On a shared origin, send `/api/`, `/signin`, `/signin/native`, `/signin-oidc` and any enabled server integration endpoints to the API. Preserve cookies, methods and the external HTTPS origin. Keep authentication query values out of access logs.
2. If the Android installation uses Apple sign-in or starts new Microsoft To Do connections, reserve the [association and mobile callback paths](../examples/android-app-links/README.md) ahead of fallback.
3. Serve `/assets/`, `/push-sw.js`, `/msal-popup.html`, `/google-button.html` and any host-supplied runtime script as real files. Use correct content types and return 404 for missing assets. Preserve the Google button's same-origin frame while preventing unrelated sites from framing the app.
4. Serve `index.html` for client navigation such as `/boards`, `/account` and `/auth/callback`. Keep the browser's Apple return route separate from the API's provider callback. Verify a full reload at each route.
5. Revalidate HTML, runtime settings and the root push worker on each release. Publish hashed assets first and retain the previous release's assets while older tabs are open.

## Standalone container

With the API and issuer running on loopback and web port 51472 free, run from the React checkout.

```sh
docker build -f community/Dockerfile --build-arg VITE_API_BASE_URL=http://127.0.0.1:51470 -t boards-web .
docker run --rm -p 127.0.0.1:51472:8080 boards-web
```

Open [the client](http://127.0.0.1:51472). Stop the foreground container with Ctrl+C. The image runs unprivileged Nginx on port 8080. [The example configuration](../community/site.conf) handles deep links and refuses local API and OIDC callback paths. It supplies no API proxy. Add external routing for a shared origin. For separate HTTPS origins, rebuild with your public API origin.

Run `node community/check-site.ts` from another terminal to verify the local container. Browser navigation and `/auth/callback` should load the app. API, server sign-in and mobile callback requests should receive an uncached 404. The example access log omits query strings and referrers.

For individual provider buttons pass `--build-arg BOARDS_SIGN_IN_MODE=direct` plus the selected [provider flags and public values](configuration.md#browser-inputs). The default is `oidc`. Use the API checkout's `compose.providers.yaml` example for a separate loopback test. A running container retains its build values.

## Verify a release

Use synthetic data on a disposable installation. Record both client and API revisions, the public inputs, proxy rules and registration changes. Test the previous and new client against the same target API. Include a tab left open through the change and a fresh profile.

- Sign in, cancel a sign-in, reload the account, sign out and switch users. Check an account outside the allowlist. With direct sign-in repeat for each enabled provider using your test registrations.
- Open Today in both layouts. Use the keyboard at a narrow viewport, close a task dialog and verify focus returns. Save a board task, reload the deep link and inspect it in the same workspace. Verify another user cannot see private records.
- Test both [Billing states](development.md#account-and-plan-behavior). Verify attachment permissions and export a fictional workspace ZIP. Use a disposable checkout mapping and avoid purchases.
- With push disabled or permission denied, confirm task access still works. For a consenting test account with reminders configured, check worker registration, delivery, task navigation and opt-out. Verify that an upgrade preserves the current permission.
- Run the [local integration checks](development.md#disposable-integration-checks) for the selected profile. Keep the previous bundle, public settings and worker together for [rollback](../COMPATIBILITY.md#rollback). Restoring the client changes no server data. Leave user storage and subscriptions intact.

## Troubleshooting

| Symptom | Where to look |
| --- | --- |
| First page fails to load | Check the browser error, actual `VITE_AUTH_MODE`, enabled provider IDs, Google pin and web/API origin validation. Restart Vite or rebuild. Check any runtime overrides loaded before the module. |
| Vite cannot bind port 51472 | Stop the Compose `web` service or the other development server. Retain the registered web port. |
| Login loops or vanishes after reload | Check scheme, hostname, port, API credentialed CORS, cookie policy and the exact issuer redirect. Use `127.0.0.1` throughout the demo. Verify `/api/v1/auth/browser/session` returns JSON. |
| Login succeeds but access is denied | Verify the API account policy and effective entitlements. An unavailable overview must stay locked. Restore server connectivity and retry. |
| Google button missing or inaccessible | Confirm the enabled flag, registered web origin, client ID and deployment pin. Check that `/google-button.html` loads in a same-origin frame and the API challenge succeeds. |
| Task URL reload fails or JavaScript contains HTML | Check rewrite order, missing files and stale HTML. Keep old hashed assets reachable while tabs use them. |
| Reminders missing | Check HTTPS, browser support and permission, the root worker's URL, registration scope and server delivery settings. |

For [support](../SUPPORT.md) include a minimal reproduction, browser version and sanitized status codes. Never attach identity fixtures, cookies, raw callback URLs, exports or unreviewed traces.
