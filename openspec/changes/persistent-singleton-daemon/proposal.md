# Proposal

## Why

When Antigravity reloads or restarts its language server (or when multiple Antigravity windows launch), a new ScriptDeck sidecar starts on a new `ANTIGRAVITY_SIDECAR_WEB_PORT` and overwrites `~/.gemini/config/sidecars/scriptdeck/daemon.json` while the previous sidecar stays orphaned with its running script processes (`dev`, Vite, `portless`, `cargo`). Because the new sidecar, CLI (`scriptdeck dev`), and long-lived MCP server (`scriptdeck mcp`) talk to different daemon instances, running `scriptdeck dev` spawns a duplicate process that collides on ports/domains (`core.dahir.localhost`) and prevents seamless continuation of work across reloads.

## What Changes

- Decouple the long-lived **singleton core runner** (which owns `ProcessManager`, `PackageWatcher`, and `RingBuffer` logs) from the **Antigravity sidecar adapter** so running scripts survive Antigravity and language-server reloads without duplication.
- Run Antigravity-supervised sidecar instances (`ANTIGRAVITY_SIDECAR_WEB_PORT` without `--singleton`) as a **thin bridge**: ensure the detached singleton runner is alive, proxy HTTP and WebSocket `/api/*` traffic from `ANTIGRAVITY_SIDECAR_WEB_PORT` to the singleton, manage `CdpBridge` UI injection for the current window, and exit cleanly when orphaned without terminating the singleton's scripts.
- Add singleton lock/health discovery (`~/.scriptdeck/daemon.json` and mirrored sidecar `daemon.json`) plus graceful version-aware lifecycle handling (replace idle singleton on version mismatch; preserve running scripts when active).
- Update `DaemonClient` (shared by `scriptdeck` CLI and `scriptdeck mcp`) to re-read `daemon.json` dynamically instead of caching a single startup port, eliminating MCP-vs-CLI split-brain.
- Surface `alreadyRunning: true` from `POST /api/scripts/:name/run` and display a clear reattach banner + recent log tail when `scriptdeck <script>` attaches to an already-running script.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `daemon-lifecycle`: Evolve daemon lifecycle from single-sidecar ownership to a persistent detached singleton runner paired with reload-safe sidecar bridges, dynamic client discovery, and non-duplicating reattachment to running scripts.

## Impact

- `apps/core/src/index.js`: Role selection (`singleton` vs `sidecar-bridge`), singleton discovery/spawn lock, orphan parent-watch in bridge mode, and `daemon.json` ownership.
- `apps/core/src/server.js`: `/api/health` metadata (`role`, `pid`, `version`, `activeScriptCount`) and `alreadyRunning` flag on `POST /api/scripts/:name/run`; lightweight HTTP/WS proxy helper for bridge mode.
- `apps/core/src/updater.js`: Version-aware singleton swapper coordination when `applyUpdate` runs.
- `apps/cli/src/daemon-client.js`: Dynamic `daemon.json` resolution per request/reconnect, plus passing `--singleton` (instead of `ANTIGRAVITY_SIDECAR_WEB_PORT`) when `ensureDaemonRunning` spawns the core daemon.
- `apps/cli/src/cli.js`: Reattach banner and recent log tail output in `handleRun` / `attachLogStream` when `alreadyRunning` is true.
- `apps/core/tests/`, `apps/cli/tests/`: Unit and integration tests covering singleton election, bridge proxying, orphan exit without killing scripts, dynamic MCP/CLI rediscovery, and idempotent reattach.
