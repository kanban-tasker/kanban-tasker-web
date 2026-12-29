# Optional Android App Links

[Web hosting](../../docs/hosting.md) · [Provider settings](../../docs/configuration.md#direct-sign-in)

Use this example for an independent Android installation enabling Apple sign-in or new Microsoft To Do connections. Microsoft and Google sign-in use their native SDK callbacks. These files live outside the web bundle. The operator must install them on a dedicated HTTPS hostname.

## Match the return paths

| Path | Handler |
| --- | --- |
| `/api/v1/auth/apple/callback` | API handling the Apple provider return |
| `/auth/callback` and `/account` | React web sign-in and account flows |
| `/mobile/callback` | Verified Android App Link. If the browser reaches the server, return a non-cacheable 404. |
| `/.well-known/assetlinks.json` | Public association between your hostname, installed application ID and trusted signing certificate |

## Install the association

1. Choose an HTTPS web origin you control with a dedicated lowercase DNS hostname and no explicit port. Configure the Android build with `BOARDS_API` and `BOARDS_WEB` set to your HTTPS origins and `BOARDS_AUTH_MODE=providers`. Supply at least one login provider. For Apple sign-in enable `BOARDS_APPLE_ENABLED=true`. Register the exact web return URL ending in `/mobile/callback` on the API in `Authentication:AppleSignIn:AllowedReturnUrls` for Apple or `MicrosoftTodo:OAuth:AllowedReturnUrls` for Microsoft To Do. The latter can work with Apple disabled.
2. Copy [assetlinks.json.example](assetlinks.json.example) into a private deployment directory as `assetlinks.json`. Replace both markers with the **installed** application ID and SHA-256 fingerprint of the certificate signing that build. The independent application ID depends on the API origin. A Play installation uses the Play app signing certificate. Register only trusted signing certificates. Keep debug certificates off live domains.
3. Install the [Nginx fragment](nginx.conf.example) or equivalent rules before any SPA fallback or redirects. The fragment reads `/etc/boards/android/assetlinks.json`. Serve the association file over HTTPS with status 200, `application/json` and no redirect.
4. Disable callback query capture across the CDN, load balancer, ingress, access logs, tracing and monitoring. Keep Android Apple sign-in disabled if any layer cannot exclude those values.

## Verify before enabling sign-in

Confirm the association file is served directly and that Android verifies the exact app and domain. Repeat after a signing change or a change of API origin. Test the browser fallback with the bare `/mobile/callback` path. Expect 404 with `Cache-Control: no-store`, no redirect, no React bootstrap and no query logging or reflection. Never submit real authorization codes to test tools.

On Android 12 or later, verify that the domain is OS-verified and link handling is enabled. A manually selected domain alone is insufficient. The device should handle the verified link directly. The API must still validate the callback and the corresponding flow.
