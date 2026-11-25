# Proposal

## Why

While ScriptDeck's core daemon, CLI, and MCP tooling are now in place across the monorepo, the Antigravity desktop plugin still has severe reactivity blind spots, UI friction, and architectural drift. Scripts launched via CLI or MCP fail to update sidebar badges due to project key mismatches, failed scripts hide the project badge instead of surfacing red error counts, `needs_interaction` prompts render broken controls, the popover flashes and wipes DOM state on every update, and `apps/antigravity/src/injector/index.js` duplicates outdated copies of modular injector files that diverge from unit tests.

Upgrading both the reactivity pipeline and the zoomed-out UI flow brings the Antigravity experience to 100% UX and DX: instant cross-client feedback, status-aware sorting, zero-friction navigation across multi-project workspaces, and a clean, hot-reloadable codebase.

## What Changes

- **Full-Stack Reactivity & Canonical Project Matching**:
  - Attach canonical project metadata (`dir` and known `labels`) in Core REST responses and WebSocket broadcasts (`status`, `scripts_changed`, `favorites_changed`, and a new `sync` snapshot on connect) so UI, CLI, and MCP runs map identically to Antigravity sidebar headers.
  - Keep project folder badges visible whenever `running + needs_interaction + failed > 0` (never hiding on failure), refresh badges and open popovers live, and proactively re-discover dynamic sidecar ports when WebSocket connections drop.
  - Proactively watch manifests (`package.json`, `Cargo.toml`, `pyproject.toml`) across known Antigravity projects.
- **Status-Aware Script Ordering**:
  - Keep favorited scripts pinned at the top in alpha-numeric order; order non-favorited scripts with non-idle statuses (`running`, `needs_interaction`, `failed`, `success`, `stopped`) first in alpha-numeric order and `idle` scripts last in alpha-numeric order.
- **Zoomed-Out UI Flow & Popover Redesign**:
  - Make project folder badges clickable (opening the project's script popover directly) and upgrade the hover breakdown popover into a live, interactive mini-deck showing active/failed script names and quick actions.
  - Introduce a **Global Command Deck** status pill in the Antigravity sidebar and a global keyboard shortcut (`Ctrl+Shift+R`) providing a cross-project view of all active/failed tasks and fuzzy script launching.
  - Upgrade the project popover with per-project caching (zero loading flash), incremental DOM patching (preserving focus and scroll), a quick search/filter bar with keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Shift+Enter`/`Escape`), live 1s duration timers, `needs_interaction` prompt display with inline stdin reply, `Restart`, `Dismiss/Reset` status, `Stop All`, and per-script runner pills for mixed ecosystems.
  - Retire the stale single-project `aux-pane.html` (`has_web_ui`) sidecar tab so terminal inspection routes cleanly through Antigravity's native integrated terminals (with `needs_interaction` handled via `scriptdeck attach` and resilient Fiber discovery + fallback error feedback).
- **DX & Maintainability**:
  - Unify `apps/antigravity/src/injector/index.js` to consume the tested modular injector files and `@scriptdeck/shared` constants, add dev hot-reload re-injection of `dist/ui-bundle.js` in Core, and update `NotificationService` branding (`ScriptDeck`), click target (`openTerminal`), and `stopped` toast filtering.

## Capabilities

### New Capabilities
- `global-command-deck`: Sidebar-level cross-project status summary pill and keyboard-triggered (`Ctrl+Shift+R`) global command palette for viewing active/failed tasks and launching scripts across any workspace project.

### Modified Capabilities
- `project-task-indicator`: Persist badge visibility for failed scripts (`running + needs_interaction + failed`), match projects canonically across UI/CLI/MCP, make badges clickable, turn the hover breakdown into a live interactive mini-deck, and hydrate state on WebSocket sync.
- `script-favorites`: Sort non-favorited scripts with non-idle statuses before `idle` scripts (each alpha-numeric), while keeping favorited scripts top-pinned in alpha-numeric order.
- `script-menu-ui`: Instant cached popover opening, incremental DOM patching, search filter and keyboard navigation, live running timers, `needs_interaction` prompt bar with inline reply, `Restart`/`Dismiss`/`Stop All` actions, and per-script runner badges.
- `log-viewer`: Retire the legacy `aux-pane.html` sidecar web UI tab, route `needs_interaction` scripts through `scriptdeck attach`, and harden `TerminalLauncher` discovery and failure feedback.
- `script-discovery`: Proactively watch manifests (`package.json`, `Cargo.toml`, `pyproject.toml`) for known Antigravity projects and include canonical project metadata on `scripts_changed` events.
- `daemon-autostart`: Proactively query `GetSidecars` to re-adopt dynamic sidecar ports on WebSocket disconnect with backoff without auto-waking a stopped daemon until user action.
- `task-notifications`: Rebrand Windows toast notifications to `ScriptDeck`, route notification clicks to `openTerminal`, and suppress completion toasts on intentional `stopped` transitions.
- `concurrent-execution`: Support resetting script execution status back to `idle` (`reset`), atomic `restart`, and `stopAll` controls, while attaching canonical project metadata to status payloads.

## Impact

- `packages/shared`: Expanded `WS_EVENT_TYPES`, `API_ROUTES`, `SCRIPT_STATUS` constants, and shared script-sorting / project-key matching helpers.
- `apps/core`: `ScriptRunnerServer`, `ProcessManager`, `ProjectResolver`, `PackageWatcher`, `NotificationService`, and CDP hot-reload watcher in `src/index.js`.
- `apps/antigravity`: Modularized injector architecture (`src/injector/`), updated unit tests (`tests/`), retired `aux-pane.html` / `has_web_ui` in `sidecars/runner/sidecar.json`, and updated `dist/ui-bundle.js`.
- `scripts/`: Updated `install-plugin.js` sidecar manifest generation without `has_web_ui` / `ui_config`.
