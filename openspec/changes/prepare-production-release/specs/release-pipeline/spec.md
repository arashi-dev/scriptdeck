# Spec Delta

## Purpose

Standardizes synchronized monorepo version bumping, automated changelog generation, continuous integration verification, and multi-platform GitHub Release plus npm publishing for ScriptDeck.

## ADDED Requirements

### Requirement: Synchronized version bumping across workspace manifests
The release tool SHALL update the semantic version identically across every workspace package manifest, the Antigravity plugin manifest, and the thin npm installer package in one atomic operation.

#### Scenario: Running bump helper with semver keyword or explicit version
- **WHEN** a maintainer runs `pnpm release <patch|minor|major|x.y.z>` on a clean working tree
- **THEN** the release script SHALL validate tests, compute or validate the target semantic version, and update `package.json` at root, `packages/shared`, `apps/core`, `apps/cli`, `apps/antigravity`, the thin npm bootstrapper package, and `apps/antigravity/plugin.json` to the exact same version

#### Scenario: Rejecting dirty git workspace or invalid version
- **WHEN** `pnpm release` runs with uncommitted tracked changes or an invalid version argument (unless `--dry-run` is specified)
- **THEN** the script SHALL exit non-zero without mutating manifests or creating tags

### Requirement: Automated changelog generation and tag creation
The release tool SHALL generate structured `CHANGELOG.md` entries from commits since the prior release tag and create a matching `vX.Y.Z` git tag.

#### Scenario: Generating changelog section from commit history
- **WHEN** `pnpm release` prepares version `X.Y.Z`
- **THEN** it SHALL collect commits since the previous `v*` tag (or repository root if no prior tag exists), format grouped notes under `[X.Y.Z]` at the top of `CHANGELOG.md`, commit the changes, and create annotated tag `vX.Y.Z`

#### Scenario: Supporting dry-run and no-push verification
- **WHEN** a maintainer passes `--dry-run` or `--no-push` to `pnpm release`
- **THEN** `--dry-run` SHALL preview the version, changelog diff, and tag without writing files or tags, and `--no-push` SHALL commit and tag locally without pushing to origin

### Requirement: Continuous integration validation across supported platforms
GitHub Actions CI SHALL validate workspace builds, linting, and automated tests on pull requests and `main` pushes.

#### Scenario: Running CI on pull request or main push
- **WHEN** code is pushed to `main` or opened in a pull request
- **THEN** the CI workflow SHALL install dependencies with `pnpm`, run `pnpm run build`, `pnpm run lint`, and `pnpm test`, and fail the check if any workspace task fails

### Requirement: Multi-platform release artifact build and publishing
Tagging `v*` (or triggering manual release dispatch) SHALL build self-contained runtime bundles, checksum manifests, `latest.json`, GitHub Release assets, and the thin npm launcher package.

#### Scenario: Packaging self-contained per-platform runtime archives
- **WHEN** the release workflow executes for tag `vX.Y.Z`
- **THEN** it SHALL verify tests pass, bundle `apps/antigravity/dist/ui-bundle.js`, resolve `workspace:*` packages cleanly, package per-platform runtime archives (`win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`) with matching `node-pty` binaries, and generate `SHA256SUMS.txt`

#### Scenario: Publishing release manifest, installers, and npm bootstrapper
- **WHEN** all platform runtime archives succeed
- **THEN** the workflow SHALL emit `latest.json` referencing every platform archive URL and SHA-256 digest, publish the GitHub Release with changelog notes plus `install.sh` and `install.ps1`, and publish the thin `scriptdeck` wrapper package to npm when its version is not yet published
