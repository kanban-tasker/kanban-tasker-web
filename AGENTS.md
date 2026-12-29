# Working on the Kanban web client

Follow [the architecture](docs/architecture.md) and [the contribution guide](CONTRIBUTING.md) when making changes. Use [the setup guide](README.md) and [development checks](docs/development.md) for local work.

- Trace UI changes through the feature, shared API client and response models. Preserve session isolation across accounts and API origins. Keep authenticated writes protected by the session CSRF header.
- Check the server's effective permissions before loading workspace content. An unavailable overview must keep protected data locked. Preserve the owner export path and hide purchase prompts when Billing is disabled.
- Follow [configuration](docs/configuration.md) and [hosting](docs/hosting.md) for sign-in and deployment changes. Browser settings are public. Keep provider secrets on the server.
- Reproduce fixes with fictional records and a failing test. Use the [web testing skill](.agents/skills/kanban-web-testing/SKILL.md) to choose local checks and report coverage.
- Follow [security reporting](SECURITY.md) for sensitive findings and [release guidance](docs/releases.md) for version changes. Keep user data, cookies and browser traces out of commits.
