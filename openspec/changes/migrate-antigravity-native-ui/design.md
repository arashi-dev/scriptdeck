# Design: Native Antigravity UI Migration & 2.41.1 Compatibility Fixes

## Context

See `proposal.md - Why`. Antigravity v2.41.1 removes default Chromium remote debugging (`DevToolsActivePort` deletion unless `--remote-debugging-port` is explicitly passed) while providing two supported native extension UI mechanisms:

1. **Sidecar Web UI (`has_web_ui: true`)**: Antigravity discovers `~/.gemini/config/sidecars/scriptdeck/sidecar.json` (`ui_config.views`), starts the sidecar with `ANTIGRAVITY_SIDECAR_WEB_PORT`, proxies relative HTTP requests on `plugin://<authority>/*` through Electron's main process (`protocol.handle('plugin', ...)`), and opens views in the auxiliary side pane via toolbar/menu/`sidecar://` links.
2. **MCP App Views (`ui://`, `--agy-mcp-app-views=1`)**: Antigravity renders any MCP server's `ui://` `text/html;profile=mcp-app` resource inside an isolated `agy-mcp-app://` guest webview with `global` sidebar and `aux_pane` launcher entrypoints, communicating with the MCP server via SEP-1865 JSON-RPC `postMessage` (`app.callServerTool`).

## Goals / Non-Goals

**Goals:**
- Deliver zero-flag out-of-the-box ScriptDeck UI inside Antigravity v2.41.1+ via both a real-time Sidecar Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) and a global/aux-pane MCP App (`ui://scriptdeck/deck.html`).
- Completely remove `DevToolsActivePort` / CDP browser attachment, Hub DOM injection (`ui-bundle.js`), and React-fiber terminal hooking.
- Share UI state, workspace matching, favorite sorting, ANSI log formatting, and status summary derivation across both UI surfaces to avoid duplicated frontend logic.
- Ship complete plugin assets (`assets/logo.svg`), eliminate Antigravity skill/rule duplication, and filter stale `hub_*.json` sidecar signaling by live PID.

**Non-Goals:**
- Binary patching of Antigravity's signed `resources/app.asar` or requiring users to pass `--remote-debugging-port`.
- Injecting buttons directly inside Antigravity's native React `[data-testid="project-header"]` rows or invoking `openNewTerminalTab` via React fibers (users wanting interactive TTY tabs in a terminal continue using `scriptdeck attach <script>` / `scriptdeck logs <script>`).
- Adding external runtime `npm` packages to staged release archives (`@modelcontextprotocol/ext-apps` will be bundled inline at build time into `mcp-app.html`).

## Decisions

### 1. Dual Native Surfaces Sharing Core UI Logic
- **Decision**: Refactor `apps/antigravity` from `src/injector/` into modular shared frontend modules (`state`, `project-matcher`, `status-summary`, `ansi-renderer`, styles/components) powering two build outputs:
  1. `dist/apps/antigravity/sidecar-ui/index.html` — self-contained HTML/JS/CSS served by the sidecar bridge for `SIDECAR_UI_ENTRYPOINT_AUX_PANE`.
  2. `dist/apps/antigravity/mcp-app.html` — single-file HTML bundle (< 10 MiB) using `@modelcontextprotocol/ext-apps` (`App`, `applyDocumentTheme`, `applyHostStyleVariables`) served by `scriptdeck mcp` on `ui://scriptdeck/deck.html`.
- **Rationale**: Sidecar Web UI supports continuous real-time push streaming (`EventSource`) directly inside the already-running sidecar bridge, while MCP Apps unlock the Antigravity `global` left-sidebar launcher and work seamlessly over isolated MCP JSON-RPC in any local Hub view.
- **Alternative Considered**: Building only MCP App UI (`ui://`) and turning off `bridge-server` HTTP UI. Rejected because MCP Apps run in strict `connect-src 'none'` sandboxes and must poll via `tools/call` for streaming logs, whereas `SidecarBridgeServer` is already running and gives true real-time push updates.

### 2. Server-Sent Events (`/api/events`) Over `plugin://` for Sidecar Web UI
- **Decision**: Add `GET /api/events` (`text/event-stream`) to `ScriptRunnerServer` (`apps/core/src/server.ts`) and ensure `SidecarBridgeServer` (`apps/core/src/bridge-server.ts`) serves the Sidecar Web UI static HTML at `GET /` while streaming HTTP proxy responses (including SSE) to/from the singleton daemon. Keep WebSocket `/api/stream` intact for CLI and existing integrations.
- **Rationale**: Antigravity's `plugin://` scheme proxies HTTP `fetch()` and `EventSource` relative to `plugin://<authority>/` across both local and SSH sidecars without exposing raw `ws://127.0.0.1:<port>` connections or encountering cross-origin WebSocket restrictions.
- **Alternative Considered**: Exposing the sidecar bridge's ephemeral port to the frontend via a metadata endpoint to open `new WebSocket('ws://127.0.0.1:<port>/api/stream')`. Rejected because `plugin://` custom scheme origins cannot rely on direct loopback WebSocket access in remote or sandboxed contexts.

### 3. Sidecar Registration Path & Manifest Shape
- **Decision**: Keep sidecar registration at `~/.gemini/config/sidecars/scriptdeck/sidecar.json` (`sidecarId: "scriptdeck"`) and update it to `has_web_ui: true` with `ui_config.display_name = "ScriptDeck"` and a single `SIDECAR_UI_ENTRYPOINT_AUX_PANE` view (`path: "/"`, `title: "ScriptDeck"`, `show_in_toolbar: true`, `hide_floating_composer: true`), plus update `apps/antigravity/skills/scriptdeck/SKILL.md` for `[ScriptDeck](sidecar://scriptdeck/)` discovery where relevant. Replace/update stale `apps/antigravity/sidecars/runner/sidecar.json` to match v1.4+ node/staged structure or remove obsolete Antigravity 2.0 `bun main.mts` metadata.
- **Rationale**: Moving the sidecar into `plugins/scriptdeck/sidecars/` would change its Antigravity `sidecarId` to `scriptdeck/<folder>` and orphan existing `sidecar_data/scriptdeck/` logs and `ManageSidecar` compatibility.

### 4. MCP App Protocol & App-Scoped Tools
- **Decision**: Keep ScriptDeck's MCP server registered in `~/.gemini/config/mcp_config.json` (avoiding plugin namespacing to `scriptdeck_scriptdeck` and preserving tool names like `scriptdeck_list_scripts` across all AI clients). Extend `McpServer` (`apps/cli/src/mcp-server.ts`) cleanly without adding heavy runtime dependencies:
  - Advertise `capabilities: { tools: {}, resources: {} }` in `initialize`.
  - Handle `resources/list` and `resources/read` for `ui://scriptdeck/deck.html` (`mimeType: "text/html;profile=mcp-app"`, `_meta: { ui: { prefersBorder: false } }`), resolving the HTML file from staged/build paths or `SCRIPTDECK_MCP_APP_HTML`.
  - Expose `scriptdeck_command_deck` (`_meta.ui.resourceUri` + `_meta["com.google.antigravity/ui"].entrypoints`: `global` + `aux_pane`) returning initial structured project/process state on `{}` input.
  - Add app-only tools (`_meta: { ui: { visibility: ["app"] } }`) for UI parity: `scriptdeck_toggle_favorite`, `scriptdeck_stop_all`, `scriptdeck_set_view_state`, `scriptdeck_get_update_status`, and `scriptdeck_apply_update` while keeping existing model-visible tools usable by both model and app.
- **Rationale**: Zero-runtime-dependency implementation inside `McpServer` preserves fast staged archive installs and keeps `tools/call` auditability under `default-src 'none'` CSP.

### 5. Complete CDP Removal & Notification / Screenshot Refactoring
- **Decision**: Delete `apps/core/src/cdp-bridge.ts`, remove `startCdpUiBridge` from `apps/core/src/index.ts`, remove `cdpBridge` and CDP `window.Notification` evaluation from `NotificationService` (`apps/core/src/notification-service.ts`), and drive active-log view suppression solely via `POST /api/view-state` from Sidecar Web UI / MCP App UI (and CLI `attach` if applicable). Update `scripts/capture-screenshots.mts` to screenshot the new `sidecar-ui` and `mcp-app` views in Playwright instead of loading `ui-bundle.js`.
- **Rationale**: Eliminates dead polling loops and error noise when Antigravity runs without remote debugging flags.

### 6. Plugin Asset Staging, Skill/Rule Deduplication & PID Filtering
- **Decision**:
  - Update `stageAntigravityPluginFiles()` in `scripts/package-release.ts` to copy `assets/` (preserving `logo.svg`) and stage `dist/apps/antigravity/sidecar-ui/` and `dist/apps/antigravity/mcp-app.html`.
  - Set `antigravity.skillRoots = []` and `antigravity.rule = null` in `apps/cli/src/agent-catalog.ts` (since `~/.gemini/config/plugins/scriptdeck/` already provides `skills/` and `rules/AGENTS.md`), and detect `gemini` CLI via `fs.existsSync(geminiCliSettings)` (`~/.gemini/settings.json`) rather than `|| fs.existsSync(geminiDir)`.
  - During `setup` (`scripts/setup-agent.ts`), remove stale ScriptDeck skill folders from `~/.agents/skills/` and `~/.gemini/skills/` (when Gemini CLI is not detected/selected) and strip stale `<!-- scriptdeck:start -->` blocks from `~/.gemini/GEMINI.md` (when Gemini CLI is not detected/selected).
  - Filter `hub_*.json` files by `pid` liveness (`process.kill(pid, 0)`) before sending `ManageSidecar` requests, and remove or update `scripts/install-plugin.ts` so nothing writes obsolete `~/.gemini/antigravity/mcp_config.json`.

## Risks / Trade-offs

- **No inline buttons inside Antigravity's native project sidebar rows** → Mitigated by placing dedicated quick triggers in Antigravity's top toolbar (`show_in_toolbar`), `+` side-pane menu, left global sidebar (MCP App), and clickable `sidecar://scriptdeck/` pills, with fast project search/switching inside the deck.
- **MCP App log tailing relies on short-interval polling via `app.callServerTool` while a log tab is active (`connect-src 'none'`)** → Mitigated by polling only when a log tab is visible/focused and offering immediate live EventSource streaming in the Sidecar Web UI `AUX_PANE`.
- **`gemini` CLI detection change updates existing catalog/installer tests** (`apps/cli/tests/agent-rules.test.ts`, `apps/cli/tests/installer.test.ts` that previously assumed `~/.gemini` alone triggered `antigravity` or `gemini` rule files) → Mitigated by explicitly updating and adding targeted test cases verifying both Antigravity-only (no duplicate `GEMINI.md`/skills) and Antigravity+Gemini-CLI (`settings.json` present) setups.
- **`SidecarBridgeServer` SSE streaming buffering or zombie sockets** → Mitigated by disabling upstream buffering for `text/event-stream`, piping response chunks directly with proper client-close teardown (`res.on('close', ...)`), and writing automated HTTP/SSE bridge recovery tests.

## Migration Plan

1. Implement shared frontend UI core (`apps/antigravity`), build targets (`sidecar-ui` & `mcp-app.html`), and core daemon `/api/events` SSE + bridge static serving while removing `CdpBridge`.
2. Extend `McpServer` (`apps/cli`) with `resources` handlers and MCP App entrypoint/app-only tools.
3. Update `scripts/package-release.ts`, `apps/cli/src/agent-catalog.ts`, `scripts/setup-agent.ts`, `scripts/uninstall-plugin.ts`, and `scripts/install-plugin.ts`.
4. Update unit/integration test suites across `@scriptdeck/antigravity`, `@scriptdeck/core`, `@scriptdeck/cli`, and `scripts/tests`, then build and re-run `scriptdeck setup` on the local workspace to verify Antigravity `2.41.1` discovers both the Sidecar Web UI (`assets/logo.svg`, `AUX_PANE`) and MCP App (`GLOBAL` sidebar + `AUX_PANE`).
