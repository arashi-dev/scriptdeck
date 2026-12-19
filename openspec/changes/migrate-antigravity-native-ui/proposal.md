# Proposal: Migrate Antigravity Integration to Native UI & Fix 2.41.1 Compatibility

## Why

Antigravity v2.41.1 removed default Chromium remote debugging (`--remote-debugging-port`) and actively deletes stale `DevToolsActivePort` files on startup, leaving ScriptDeck's CDP UI injector stuck waiting indefinitely for a desktop window while completely breaking every in-app UI surface. At the same time, Antigravity 2.41.1 provides first-class UI surfaces (Sidecar Web UI `plugin://` panels and `ui://` MCP Apps with `global` sidebar + `aux_pane` entrypoints), alongside plugin packaging bugs (missing `assets/logo.svg`, duplicate skills/rules, and unfiltered `hub_*.json` scans) uncovered during compatibility auditing.

## What Changes

- **BREAKING**: Permanently remove CDP (`DevToolsActivePort` / `Runtime.evaluate` / `ui-bundle.js`) DOM injection and React-fiber terminal hooking from Antigravity integration (`CdpBridge`, `apps/antigravity/src/injector/`, CDP `window.Notification` dispatch, and `sidebar-scripts-trigger` / `script-runner-ui` DOM-injection requirements).
- Add a native **Sidecar Web UI** served by the Antigravity sidecar bridge (`has_web_ui: true` with `SIDECAR_UI_ENTRYPOINT_AUX_PANE` in `sidecar.json`) over Antigravity's `plugin://` proxy using HTTP + Server-Sent Events (`/api/events`) for real-time Command Deck controls, project task counters, favorites, and live multi-tab log/stdin streaming.
- Add an official **MCP App UI** (`ui://scriptdeck/deck.html`, `text/html;profile=mcp-app`) to `scriptdeck mcp` (`resources/list`, `resources/read`, and `com.google.antigravity/ui` `global` + `aux_pane` entrypoints) so users can launch ScriptDeck directly from Antigravity's left sidebar or `+` side-pane menu via isolated `agy-mcp-app://` frames backed by `app.callServerTool` and native host theme tokens.
- Fix Antigravity plugin packaging and setup hygiene:
  - Stage `apps/antigravity/assets/` (including `logo.svg`) in release archives and plugin installs.
  - Eliminate duplicate skill (`~/.gemini/skills/`, `~/.agents/skills/`) and global rule (`~/.gemini/GEMINI.md`) writes when Antigravity's plugin already provides them, limiting `gemini` CLI detection to real `~/.gemini/settings.json` installations and cleaning stale duplicates during setup.
  - Filter `~/.gemini/antigravity/daemon/hub_*.json` notifications by live process PID, update/retire legacy `scripts/install-plugin.ts` and `apps/antigravity/sidecars/runner/sidecar.json`, and update screenshot/test harnesses accordingly.

## Capabilities

### New Capabilities

- `sidecar-web-ui`: Antigravity Sidecar Web UI (`has_web_ui: true`, `AUX_PANE`) serving the real-time Command Deck and live log/stdin viewer over `plugin://` HTTP and SSE (`/api/events`).
- `mcp-app-ui`: SEP-1865 / Antigravity MCP App UI (`ui://scriptdeck/deck.html`) with `resources` capability, `global` + `aux_pane` entrypoints, app-scoped MCP actions, and host theme adaptation.
- `plugin-packaging`: Complete plugin asset staging (`assets/logo.svg`), deduplicated plugin-vs-CLI skill/rule installation with stale cleanup, live-PID Antigravity hub signaling, and legacy setup cleanup.

### Modified Capabilities

- `daemon-lifecycle`: Remove `Resilient CDP Connection` and `ui-bundle.js` injection; configure supervised Sidecar Web UI metadata (`has_web_ui`, `ui_config`) and PID-checked hub notifications.
- `daemon-autostart`: Shift UI recovery from injected Hub `GetSidecars`/`ManageSidecar` + `ws://` polling to Sidecar Web UI HTTP/SSE bridge recovery and MCP `DaemonClient` autostart.
- `script-menu-ui`: Replace CDP-injected DOM popover/modal surfaces with native Antigravity Sidecar Web UI and MCP App UI workspace/script deck views using native host theme variables.
- `log-viewer`: Remove CDP React-fiber integrated terminal spawning (`openNewTerminalTab`) and DOM drawer injection; provide live log streaming and stdin inside Sidecar Web UI (SSE + REST) and MCP App UI alongside CLI `scriptdeck attach`/`logs`.
- `project-task-indicator`: Preserve backend interactive prompt detection hooks while replacing CDP sidebar folder-icon DOM badge injection with project-level status indicators inside the native Sidecar Web UI and MCP App views.
- `script-favorites`: Remove Hub-origin `localStorage` persistence; standardize favorites persistence on daemon disk storage surfaced via Sidecar Web UI REST/SSE and MCP App tool calls.
- `task-notifications`: Replace CDP `window.Notification` dispatch with active-view tracking reported via `/api/view-state` from native Sidecar Web UI / MCP App UI alongside OS-native notifications.
- `sidebar-scripts-trigger`: **REMOVED** — CDP DOM injection of inline hover trigger buttons inside `[data-testid="project-header"]` rows is retired.
- `script-runner-ui`: **REMOVED** — CDP DOM injection of the Electron sidebar launcher button and popover is retired.

## Impact

- **Core daemon (`apps/core`)**: Remove `src/cdp-bridge.ts` and CDP bootstrap controller from `src/index.ts`; remove `cdpBridge` dependency from `NotificationService`; add static UI hosting and `/api/events` SSE stream in `src/bridge-server.ts` and `src/server.ts`.
- **Antigravity package (`apps/antigravity`)**: Retire `src/injector/*` CDP DOM bundle in favor of shared UI state/components compiled into `sidecar-ui` (`index.html`/assets) and standalone single-file `mcp-app.html`; fix `sidecars/runner/sidecar.json` or align sidecar manifest conventions; keep `plugin.json`, `assets/logo.svg`, `rules/`, and `skills/` updated (including `sidecar://` navigation guidance if helpful).
- **CLI & MCP server (`apps/cli`)**: Extend `src/mcp-server.ts` with `capabilities.resources`, `resources/list`, `resources/read`, and MCP App UI tool/resource definitions (`ui://scriptdeck/deck.html`); update `src/agent-catalog.ts` (`antigravity` `skillRoots`/`rule` + `gemini` detection) and `src/agent-rules.ts` tests.
- **Shared & Build/Installer scripts (`packages/shared`, `scripts/`)**: Add SSE/MCP-app route/constant helpers if needed in `packages/shared`; stage `assets/` in `scripts/package-release.ts`; configure `has_web_ui: true` + `ui_config` + duplicate cleanup + PID-filtered `hub_*.json` signaling in `scripts/setup-agent.ts` and `scripts/uninstall-plugin.ts`; fix/retire `scripts/install-plugin.ts` and update `scripts/capture-screenshots.mts`.
- **Tests**: Retire/replace CDP DOM injector tests in `apps/antigravity/tests/` with tests for `sidecar-ui`, `mcp-app`, shared UI state/matching, SSE bridge proxying, MCP resource protocol, release `assets/` staging, and deduplicated agent setup/rules.
