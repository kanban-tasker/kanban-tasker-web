# Third-party notices

Official Kanban Tasker icons and logos are covered separately in ARTWORK.md in the source repository. You may use them for private builds and contributions. Use your own name and artwork for an independent release or hosted service.

The [MIT license](LICENSE.txt) covers original project code. Third-party software, fonts, icons and brands retain their respective terms. Use distinct branding for independent releases.

The project MIT license includes the original neutral boards icon and the sample screenshot, apart from third-party work they contain. The official hosted brand and provider marks are separate.

The Google Identity Services SDK renders the active sign-in button. The account and refresh views use [Google's supplied G](https://developers.google.com/static/identity/images/g-logo.png), stored unchanged as `src/features/auth/g-logo.png`. Follow [Google's branding guidelines](https://developers.google.com/identity/branding-guidelines). Keep the Microsoft mark and the Apple sign-in label in their provider contexts. Preserve [Lucide and Feather notices](THIRD_PARTY_LICENSES.txt) when shipping the icon components.

The `@mui/icons-material` React components use the MIT license. The underlying [Google Material Icons](https://developers.google.com/fonts/docs/material_icons#licensing) artwork uses the Apache License 2.0. Its terms are included in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).

`yarn build` writes `LICENSE.txt`, `THIRD_PARTY_LICENSES.txt` and `THIRD_PARTY_NOTICES.md` to the site root. Keep all three files with the site, including the notification worker and static assets.

## Dependency references

This table covers direct declarations, tests and build inputs. The [license and notice texts](THIRD_PARTY_LICENSES.txt) include additional locked packages where available. Before distributing a binary, site or image, reconcile its exact contents with the resolved dependency graph and include all applicable terms.

| Dependency | Version or revision | Scope | Terms or source |
|---|---|---|---|
| `actions/checkout` | de0fac2e4500dabe0009e67214ff5f5447ce83dd | Verification | [Upstream license](https://raw.githubusercontent.com/actions/checkout/de0fac2e4500dabe0009e67214ff5f5447ce83dd/LICENSE) |
| `actions/setup-node` | 249970729cb0ef3589644e2896645e5dc5ba9c38 | Verification | [Upstream license](https://raw.githubusercontent.com/actions/setup-node/249970729cb0ef3589644e2896645e5dc5ba9c38/LICENSE) |
| `Yarn` | 4.12.0 | Build | See upstream distribution |
| `nginxinc/nginx-unprivileged` | stable-alpine | Container | See upstream distribution |
| `node` | 24-bookworm | Container | See upstream distribution |
| `@azure/msal-browser` | 5.10.0 | Application | MIT |
| `@azure/msal-react` | 5.4.0 | Application | MIT |
| `@dnd-kit/collision` | 0.4.0 | Application | MIT |
| `@dnd-kit/helpers` | 0.4.0 | Application | MIT |
| `@dnd-kit/react` | 0.4.0 | Application | MIT |
| `@emotion/react` | 11.14.0 | Application | MIT |
| `@emotion/styled` | 11.14.1 | Application | MIT |
| `@mui/icons-material` | 9.0.1 | Application | MIT |
| `@mui/material` | 9.0.1 | Application | MIT |
| `@playwright/test` | 1.64.1 | Build and test | Apache-2.0 |
| `@tanstack/react-virtual` | 3.13.26 | Application | MIT |
| `@testing-library/dom` | 10.4.2 | Build and test | MIT |
| `@testing-library/react` | 16.3.3 | Build and test | MIT |
| `@testing-library/user-event` | 14.6.8 | Build and test | MIT |
| `@types/jsdom` | 30.0.0 | Build and test | MIT |
| `@types/node` | 26.6.5 | Build and test | MIT |
| `@types/react` | 19.2.17 | Build and test | MIT |
| `@types/react-dom` | 19.2.3 | Build and test | MIT |
| `@vitejs/plugin-react` | 6.0.1 | Build and test | MIT |
| `cross-env` | 10.1.0 | Build and test | MIT |
| `jsdom` | 30.1.3 | Build and test | MIT |
| `lucide-react` | 1.14.0 | Application | ISC |
| `oxlint` | 1.99.0 | Build and test | MIT |
| `react` | 19.2.8 | Application | MIT |
| `react-dom` | 19.2.8 | Application | MIT |
| `react-markdown` | 10.1.0 | Application | MIT |
| `react-router` | 8.5.3 | Application | MIT |
| `remark-gfm` | 4.0.1 | Application | MIT |
| `typescript` | 6.0.3 | Build and test / Other locked | Apache-2.0 |
| `vite` | 8.1.7 | Build and test | MIT |
| `vitest` | 5.0.5 | Build and test | MIT |
