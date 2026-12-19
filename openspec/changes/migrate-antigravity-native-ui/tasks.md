# Tasks

## 1. Shared Constants & CDP Removal in Core Daemon

- [x] 1.1 Add `API_ROUTES.EVENTS` (`/api/events`) and shared UI asset/route constants in `packages/shared/src/browser.ts` (`packages/shared/src/index.ts`) and verify `pnpm --filter @scriptdeck/shared test` and typecheck pass.
- [x] 1.2 Add `GET /api/events` SSE streaming (initial `sync` payload, live status/log/pty/favorites/config/projects/update events, and heartbeat pings) to `ScriptRunnerServer` in `apps/core/src/server.ts`, and verify with automated SSE subscription and disconnect cleanup tests in `apps/core/tests/`.
- [x] 1.3 Extend `SidecarBridgeServer` (`apps/core/src/bridge-server.ts`) to serve the built Sidecar Web UI static HTML at `GET /` and stream `text/event-stream` proxy responses to/from the recovered singleton port without buffering; verify with HTTP asset and SSE upstream port-recovery tests in `apps/core/tests/`.
- [x] 1.4 Remove `apps/core/src/cdp-bridge.ts`, strip `startCdpUiBridge` from `apps/core/src/index.ts`, and remove `cdpBridge` / CDP `window.Notification` dispatch from `NotificationService` (`apps/core/src/notification-service.ts`), updating `apps/core/tests/notification-service.test.ts` and `apps/core/tests/daemon-lifecycle.test.ts` and verifying `pnpm --filter @scriptdeck/core test` passes.

## 2. Shared Frontend UI Core & Antigravity Native Builds

- [x] 2.1 Add `@modelcontextprotocol/ext-apps` as a build-time `devDependency` in `apps/antigravity/package.json` and extract reusable UI state, project matching, favorite sorting, status summary, and ANSI log formatting from `apps/antigravity/src/injector/` into shared frontend modules while retiring legacy CDP injector files and DOM-injection tests; verify shared UI unit tests pass.
- [x] 2.2 Implement the **Sidecar Web UI** (`apps/antigravity/src/sidecar-ui/`) consuming relative `/api/*` REST endpoints, `EventSource('/api/events')`, and `POST /api/view-state` reporting with project switching, favorites starring, Start/Stop/Restart/Stop-All, live multi-tab log and stdin controls, endpoint links, and update status compiling to `dist/apps/antigravity/sidecar-ui/index.html`; verify automated UI state, scroll retention, and SSE reconciliation tests in `apps/antigravity/tests/` pass.
- [x] 2.3 Implement the **MCP App UI** (`apps/antigravity/src/mcp-app/`) bundling `@modelcontextprotocol/ext-apps` (`App`, `applyDocumentTheme`, `applyHostStyleVariables`) into self-contained `dist/apps/antigravity/mcp-app.html` (< 10 MiB, compliant with default `default-src 'none'` CSP) registering handlers before `app.connect()` and driving operations via `app.callServerTool`; verify build output size, CSP asset inlining, and unit tests for tool-call state sync and theme updates pass.

## 3. MCP Server Resources & App-Scoped Tools

- [x] 3.1 Extend `McpServer` (`apps/cli/src/mcp-server.ts`) to advertise `capabilities.resources`, implement `resources/list` and `resources/read` for `ui://scriptdeck/deck.html` (`mimeType: "text/html;profile=mcp-app"`, `_meta.ui.prefersBorder: false`) reading compiled `mcp-app.html` (with `SCRIPTDECK_MCP_APP_HTML` override), and register `scriptdeck_command_deck` (`_meta.ui.resourceUri` + `_meta["com.google.antigravity/ui"].entrypoints` for `global` and `aux_pane`) plus app-only (`visibility: ["app"]`) UI action tools (`scriptdeck_toggle_favorite`, `scriptdeck_stop_all`, `scriptdeck_set_view_state`, `scriptdeck_get_update_status`, `scriptdeck_apply_update`).
- [x] 3.2 Add tests in `apps/cli/tests/mcp-server.test.ts` covering `initialize` `resources` capability, `resources/list`, `resources/read` HTML payload & MIME metadata, `scriptdeck_command_deck` empty-input response, and app-only tool routing; verify `bun test apps/cli/tests/mcp-server.test.ts` passes.

## 4. Plugin Packaging, Skill/Rule Deduplication & Installer Fixes

- [x] 4.1 Update `stageAntigravityPluginFiles()` in `scripts/package-release.ts` (and root dist staging) to include `assets/` (`logo.svg`), `sidecar-ui`, and `mcp-app.html`; update `scripts/tests/release.test.ts` and `scripts/tests/install-scripts.test.ts` and verify release packaging tests pass.
- [x] 4.2 Update `apps/cli/src/agent-catalog.ts` (`antigravity.skillRoots = []`, `antigravity.rule = null`, `gemini` detection strictly on `~/.gemini/settings.json`) and `scripts/setup-agent.ts` to prune stale duplicate ScriptDeck skills in `~/.gemini/skills/` and `~/.agents/skills/` plus duplicate `<!-- scriptdeck:start -->` blocks in `~/.gemini/GEMINI.md` when Gemini CLI is absent/unselected; update `apps/cli/tests/agent-rules.test.ts` and `apps/cli/tests/installer.test.ts` and verify tests pass.
- [x] 4.3 Update `scripts/setup-agent.ts` to configure `~/.gemini/config/sidecars/scriptdeck/sidecar.json` with `has_web_ui: true` and `ui_config` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`, `show_in_toolbar: true`, `hide_floating_composer: true`), filter `hub_*.json` `ManageSidecar` broadcasts by live PID liveness, align/clean obsolete `apps/antigravity/sidecars/runner/sidecar.json` and `scripts/install-plugin.ts`, and update `apps/antigravity/skills/scriptdeck/SKILL.md` (`sidecar://scriptdeck/` navigation docs) and `scripts/capture-screenshots.mts`; verify installer and uninstall tests pass.

## 5. End-to-End Build & Live Antigravity Verification

- [x] 5.1 Run full build, typecheck, lint, and test verification (`pnpm run build`, `pnpm run lint`, `pnpm run test`) across all workspace packages and `scripts/tests`, confirming zero errors and expected artifacts under `dist/`.
- [x] 5.2 Re-run `scriptdeck setup` locally and verify on Antigravity v2.41.1: `~/.gemini/config/plugins/scriptdeck/assets/logo.svg` exists, zero duplicate ScriptDeck skills or `~/.gemini/GEMINI.md` blocks are active, sidecar logs show no CDP wait hang, and ScriptDeck renders interactively inside both Antigravity's Sidecar `AUX_PANE` and `MCP App` `global` sidebar views.
