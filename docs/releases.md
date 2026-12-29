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
