# Contributing to Web client

The [official icons and logos](ARTWORK.md) have their own terms. Keep this notice with copies of the artwork. Use a distinct name and artwork for an independent release or hosted service.

Start with the [local setup](README.md). Work from the current development revision and keep the change focused. For a fix, include a regression test that fails on the previous behavior. For a UI change, include a fictional example and check keyboard access and text scaling.

## Local checks

Use Node 24.15+ with the repository lockfile and Corepack. Run browser tests in a disposable Chromium profile. Set the API origin and the allowed web origin together before building the static site.

```sh
corepack yarn install --immutable
corepack yarn typecheck
corepack yarn lint
corepack yarn vitest run
corepack yarn build
corepack yarn playwright install chromium
corepack yarn test:browser
```

Check login, logout and reload. Keep a browser tab open across a server update and repeat a task edit. Test Today in both layouts with a narrow viewport and a keyboard. Check focus after closing dialogs. With Billing disabled, Account and workspace views must omit offers, purchase controls and credit prompts. With Billing enabled, check a denied account can still reach the supported owner export path.

## Rights and attribution

Submit original work you have permission to contribute under the [MIT license](LICENSE.txt). For third-party code or artwork, identify the source, version, license and any modifications in your pull request. Preserve required notices and update [third-party notices](THIRD_PARTY_NOTICES.md) and [license texts](THIRD_PARTY_LICENSES.txt) as needed. Keep official hosted assets and private configuration out of contributions.

## Sending a change

Explain the behavior before and after the change and list which checks ran. Call out any required configuration, migration or rollback steps. Keep local settings, provider registrations, store files and real user data out of the diff. List the source and redistribution terms of new dependencies and assets. Use the [private process](SECURITY.md) for sensitive reports.
