# Design

## Context

See `proposal.md` for motivation and `specs/daemon-lifecycle/spec.md` for behavioral requirements.

Current behavior observed in `apps/core` and `apps/cli`:
- `apps/core/src/index.js` always starts a full `ProcessManager`, `PackageWatcher`, `ScriptRunnerServer`, and `CdpBridge`, binds `ANTIGRAVITY_SIDECAR_WEB_PORT` (with `EADDRINUSE` auto-increment in `server.js`), and unconditionally overwrites `~/.gemini/config/sidecars/scriptdeck/daemon.json`.
- `apps/core/src/index.js` only attaches `SIGINT`/`SIGTERM` shutdown handlers; on Windows, when Antigravity's `language_server.exe` restarts or dies, the sidecar process stays orphaned while keeping all child scripts alive and competing on `DevToolsActivePort`.
- `apps/cli/src/daemon-client.js` resolves `this.port = discoverDaemonPort(port)` once in its constructor and passes `ANTIGRAVITY_SIDECAR_WEB_PORT` when `ensureDaemonRunning()` spawns `apps/core/src/index.js`.
- `apps/core/src/process-manager.js` (`runScript`) already returns an existing running `ScriptState` without respawning, while `apps/cli/src/cli.js` (`attachLogStream`) only streams future WebSocket log events without replaying recent output or flagging reattachment.

## Goals / Non-Goals

**Goals:**
- Keep all running script process trees and log buffers alive in one detached **singleton runner** across Antigravity reloads, language-server restarts, and multi-window sessions.
- Keep Antigravity's `GetSidecars` (`webPort`) and `ManageSidecar` contract intact by running supervised sidecars as **thin bridges** on `ANTIGRAVITY_SIDECAR_WEB_PORT`.
- Ensure CLI (`scriptdeck dev`), MCP (`scriptdeck mcp`), `updater.js`, and `uninstall-plugin.js` always discover the single active runner without stale-port caching.
- Support cross-platform orphan detection (Windows + POSIX) for sidecar bridges.

**Non-Goals:**
- Rewriting `ProcessManager` to re-adopt pre-existing OS PIDs across a singleton crash or reboot; survival is achieved by keeping the detached singleton runner process alive.
- Changing Antigravity's external `sidecar.json` schema or `GetSidecars` protobuf contract.

## Decisions

1. **Explicit role separation via `--singleton` (or `SCRIPTDECK_ROLE=singleton`) vs. Sidecar Bridge mode.**
   - *Design*:
     - **Singleton mode** (`--singleton` or when neither `--singleton` nor `ANTIGRAVITY_SIDECAR_WEB_PORT` is set): acquires a startup lock (`~/.scriptdeck/daemon.lock`), checks if a healthy singleton already exists via `daemon.json` + `/api/health`, starts `ProcessManager` + `PackageWatcher` + `ScriptRunnerServer` (defaulting to `54321` with `EADDRINUSE` fallback), writes both `~/.scriptdeck/daemon.json` and `~/.gemini/config/sidecars/scriptdeck/daemon.json` atomically, and does **not** run `CdpBridge`.
     - **Sidecar Bridge mode** (when `ANTIGRAVITY_SIDECAR_WEB_PORT` is set and `--singleton` is absent): ensures a detached singleton is running (spawning `apps/core/src/index.js --singleton` if needed), binds `ANTIGRAVITY_SIDECAR_WEB_PORT` as an HTTP + WebSocket (`/api/stream`) proxy to the singleton, runs `CdpBridge` injecting `window.__AGY_SCRIPTS_PORT__ = actualBridgePort`, and **never** overwrites `daemon.json` or owns `ProcessManager`.
   - *Update to `DaemonClient.ensureDaemonRunning()`*: Spawn `coreEntry` with `['--singleton']` and `PORT` instead of `ANTIGRAVITY_SIDECAR_WEB_PORT` so CLI/MCP-started daemons enter singleton mode rather than bridge mode.
   - *Alternatives considered*: Having the sidecar directly run `ProcessManager` and letting later sidecars talk to it. Rejected because when Antigravity kills or stops a sidecar during reload/disable, or when `restart_policy: "always"` restarts it on a new port, child scripts would be tied to the supervised sidecar lifecycle.

2. **Startup lock + version-aware singleton handoff.**
   - *Design*: Use an atomic exclusive file lock (`fs.openSync(..., 'wx')` with stale-PID/age recovery) around singleton startup so simultaneous launches from CLI, MCP, and Antigravity sidecar converge on one singleton process. Extend `GET /api/health` to return `{ status: 'ok', role: 'singleton', port, pid, version, activeScriptCount }`.
   - When a newer version connects during bridge startup or `ensureDaemonRunning()` and sees `health.version !== currentVersion`:
     - If `activeScriptCount === 0`, request `POST /api/daemon/stop`, wait for exit, and spawn the new singleton.
     - If `activeScriptCount > 0`, preserve the existing singleton uninterrupted (optionally expose `versionMismatch` in bridge/sync metadata).
   - *Alternatives considered*: Always restarting on version mismatch. Rejected because an extension/plugin update or reload while `dev` is running would abruptly kill active dev servers.

3. **Orphan parent-watch in Sidecar Bridge mode.**
   - *Design*: When running in Sidecar Bridge mode, capture the supervising parent PID (`process.ppid`) at startup (ignoring `ppid <= 1`). Poll `process.kill(ppid, 0)` on a lightweight interval (e.g., 2s, `.unref()`ed) and treat `ESRCH` (or `ppid` reassignment to PID 1 on POSIX) as parent death. On parent death, close the bridge HTTP/WS server and `CdpBridge` and exit `0` without calling `stopAll()`.
   - *Why*: Eliminates orphaned sidecars competing on `DevToolsActivePort` on Windows when `language_server.exe` restarts without sending `SIGINT`/`SIGTERM`.

4. **Dynamic `daemon.json` discovery in `DaemonClient`.**
   - *Design*: Unless an explicit `--port` / `explicitPort` or `process.env.SCRIPTDECK_PORT` is provided, `DaemonClient` resolves the active daemon port dynamically from `~/.scriptdeck/daemon.json` / `~/.gemini/config/sidecars/scriptdeck/daemon.json` before requests (and refreshes on `ECONNREFUSED` / socket errors before falling back to `ensureDaemonRunning()`). Also update `getWsStreamUrl` callers in `cli.js` (`streamLogs`, `attachLogStream`, `attachInteractivePty`) to resolve the current port via `client.resolvePort()`.
   - *Alternatives considered*: Only re-discovering on HTTP error. Rejected because if an older daemon is still alive during a transition, caching `this.port` would keep MCP pinned to the wrong daemon without throwing a network error.

5. **Idempotent reattach metadata and CLI tail replay.**
   - *Design*: In `ProcessManager.runScript()`, detect whether returning an already-running state (`alreadyRunning = true` vs `false`, e.g., via return metadata or pre-check in `server.js` `POST /api/scripts/:name/run`) and include `alreadyRunning: Boolean(...)` in the HTTP JSON response.
   - In `apps/cli/src/cli.js`:
     - When `detach` (`-d`) and `res.alreadyRunning` is true, print `Already running '<script>' in background (PID: <pid>)`.
     - When attached and `res.alreadyRunning` is true, print a concise reattach line, fetch and print the recent tail from `client.getLogs(scriptName, project)` (e.g., last 30 lines, skipping when `isPty` to avoid garbling ConPTY TUI frames unless non-PTY), then attach `attachLogStream`.

## Risks / Trade-offs

- **Stale `daemon.lock` after hard power-off or `SIGKILL`** → Store `{ pid, createdAt }` inside `daemon.lock`; if the recorded PID is dead (`!isPidAlive(pid)`) or lock age exceeds startup timeout (10s), remove and re-acquire atomically.
- **Port `54321` occupied by another app** → `ScriptRunnerServer.start()` already increments on `EADDRINUSE` and writes the actual bound port to `daemon.json`, so clients still discover it cleanly.
- **Bridge proxy latency or WebSocket backpressure** → Use standard Node `http.request` streaming and `ws` frame forwarding only for `/api/*` and `/api/stream` on localhost (`127.0.0.1`), keeping overhead negligible; ensure bridge cleans up upstream WS when downstream closes and vice versa.
- **`updater.js` swapper interaction** → Swapper checks `daemon.json` (`cfg.daemonPid` is the singleton PID), stops it cleanly on explicit `scriptdeck update`, and restarts via Antigravity sidecar or `launch-core.mjs --singleton`.
