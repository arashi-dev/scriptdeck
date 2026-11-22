# Tasks

## 1. Cleanup and Repository Housekeeping

- [x] 1.1 Remove dead file `main.js` from git tracking and disk, and verify `git status` reflects its deletion.
- [x] 1.2 Clear temporary reverse-engineering artifacts from `scratch/`, and verify the directory is empty.
- [x] 1.3 Prune obsolete manual CDP scripts in `scripts/` (`test-all-clicks.js`, `verify-autostart.js`, `verify-daemon-revival.js`, `verify-scroll-persistence.js`) while retaining `install-plugin.js` and `uninstall-plugin.js`.
- [x] 1.4 Archive all 11 completed OpenSpec changes using `openspec archive` and verify `openspec list --json` reflects only active work.

## 2. Monorepo Scaffolding & Shared Protocol

- [x] 2.1 Create `pnpm-workspace.yaml` defining `apps/*` and `packages/*` workspace packages.
- [x] 2.2 Create root `turbo.json` with pipeline definitions (`build`, `test`, `lint`, `dev`) and update root `package.json` for pnpm and turbo.
- [x] 2.3 Create `packages/shared` (`@script-menu/shared`) with common REST routes, WebSocket event types, and default port constants, and verify exports with a basic test.

## 3. Core Daemon Decoupling (`apps/core`)

- [x] 3.1 Scaffold `apps/core` with `package.json` (`core-script-menu`), migrating backend modules (`process-manager.js`, `package-watcher.js`, `server.js`, `favorites-store.js`, `project-resolver.js`, `pm-detector.js`, `notification-service.js`, `cdp-bridge.js`, `index.js`).
- [x] 3.2 Migrate backend unit and integration tests to `apps/core/tests/` and verify they pass using `node --test`.

## 4. Antigravity Client Plugin (`apps/antigravity`)

- [x] 4.1 Scaffold `apps/antigravity` with `package.json` (`antigravity-plugin-script-menu`), migrating `plugin.json`, `assets/`, `sidecars/`, and `web/aux-pane.html`.
- [x] 4.2 Migrate modular UI components (`menu-popover.js`, `favorites.js`, `project-indicator.js`, `sidepanel-tabs.js`, `ansi.js`, `button-mount.js`, `log-drawer.js`) into `apps/antigravity/src/injector/` and create `apps/antigravity/src/injector/index.js`.
- [x] 4.3 Configure Bun build script (`bun build`) in `apps/antigravity` to compile `dist/ui-bundle.js` and verify bundle generation.
- [x] 4.4 Migrate UI component and placement tests to `apps/antigravity/tests/` and verify they pass using `node --test`.

## 5. Integration, Tooling, and Verification

- [x] 5.1 Update installation scripts (`scripts/install-plugin.js`, `scripts/uninstall-plugin.js`) to link `apps/antigravity` and configure the sidecar runner to launch `apps/core`.
- [x] 5.2 Remove legacy `package-lock.json`, execute `pnpm install`, and generate clean `pnpm-lock.yaml`.
- [x] 5.3 Run `pnpm run build` and verify Turborepo builds all targets (`packages/shared` and `apps/antigravity`).
- [x] 5.4 Run `pnpm test` (or `turbo run test`) and verify all 46 automated tests pass across all packages in the monorepo.
