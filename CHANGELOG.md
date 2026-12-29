# Changes

## Unreleased

Kora treats a blank or whitespace-only regional policy version as unavailable and keeps the unsent draft until the server returns a valid decision.

Invalid authentication mode names now stop startup. Both independent sign-in modes require HTTPS outside loopback and reject API addresses containing paths, credentials or query strings.

The browser client supports server-managed OIDC and operator-configured direct sign-in. The evaluation stack uses the local identity realm by default. Browser settings can contain only public configuration.

See the [compatibility notes](COMPATIBILITY.md) before changing an existing installation.
