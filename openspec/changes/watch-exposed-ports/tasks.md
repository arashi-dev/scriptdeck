# Tasks

## 1. Shared Endpoint Types & Formatting Helpers

- [x] 1.1 Add `ExposedEndpoint` interface and `formatEndpointAddress`, `formatExposedEndpoint`, `formatEndpointsCommaList`, and `getEndpointBrowserUrl` helpers (handling IPv6 bracket formatting, plain `ip:port` fallback when `protocol` is null, and `0.0.0.0`/`[::]` -> `127.0.0.1` rewrite for browser launch URLs) to `packages/shared/src/browser.ts` (re-exported via `packages/shared/src/index.ts`), and verify `bun test packages/shared/tests/shared.test.ts` passes with new unit test cases.

## 2. Core Port Monitor, ProcessManager Integration & Daemon APIs

- [x] 2.1 Implement `apps/core/src/port-monitor.ts` with injectable OS collectors for Windows (`netstat -ano` + cached hidden `Get-CimInstance Win32_Process` descendant resolution using `windowsHide: true`), Linux (`/proc/<pid>/stat`, `/proc/net/tcp{,6}`, `/proc/<pid>/fd/*` socket inodes), and macOS (`ps` + `lsof -nP -iTCP -sTCP:LISTEN -F pcn`), deterministic sorting, and idle-zero polling with initial launch burst (`250ms`, `750ms`, `1500ms`) and `2500ms` steady interval; add comprehensive mocked unit tests in `apps/core/tests/port-monitor.test.ts` (including Windows, Linux, and macOS parsers, multi-level process trees, and cache invalidation) and verify `bun test apps/core/tests/port-monitor.test.ts` passes.
- [x] 2.2 Add ANSI-stripped `logBuffer` URL correlation in `apps/core/src/port-monitor.ts` matching local URLs (`localhost`, `127.0.0.1`, `0.0.0.0`, `::`, `::1`, and local NIC/socket IPs) to OS-verified listening ports (`http`, `https`, `ws`, `wss`, preferring `http`/`https` when shared with `ws` on the same port, ignoring external hosts, and falling back to `protocol: null` plain `ip:port`), and verify new log-correlation unit tests pass in `apps/core/tests/port-monitor.test.ts`.
- [x] 2.3 Wire `PortMonitor` into `ProcessManager` (`apps/core/src/process-manager.ts`) and `ScriptRunnerServer` (`apps/core/src/server.ts`) so `ScriptProcessState` and `ScriptStatusSummary` track `ports`, emit `status` updates only when `ports` change, clear `ports` immediately on exit/`stopScript`/`resetStatus`, and expose `ports` on `GET /api/ps`, `GET /api/scripts`, and WebSocket `SYNC`/`STATUS` events; add live local server integration tests in `apps/core/tests/process-manager.test.ts` and `apps/core/tests/server.test.ts` and verify both suites pass.

## 3. CLI `ps` & MCP Endpoint Reporting

- [x] 3.1 Update `apps/cli/src/formatter.ts` (`PsScriptEntry`, `formatPsTable`) and `apps/cli/src/cli.ts` (`handlePs`, `printHelp`) to display a comma-separated `PORTS` column truncated with `...` on overflow by default, add `--no-trunc` to output all endpoints without truncation, and preserve full `ports` arrays in `--json` output; add tests in `apps/cli/tests/cli.test.ts` covering default truncation, `--no-trunc`, `ps -a`, and `--json`, and verify `bun test apps/cli/tests/cli.test.ts` passes.
- [x] 3.2 Update `apps/cli/src/mcp-server.ts` (`McpScriptInfo`, `handleListScripts`, `waitForRunCompletion`) so active scripts returned by `scriptdeck_list_scripts`, `scriptdeck_list_projects`, and detached/timed-out `scriptdeck_run_script` and `scriptdeck_restart_script` include `ports`, and verify new assertions in `apps/cli/tests/mcp-server.test.ts` pass.

## 4. Antigravity Plugin UI Surfaces

- [x] 4.1 Extend `ScriptEntry`, `TaskEntry`, `applySyncSnapshot`, `setProjectScripts`, and `applyStatusEvent` in `apps/antigravity/src/injector/state.ts` to store and reconcile `ports` cleanly (clearing `ports` on idle/non-active transitions), and verify `bun test apps/antigravity/tests/reactive-sync.test.ts` passes with port-sync coverage.
- [x] 4.2 Update `apps/antigravity/src/injector/menu-popover.ts`, `apps/antigravity/src/injector/command-deck.ts`, and `apps/antigravity/src/injector/styles.ts` to render comma-separated clickable `.agy-script-ports` rows on active scripts (included in `row.__renderSignature__` so scroll position and input focus stay intact), truncating overflow with `...` + full tooltip + inline expand toggle, opening `getEndpointBrowserUrl()` for `http`/`https` and copying `ws`/`wss`/plain `ip:port` to clipboard; update and verify `bun test apps/antigravity/tests/menu-popover.test.ts apps/antigravity/tests/command-deck.test.ts` passes.
- [x] 4.3 Update `apps/antigravity/src/injector/project-indicator.ts` (`IndicatorTaskLike`, `formatStatusBreakdown`) so active mini-task rows in the hover status popover show a compact comma-separated port summary truncated with `...` on overflow with full list in tooltip and refresh cleanly via `refreshOpenStatusPopover`, and verify `bun test apps/antigravity/tests/project-indicator.test.ts` passes.

## 5. Full Monorepo Build, Typecheck & Test Verification

- [x] 5.1 Run `pnpm run lint`, `pnpm run build`, and `pnpm test` across the monorepo and verify zero TypeScript, oxlint, bundle, or test failures across `packages/shared`, `apps/core`, `apps/cli`, `apps/antigravity`, and `scripts/`.
