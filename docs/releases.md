# Release versions

The Git tag identifies a release of this repository. The entries in [release-versions.json](../release-versions.json) identify its components. A documentation fix can advance the repository tag while leaving every component version unchanged. These values record release history. They do not select a server, change an installed application, or submit a store update.

## Development

1. Branch from `develop` into `feature/<name>`. Use a pull request to bring the change back to `develop`.
2. Run GitVersion 6.8.0 against a full clone with tags. Use `dotnet-gitversion /showvariable SemVer` after installing the tool. The [GitFlow configuration](../GitVersion.yml) uses alpha builds on `develop` and beta builds for release candidates.
3. Prepare `release/X.Y.Z` from `develop` or `hotfix/X.Y.Z` from `main`. Update the entry for each component being released and review the matching build inputs. Leave the other entries unchanged.
4. Merge into `main` with a merge commit. The stable tag `vX.Y.Z` belongs to that merge. Include previous and current component versions in the notes. Bring the tagged commit back to `develop` with a merge commit to retain its ancestry.

## Component versions

- **react** — The web client uses X.Y.Z. A hosting service can append build metadata to identify a specific deployment.

The initial entries carry forward earlier release records. A store submission can still be under review. Check actual distribution records and previously reserved build numbers before publishing. Fork maintainers can start their own component history and must use their own signing credentials.

## Release automation

[Release](../.github/workflows/release.yml) runs after a maintainer merges a release or hotfix pull request from this repository into `main`. The branch must be named `release/X.Y.Z` or `hotfix/X.Y.Z`. Use a merge commit and keep the branch name in the merge message so GitVersion can identify the release. The workflow checks the exact branch head, merge and calculated version. It publishes a GitHub release with a component table and generated change notes. It has no deployment or store signing credentials.

[Sync Main To Develop](../.github/workflows/sync-main-to-develop.yml) then opens or reuses a pull request to bring the released revision back into `develop`. Review the PR and choose **Create a merge commit**. To retry synchronization after a successful release, run the sync workflow on `main` with the existing stable tag, including its `v` prefix.

Both workflows require Actions to be enabled on the named public upstream repository. Private copies and forks skip the release jobs. For a fork's own release process, review the repository name, numeric ID, tag policy and workflow permissions first. Pull requests from forks cannot trigger an upstream release.

## Dependency inventories

For new stable releases, download `kanban-tasker-web.cdx.json` from the GitHub release. These CycloneDX 1.6 JSON files list the dependencies resolved at the release commit. Each file records the repository tag, commit and component version. See [compatibility checks](../COMPATIBILITY.md) for the client and server combinations tested. Older releases can predate this workflow.

Use Node.js 24 with Corepack. This lists all resolved Yarn workspace dependencies, including development and optional packages. Local patch hashes refer to the checked-in patch. A package can appear here even if it is absent from a production bundle.

To reproduce the inventory, use a clean checkout of a stable tag that contains the [generator](../scripts/release-sbom.py). Run the following from the repository root with Python 3.11 or later in a Bash shell. The output directory must be new.

```sh
tag=$(git describe --tags --exact-match --match 'v[0-9]*')
corepack yarn install --immutable --mode=skip-build
corepack yarn info --all --recursive --json --manifest > yarn-info.ndjson
python -I scripts/release-sbom.py "$tag" "$(git rev-parse HEAD)"
```

Compare the SHA-256 hashes with the GitHub release asset digests. The read-only job resolves dependencies. The release job checks the tag and commit before attachment. A retry can fill in a missing asset. If an existing digest differs, investigate the discrepancy and keep the original asset.

## Optional container releases

When enabled, the upstream workflow uses the stable GitVersion number without the leading `v`. For example, a repository release `v1.2.3` would produce `ghcr.io/kanban-tasker/web:1.2.3`. The component version can differ. Check the repository's Packages list for available versions. There is no floating `latest` tag.

The image serves the web client on port 8080 in same-origin OpenID Connect mode. Route API calls and sign-in callbacks to the API before the static site. For a separate API origin or direct providers, build from source with your [hosting settings](hosting.md).

The workflow builds the [Dockerfile](../community/Dockerfile) for Linux AMD64, starts it with networking isolated and passes that tested image to a separate publisher. Only the publisher receives package write access. It checks the release and image labels, rejects a conflicting tag and records the digest after pulling the image back. Pin that digest when deploying. The source dependency inventory excludes base-image software.

Maintainers can opt in by setting the Actions variable `PUBLISH_CONTAINERS` to `true` on the upstream repository before a release. Check [package permissions and visibility](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) separately after the first push. Leave the variable unset to publish the release and inventories alone.
