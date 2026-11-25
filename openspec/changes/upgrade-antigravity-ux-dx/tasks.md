# Tasks

## 1. Shared Contracts & Status-Aware Sorting

- [x] 1.1 Expand `packages/shared/src/index.js` with `SCRIPT_STATUS`, `WS_EVENT_TYPES` (`SYNC`, `FAVORITES_CHANGED`, `PROJECTS_CHANGED`), `API_ROUTES` (`PS`, `PROJECTS`, `STOP_ALL`), and shared `sortScriptsWithFavorites` (favorites alpha-numeric first; non-favorites partitioned into non-idle alpha-numeric then `idle` alpha-numeric) and `normalizeProjectKey` helpers, and verify `packages/shared` unit tests cover all status ordering combinations.
- [x] 1.2 Export shared sorting and status helpers cleanly from `@scriptdeck/shared` and verify `pnpm --filter @scriptdeck/shared test` passes.

## 2. Core Daemon Reactivity, Control Endpoints & DX

- [x] 2.1 Add `resolveProjectMeta` to `apps/core/src/project-resolver.js` returning canonical `{ dir, labels }` and add unit tests in `apps/core/tests/project-resolver.test.js` verifying path, label, and alias resolution.
- [x] 2.2 Add `resetStatus` (`idle`), `restartScript` (atomic stop-then-start), and `stopAll` (optional project filter) methods in `apps/core/src/process-manager.js` and verify behavior with unit tests in `apps/core/tests/process-manager.test.js`.
- [x] 2.3 Update `apps/core/src/server.js` to attach canonical `dir` and `labels` to `/api/ps`, `/api/scripts`, and WS broadcasts (`status`, `scripts_changed`, `favorites_changed`), emit an initial `{ type: 'sync', projects, statuses }` WS snapshot on connect, and expose `POST /api/scripts/:name/reset`, `POST /api/scripts/:name/restart`, and `POST /api/stop-all`, verifying all routes and WS events in `apps/core/tests/server.test.js`.
- [x] 2.4 Update `apps/core/src/package-watcher.js` to proactively watch known Antigravity project directories (`package.json`, `Cargo.toml`, `pyproject.toml`) and verify `scripts_changed` events fire on multi-project manifest updates in `apps/core/tests/package-watcher.test.js`.
- [x] 2.5 Update `apps/core/src/notification-service.js` to brand Windows toasts as `ScriptDeck`, invoke `openTerminal` on notification click, and suppress notifications on manual `stopped` exits, and add `dist/ui-bundle.js` file watching in `apps/core/src/index.js` for CDP hot-reload, verifying notification behavior in `apps/core/tests/server.test.js`.

## 3. Antigravity Injector Modularization & Reactive Core Sync

- [x] 3.1 Refactor `apps/antigravity/src/injector/index.js` into a thin coordinator importing `@scriptdeck/shared` and modular injector files (`styles.js`, `state.js`, `project-matcher.js`, `daemon-client.js`, `favorites.js`, `button-mount.js`, `project-indicator.js`, `menu-popover.js`, `command-deck.js`, `terminal-launcher.js`) with cleanup registration (`window.__AGY_SCRIPTS_CLEANUP__`) for clean CDP hot-reloads, verifying `pnpm --filter @scriptdeck/antigravity build` succeeds.
- [x] 3.2 Implement `project-matcher.js` and `daemon-client.js` to hydrate `/api/projects` + WS `sync` snapshots, resolve CLI/MCP/Core project paths and aliases to sidebar labels, and passively query `GetSidecars` with exponential backoff on WS disconnect without waking a manually stopped daemon, verified by unit tests in `apps/antigravity/tests/`.
- [x] 3.3 Update `apps/antigravity/src/injector/favorites.js` to delegate to shared `sortScriptsWithFavorites` (non-favorites non-idle alpha-numeric before `idle` alpha-numeric) and verify `apps/antigravity/tests/favorite-scripts.test.js` passes with updated assertions.

## 4. Badges, Upgraded Popover & Global Command Deck UI

- [x] 4.1 Update `apps/antigravity/src/injector/project-indicator.js` so corner badges count `running + needs_interaction + failed` (never hiding on failure), clicking a badge opens the project popover directly (`stopPropagation`), and hovering renders a live-updating interactive mini-deck with script names and `Stop`/`Restart`/`Attach`/`Dismiss` actions, verifying in `apps/antigravity/tests/project-indicator.test.js`.
- [x] 4.2 Upgrade `apps/antigravity/src/injector/menu-popover.js` with per-project instant caching, incremental DOM patching by `data-script`, 1-second live running duration ticks, auto-focused search filter, keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Shift+Enter`/`Escape`), `Restart`/`Dismiss`/`Stop All` actions, mixed-ecosystem runner pills, `.needs_interaction`/`.stopped` dots, and inline stdin prompt quick-reply (`Yes`/`No` + input), verifying in `apps/antigravity/tests/menu-popover.test.js`.
- [x] 4.3 Implement `apps/antigravity/src/injector/command-deck.js` mounting the sidebar cross-project status pill and `Ctrl+Shift+R` (`Cmd+Shift+R` on macOS) global Command Deck overlay with fuzzy cross-project search and global `Stop All`, adding unit tests for state aggregation, filtering, and keyboard actions in `apps/antigravity/tests/command-deck.test.js`.
- [x] 4.4 Harden `apps/antigravity/src/injector/terminal-launcher.js` to treat `needs_interaction` as attachable (`scriptdeck attach`), re-probe React Fiber when cached services are stale/missing, quote cross-platform shell arguments safely, and surface visible fallback toast feedback if terminal opening fails, verifying in `apps/antigravity/tests/terminal-launcher.test.js`.

## 5. Sidecar Aux-Pane Retirement & Verification

- [x] 5.1 Retire `has_web_ui` and `ui_config` (`aux-pane.html`) from `apps/antigravity/sidecars/runner/sidecar.json` and `scripts/install-plugin.js` (keeping sidecar execution intact), and remove unused `apps/antigravity/src/web/aux-pane.html` or legacy Aux Pane references while verifying `apps/cli/tests/installer.test.js` passes.
- [x] 5.2 Run full monorepo build (`pnpm build`), full test suite (`pnpm test`), and `openspec validate upgrade-antigravity-ux-dx --strict` to confirm all packages, bundles, tests, and specs pass cleanly.
