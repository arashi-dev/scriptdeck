# Proposal

## Why

Long-running dev servers and backend tasks launched via ScriptDeck (such as Vite, API servers, WebSocket servers, or monorepo task runners) frequently bind dynamic or multiple TCP ports across specific interfaces (for example, `0.0.0.0:3000` for an HTTP API and `127.0.0.1:4000` for a WebSocket server). Today, users and AI agents must inspect logs manually—and fall back to external OS tools when servers log ambiguously or silently—just to discover which IPs and ports a running script has exposed.

## What Changes

- **OS Process-Tree Port & IP Monitoring (`apps/core`)**:
  - Add a cross-platform `PortMonitor` (supporting Windows, macOS, and Linux) that inspects listening TCP sockets owned by any PID in a running script's descendant process tree (including POSIX process groups / session descendants) only while at least one script is active, and clears exposed endpoints immediately when a script stops, exits, or resets.
  - Correlate OS-verified `(ip, port)` bindings against recent `logBuffer` output for that script to attach a protocol scheme (`http`, `https`, `ws`, `wss`) when an explicit local URL matches that port, falling back to plain `ip:port` display (e.g., `0.0.0.0:3000`) when no scheme can be inferred safely.
  - Attach `ports` to `ScriptProcessState` / `ScriptStatusSummary`, `/api/ps`, `/api/scripts`, and WebSocket `SYNC` / `STATUS` broadcasts whenever a script's exposed port set changes.
- **CLI `ps` & MCP Endpoint Visibility (`apps/cli`, `packages/shared`)**:
  - Add shared endpoint types and formatting helpers in `@scriptdeck/shared` (browser-safe).
  - Add a `PORTS` column to `scriptdeck ps` / `scriptdeck ps -a` displaying comma-separated endpoints with clean overflow truncation (`...`) by default, a `--no-trunc` flag to display all endpoints in full without truncation, and full `ports` arrays in `--json` output.
  - Include `ports` on active scripts returned by MCP tools (`scriptdeck_list_scripts`, `scriptdeck_list_projects`, and detached/timed-out `scriptdeck_run_script` / `scriptdeck_restart_script`).
- **Antigravity Plugin UI Surfaces (`apps/antigravity`)**:
  - Sync `ports` through `ScriptDeckState` on `SYNC`, `STATUS`, and `/api/scripts` hydration without breaking popover scroll position or input focus.
  - Render exposed endpoints on active script rows in the scripts popover and Global Command Deck (comma-separated, truncated with `...` on overflow with hover tooltip and `--no-trunc`-style inline expand toggle, plus click-to-open for `http`/`https` rewriting wildcard `0.0.0.0`/`[::]` to `127.0.0.1` and click-to-copy for `ws`/`wss`/plain `ip:port`).
  - Surface compact active port summaries inside the sidebar hover status mini-deck (`project-indicator`).

## Capabilities

### New Capabilities

- `exposed-ports`: Cross-platform process-tree listening socket discovery, log-correlated URL scheme enrichment with plain `ip:port` fallback, live daemon API/WebSocket exposure, CLI `ps` (`PORTS` column and `--no-trunc` / `--json`), and MCP endpoint reporting.

### Modified Capabilities

- `concurrent-execution`: Track live exposed endpoints across each running script's descendant process tree, emit status updates when bindings change, and clear tracked endpoints upon exit, stop, or status reset.
- `script-menu-ui`: Render exposed endpoints on active script rows in the scripts popover (comma-separated with overflow `...`, expand/tooltip access, and click-to-open / click-to-copy interactions) while preserving scroll position and row diffing.
- `project-task-indicator`: Include compact exposed port summaries on active script rows inside the project hover status popover.

## Impact

- `packages/shared`: New `ExposedEndpoint` type and scheme/format/browser-URL helpers exported from `src/browser.ts` and `src/index.ts`.
- `apps/core`: New `src/port-monitor.ts`; updates to `src/process-manager.ts`, `src/server.ts`, and `src/index.ts`; unit/integration tests in `apps/core/tests/`.
- `apps/cli`: Updates to `src/cli.ts` (`--no-trunc` flag on `ps`), `src/formatter.ts` (`PORTS` column), `src/mcp-server.ts`, and `apps/cli/tests/`.
- `apps/antigravity`: Updates to `src/injector/state.ts`, `src/injector/menu-popover.ts`, `src/injector/command-deck.ts`, `src/injector/project-indicator.ts`, `src/injector/styles.ts`, `src/injector/index.ts`, and `apps/antigravity/tests/`.
- Zero breaking changes to existing `.scriptdeck.yaml` schemas, CLI arguments, or REST/WebSocket response shapes (`ports` is an additive field defaulting to `[]`).
