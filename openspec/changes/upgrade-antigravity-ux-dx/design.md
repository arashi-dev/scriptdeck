# Design

## Context

See `proposal.md` for motivation and scope.

ScriptDeck spans four workspace packages:
- `packages/shared`: protocol constants (`API_ROUTES`, `WS_EVENT_TYPES`).
- `apps/core`: local daemon (`ScriptRunnerServer`, `ProcessManager`, `ProjectResolver`, `PackageWatcher`, `FavoritesStore`, `NotificationService`, `CdpBridge`).
- `apps/cli`: terminal CLI (`scriptdeck`) and stdio MCP server (`scriptdeck mcp`), passing `process.cwd()` or explicit project names to the daemon.
- `apps/antigravity`: browser-injected script UI (`src/injector/index.js` bundled to `dist/ui-bundle.js` via `bun build`) and sidecar manifest (`sidecars/runner/sidecar.json`).

Currently, `apps/antigravity/src/injector/index.js` contains duplicated inline versions of `favorites.js`, `menu-popover.js`, `project-indicator.js`, and `button-mount.js`, uses strict string matching on project names against Core broadcasts, hides project badges when `runningCount === 0` even if scripts failed, replaces entire popover `innerHTML` on every event, and still ships an outdated single-project `aux-pane.html` alongside integrated terminal inspection.

## Goals / Non-Goals

**Goals:**
- Achieve real-time, cross-client synchronization across UI, CLI, MCP, and Core for badges, popovers, and the Global Command Deck.
- Unify `apps/antigravity/src/injector/` so unit tests execute against the exact modules compiled into `dist/ui-bundle.js`.
- Upgrade UI responsiveness and ergonomics: 0ms cached opens, incremental DOM reconciliation, keyboard navigation, inline `needs_interaction` quick-reply, live elapsed timers, clickable badges, interactive hover mini-deck, and a global cross-project Command Deck.
- Provide clean developer hot-reload of `dist/ui-bundle.js` via `CdpBridge` without restarting the sidecar.

**Non-Goals:**
- Replacing Antigravity's native integrated terminal with a custom terminal emulator or custom drawer.
- Adding external frontend frameworks (e.g., React/Preact) to the injected bundle—vanilla modular ESM keeps the bundle small and avoids host React tree interference.
- Recursive workspace sub-package script flattening inside root `NodeProvider` (handled explicitly when targeting sub-project paths).

## Decisions

### 1. Canonical Project Metadata & WebSocket `sync` Snapshot
- **Decision**: Add `resolveProjectMeta(projectIdentifier)` to `ProjectResolver` returning `{ dir, labels }` (normalized disk path plus all matching project labels/folder names). Attach `dir` and `labels` to `/api/ps`, `/api/scripts`, and all WebSocket `status`, `scripts_changed`, and `favorites_changed` broadcasts. Send a single `{ type: 'sync', projects, statuses }` frame on every new WebSocket connection.
- **Rationale**: Eliminates the mismatch where CLI/MCP calls pass filesystem paths (`E:\repo`) while Antigravity sidebar DOM headers expose human labels (`my-repo`). On the client, a unified `ProjectMatcher` resolves any incoming event (`project`, `dir`, `labels`) to the corresponding sidebar DOM `projectLabel`.
- **Alternatives Considered**: Requiring CLI/MCP to look up sidebar labels first. Rejected because CLI/MCP can run outside Antigravity or target paths not yet opened in the sidebar.

### 2. Modular Injector Architecture & Shared Contracts
- **Decision**: Refactor `apps/antigravity/src/injector/index.js` into a thin lifecycle coordinator importing `styles.js`, `state.js`, `project-matcher.js`, `favorites.js`, `button-mount.js`, `project-indicator.js`, `menu-popover.js`, `command-deck.js`, `terminal-launcher.js`, and `daemon-client.js`. Centralize `SCRIPT_STATUS`, `WS_EVENT_TYPES`, `API_ROUTES`, `sortScriptsWithFavorites`, and `normalizeProjectKey` helpers in `@scriptdeck/shared` where cross-app consistency matters.
- **Rationale**: Fixes the split-brain defect where tests passed against `favorites.js`/`menu-popover.js`/`project-indicator.js` while `bun build` shipped stale inline copies inside `index.js`.
- **Alternatives Considered**: Testing the compiled `dist/ui-bundle.js` IIFE via headless browser only. Rejected because modular unit tests are faster, clearer, and prevent future divergence.

### 3. Badge Attention Count (`running + needs_interaction + failed`) & Interactive Mini-Deck
- **Decision**: Compute `badgeCount = healthyRunningCount + interactionCount + failedCount`, keeping the badge visible whenever `badgeCount > 0` with color priority `error (red) > interaction (amber) > running (blue)`. Make clicking the badge open the project's popover (`stopPropagation`), and upgrade the hover breakdown popover to list active/failed script rows with live updates and 1-click `Stop` / `Restart` / `Attach` / `Dismiss` buttons.
- **Rationale**: Previously, a single script failing caused `runningCount` to drop to `0` and hid the badge. Counting `running + needs_interaction + failed` ensures a running-then-failing script keeps its count visible while switching color to red, and adding `POST /api/scripts/:name/reset` lets users dismiss finished/failed badges back to `idle` without losing logs.
- **Alternatives Considered**: Showing a `!` glyph instead of a number on failure. Rejected because the user specifically relies on reactive numeric counts, and hover breakdown disambiguates running vs failed counts immediately.

### 4. Non-Favorite Status Partitioning
- **Decision**: Keep favorited scripts at the top in stable alpha-numeric order, and partition non-favorited scripts into two groups: non-idle (`status !== 'idle'`) first in alpha-numeric order, followed by `idle` in alpha-numeric order.
- **Rationale**: Matches the requested rule literally while keeping running/failed/finished scripts visible above idle scripts without row-jumping when a script transitions from `running` to `success` or `failed`.

### 5. Incremental DOM Reconciliation & Live Timers
- **Decision**: Maintain an in-memory per-project script cache hydrated by `sync`/`/api/ps` and updated by WS events. Render the popover immediately from cache on open while revalidating in the background. Patch script rows incrementally by `data-script` (reordering nodes only when sort order changes, updating dots/timers/buttons in place) and run a 1-second interval while any menu or Command Deck is open with running scripts.
- **Rationale**: Eliminates loading flashes and stops full `innerHTML` wipes from destroying search input focus, hover states, or inline stdin input state.

### 6. Global Command Deck & Retirement of `aux-pane.html`
- **Decision**: Mount a compact ScriptDeck status pill inside the Antigravity sidebar (`[data-testid="conversation-list-sidebar"]` / `[data-testid="sidebar-split"]` fallback) and bind `Ctrl+Shift+R` (`Cmd+Shift+R` on macOS) to toggle a cross-project Command Deck overlay. Retire `has_web_ui: true` and `ui_config` from `apps/antigravity/sidecars/runner/sidecar.json` and `scripts/install-plugin.js` (keeping `src/web/aux-pane.html` deprecated/removed from sidecar UI registration).
- **Rationale**: Antigravity users inspect logs in native integrated terminals (`scriptdeck attach` / `scriptdeck logs`). Keeping a stale `"ScriptDeck Logs"` tab in the Aux Pane wastes panel real estate and confuses users. A sidebar status pill + keyboard Command Deck adds global cross-project visibility with zero permanent layout footprint.
- **Alternatives Considered**: Rebuilding `aux-pane.html` as a full Mission Control webview. Rejected to avoid maintaining a second web UI surface and stealing right-hand panel space from Antigravity's agent pane.

### 7. Passive Sidecar Re-discovery, Expanded Watching & Dev Hot-Reload
- **Decision**:
  - Client WS reconnect queries `GetSidecars` (`querySidecarInfo`) passively with exponential backoff (`1s` -> `2s` -> `5s` -> `10s`) to follow dynamic `webPort` changes without invoking `ManageSidecar` until explicit user interaction.
  - `PackageWatcher` pre-registers watches for known Antigravity project directories (`package.json`, `Cargo.toml`, `pyproject.toml`) at daemon startup and attaches `dir`/`labels` to `scripts_changed`.
  - `apps/core/src/index.js` watches `dist/ui-bundle.js` (debounced 200ms) and re-injects via `cdpBridge` when connected; injector bootstrap registers a `window.__AGY_SCRIPTS_CLEANUP__` hook to tear down previous shortcuts, timers, overlays, and observers cleanly.
  - `TerminalLauncher` re-probes React Fiber if cached services fail or become invalid, quotes shell arguments safely across Windows/POSIX, treats `needs_interaction` as attachable (`scriptdeck attach`), and surfaces an inline banner/toast if terminal invocation fails.

## Risks / Trade-offs

- **[Risk] Antigravity sidebar DOM structure variations across IDE versions** → Mitigation: Anchor the global status pill using defensive selector fallbacks (`[data-testid="conversation-list-sidebar"]`, `[data-testid="sidebar-split"]`, or floating bottom-left fallback) and still support `Ctrl+Shift+R` even if sidebar mounting falls back.
- **[Risk] Watching many project directories opens extra `fs.watch` handles** → Mitigation: Deduplicate normalized paths, watch manifest files or top-level project folders non-recursively, ignore errors on missing/deleted projects, and clean up all watchers in `stopWatching()`.
- **[Risk] `bun build` required for `dist/ui-bundle.js` hot-reload** → Mitigation: Keep `pnpm --filter @scriptdeck/antigravity build` fast and document optional `bun build --watch` dev flow alongside Core's `ui-bundle.js` watcher.
- **[Risk] Incremental DOM patching bugs leaving stale row event handlers or order** → Mitigation: Use event delegation on list containers (`data-action` + `data-script`) and key DOM nodes by `data-script`, backed by unit tests verifying row order, focus retention, and attribute updates.
