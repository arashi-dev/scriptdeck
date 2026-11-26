# Tasks

## 1. Singleton Runner & Startup Lock

- [x] 1.1 Extend `GET /api/health` in `apps/core/src/server.js` to return `{ status: 'ok', role: 'singleton', port, pid, version, activeScriptCount }` and verify existing server endpoint tests pass with the enriched payload.
- [x] 1.2 Implement singleton lock acquisition (`~/.scriptdeck/daemon.lock` with stale-PID/timeout recovery), atomic dual `daemon.json` persistence (`~/.scriptdeck/daemon.json` and `~/.gemini/config/sidecars/scriptdeck/daemon.json`), and role routing (`--singleton` / `SCRIPTDECK_ROLE=singleton` vs sidecar bridge) in `apps/core/src/index.js`; verify with unit tests that concurrent singleton launches converge to one process.
- [x] 1.3 Add version-aware singleton handoff during startup and update swapper coordination (`apps/core/src/index.js`, `apps/core/src/updater.js`): replace an older singleton only when `activeScriptCount === 0` and preserve it when scripts are running; verify with unit tests covering idle replacement and active preservation.

## 2. Sidecar Bridge & Orphan Cleanup

- [x] 2.1 Implement the lightweight HTTP + WebSocket (`/api/stream`) sidecar bridge server in `apps/core/src/` so sidecar launches (`ANTIGRAVITY_SIDECAR_WEB_PORT` without `--singleton`) ensure the detached singleton is running, bind the assigned sidecar port, proxy API/WS traffic to the singleton, and run `CdpBridge` injecting `window.__AGY_SCRIPTS_PORT__`; verify HTTP and WS round-trip proxying in an automated test.
- [x] 2.2 Add supervising parent-PID (`process.ppid`) monitoring in sidecar bridge mode so an orphaned bridge closes its local HTTP/WS listener and `CdpBridge` and exits cleanly without calling `stopAll()` on the singleton; verify via a unit test simulating parent loss that the bridge exits cleanly while the singleton stays alive.

## 3. Dynamic Client Discovery & Idempotent Reattach

- [x] 3.1 Update `DaemonClient` in `apps/cli/src/daemon-client.js` to resolve `daemon.json` dynamically on each request/reconnect (when no explicit `--port` or `SCRIPTDECK_PORT` override is given) and pass `['--singleton']` + `PORT` instead of `ANTIGRAVITY_SIDECAR_WEB_PORT` in `ensureDaemonRunning()`; verify with unit tests that a long-lived `DaemonClient` (such as `scriptdeck mcp`) follows `daemon.json` port updates.
- [x] 3.2 Expose `alreadyRunning` in `POST /api/scripts/:name/run` (`apps/core/src/server.js` / `process-manager.js`) and update `apps/cli/src/cli.js` (`handleRun`, `streamLogs`, `attachLogStream`, `attachInteractivePty`) to resolve the current port dynamically, print a reattach notice, and replay recent log tail before streaming when attaching to an already-running script; verify with CLI and server unit tests.

## 4. Integration & End-to-End Verification

- [x] 4.1 Add an end-to-end integration test in `apps/core/tests/` verifying: singleton starts script -> sidecar bridge restarts on a new port -> script remains `running` -> second `run` request returns `alreadyRunning: true` with the same PID and preserved logs.
- [x] 4.2 Run the full `@scriptdeck/core`, `@scriptdeck/cli`, and workspace test/lint suite (`pnpm test`) in `E:\arash\dev\projects\antigravity-script-menu` and confirm all tests pass.
