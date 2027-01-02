# Changes

## 0.2.0

The web client advances to 0.3.0. Checklist edits now survive more interruptions, including a late response from another page of steps or a missing save confirmation. If a step disappears while you edit it, you can recover the draft.

Each release now includes a downloadable [dependency inventory](docs/releases.md).

The Kanban Tasker web app is now open source. Go to **Account → Updates** to [view the source on GitHub](https://github.com/kanban-tasker/kanban-tasker-web) and find the contribution guide.

## 0.1.0

Kora treats a blank or whitespace-only regional policy version as unavailable and keeps the unsent draft until the server returns a valid decision.

Invalid authentication mode names now stop startup. Both independent sign-in modes require HTTPS outside loopback and reject API addresses containing paths, credentials or query strings.

The browser client supports server-managed OIDC and operator-configured direct sign-in. The evaluation stack uses the local identity realm by default. Browser settings can contain only public configuration.

See the [compatibility notes](COMPATIBILITY.md) before changing an existing installation.
