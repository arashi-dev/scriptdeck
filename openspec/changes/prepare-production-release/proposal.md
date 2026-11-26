# Proposal

## Why

ScriptDeck currently requires cloning the monorepo, installing `pnpm` and `bun`, building the browser bundle locally, and running `pnpm run setup:agent`—which links global CLI paths and sidecar/MCP entries directly into the local git checkout. Versions (`1.0.0`) are hardcoded in multiple manifests and `apps/cli/src/cli.js`, there is no CI/CD release pipeline or changelog workflow, and end users have no way to discover or install new updates without manually pulling and rebuilding. Preparing ScriptDeck for production makes installation a single command, keeps users effortlessly up to date with in-app and CLI 1-click/1-command upgrades, automates cross-platform builds and releases on GitHub (`arashi-dev/scriptdeck`) + npm (`scriptdeck`), and showcases the platform with Caveman-style docs and real UI + terminal screenshots.

## What Changes

- **Plug-and-Play Single-Command Installer (Hybrid GitHub Releases + `npx` Wrapper)**:
  - Distribute self-contained runtime releases under `~/.scriptdeck/` (`~/.scriptdeck/versions/<version>/`, active pointer, and `~/.scriptdeck/bin/scriptdeck` PATH shim) with resolved dependencies (`@scriptdeck/shared`, `ws`, platform `node-pty` binary) and prebuilt `apps/antigravity/dist/ui-bundle.js`—eliminating any need for `git clone`, `pnpm`, `bun`, `turbo`, or C++ build tools on user machines (Node.js `>=18` only).
  - Provide OS one-line installers (`install.ps1` for Windows PowerShell, `install.sh` for macOS/Linux) plus a thin zero-dependency `scriptdeck` npm package (`npx -y scriptdeck setup`) that downloads, checksum-verifies, and runs the exact same `~/.scriptdeck/` installation and Antigravity/AI-agent provisioning (`scripts/setup-agent.js` logic refactored to support both staged release installs and local dev checkouts).
  - Add clean `scriptdeck uninstall` command alongside updated `scripts/uninstall-plugin.js`.
- **Update Awareness & Single-Click / Single-Command Self-Updater**:
  - Replace hardcoded `1.0.0` strings with shared runtime version resolution, and expose `version` and `installMode` (`staged` vs `dev`) via `/api/health`.
  - Add non-blocking, TTL-cached update checks (`~/.scriptdeck/state/update-check.json`) against GitHub Releases CDN (`https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json`) to avoid API rate limits and preserve quiet stdio for `scriptdeck mcp` and `--json`.
  - Surface update-available notifications in the Antigravity UI (update indicator on `#agy-global-deck-pill`, update banner with 1-click **Update** button in the Popover and Command Deck, with confirmation warning only if scripts are actively running) and as a subtle stderr notice in interactive CLI commands.
  - Implement `scriptdeck update` CLI command and `POST /api/update` daemon endpoint using a detached lock-safe runtime swapper so Windows `node-pty` binaries never fail with `EBUSY`, re-syncing `~/.gemini/config/plugins/scriptdeck`, MCP configs, skills, and sidecar registration, and restarting via `ManageSidecar` for instant CDP UI hot-reload.
- **Tag-Driven GitHub Build/Release Workflow & Maintainer Guide**:
  - Add `pnpm release <patch|minor|major|x.y.z>` bump helper (`scripts/release.js`) to validate git cleanliness and tests, sync versions across root `package.json`, all workspace `package.json`s, `apps/antigravity/plugin.json`, and the thin `npx` package, prepend `CHANGELOG.md` from commits since the last tag, commit, and tag `vX.Y.Z`.
  - Add `.github/workflows/ci.yml` (test/lint/build verification) and `.github/workflows/release.yml` (triggered by `v*` tags or `workflow_dispatch`) to build `ui-bundle.js`, package per-OS/arch runtime archives (`win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`), emit `SHA256SUMS.txt` and `latest.json`, publish the GitHub Release + `install.ps1`/`install.sh` assets, and publish the thin `scriptdeck` npm package.
  - Author `docs/RELEASING.md` documenting version bumping, release execution, tag recovery/rollback, and GitHub secrets/OIDC setup (`NPM_TOKEN` / Trusted Publisher).
- **Caveman-Styled `README.md` & Automated Showcase Screenshots**:
  - Build an automated Playwright showcase capture script (`scripts/capture-screenshots.mjs`) rendering realistic dark-mode screenshots from the real `apps/antigravity/src/injector/` components and real `apps/cli/src/formatter.js` terminal output into `docs/screenshots/` (covering Antigravity sidebar/badges/popover, Global Command Deck + update banner, CLI overview tables, and live PTY terminal attach/logs).
  - Rewrite `README.md` in crisp Caveman style featuring the embedded screenshots, 1-command install snippets, CLI/MCP quick usage, auto-update workflow, uninstall instructions, and link to `docs/RELEASING.md`.

## Capabilities

### New Capabilities

- `standalone-installer`: Plug-and-play single-command installation (`install.ps1`, `install.sh`, `npx scriptdeck`), `~/.scriptdeck/` versioned runtime staging, `PATH` shim management, cross-mode Antigravity/MCP/skill/rules setup, and clean `uninstall`.
- `self-update`: Authoritative runtime version reporting, CDN-backed cached update discovery (`latest.json`), UI and CLI update-available notifications, active-task-aware 1-click UI upgrade, `scriptdeck update` CLI upgrade, and Windows lock-safe detached swapper.
- `release-pipeline`: Synchronized monorepo version bumping, automated `CHANGELOG.md` generation, GitHub Actions CI and tag-driven multi-platform release artifact packaging, `latest.json` / checksum emission, and thin npm wrapper publishing.

### Modified Capabilities

<!-- None: existing daemon lifecycle, script execution, and UI menu specs remain behaviorally intact. -->

## Impact

- `packages/shared`: Export runtime version helper/metadata and new `API_ROUTES` / `WS_EVENT_TYPES` constants for update status and triggers.
- `apps/core`: Update `/api/health` in `src/server.js`, add update checker + `POST /api/update` + detached runtime swapper, and ensure runtime path resolution works cleanly from staged `~/.scriptdeck/versions/<ver>/` as well as dev monorepo checkouts.
- `apps/cli`: Replace hardcoded `v1.0.0`, add `update` and `uninstall` commands, emit non-intrusive interactive update notices (skipping `--json` and `mcp`), and update `DaemonClient.resolveCoreEntry()` for staged layouts.
- `apps/antigravity`: Add update state + UI indicator on `#agy-global-deck-pill`, update banner with 1-click action and active-script guard in Popover and Command Deck, and keep `plugin.json` version synced.
- `packages/npx-installer` (or `packages/scriptdeck-cli`): New thin zero-dependency `scriptdeck` npm package providing `npx -y scriptdeck setup` / `update` / `uninstall`.
- `scripts/` & `.github/`: Add `install.sh`, `install.ps1`, `scripts/release.js`, `scripts/capture-screenshots.mjs`, update `scripts/setup-agent.js` & `scripts/uninstall-plugin.js`, and add `.github/workflows/ci.yml` + `.github/workflows/release.yml`.
- `docs/` & `README.md`: Add `docs/screenshots/*.png`, `docs/RELEASING.md`, `CHANGELOG.md`, and rewrite `README.md` in Caveman style.
