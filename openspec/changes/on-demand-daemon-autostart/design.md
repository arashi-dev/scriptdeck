# Design

## Context

See [proposal.md](file:///e:/arash/dev/projects/antigravity-script-menu/openspec/changes/on-demand-daemon-autostart/proposal.md) for background and motivation.

Antigravity 2.0 serves its desktop window from the Language Server's internal loopback HTTP/HTTPS server (`https://127.0.0.1:<port>`). In this environment, the renderer has access to `window.__APP_CONFIG__.csrfToken` and same-origin endpoints under `/exa.language_server_pb.LanguageServerService/`.

When Antigravity supervises `antigravity-script-menu` via `~/.gemini/config/sidecars/antigravity-script-menu/sidecar.json`, it dynamically assigns an ephemeral port via `ANTIGRAVITY_SIDECAR_WEB_PORT` (e.g. `30471`). The UI bundle injected in the renderer previously fell back to static port `54321` and lacked on-demand discovery or supervisor controls, causing connection failures when the port was dynamic or when the daemon stopped.

## Goals / Non-Goals

**Goals:**
- Provide autonomous recovery when the background daemon is not reachable.
- Detect dynamic ports allocated by Antigravity's `SidecarManager` via `GetSidecars`.
- Trigger on-demand startup/restart via `ManageSidecar` when the daemon is stopped or errored.
- Display clear transitional loading feedback in the script menu popover during daemon startup.
- Automatically re-bind live stream WebSockets to the newly resolved port.

**Non-Goals:**
- Direct process spawning from the renderer via Node `child_process` (renderer sandbox prohibits it; Antigravity's supervisor owns process lifecycle).
- Changing the daemon's internal REST or WebSocket API schema.

## Decisions

### 1. Same-Origin Language Server Communication
- **Choice**: Call `/exa.language_server_pb.LanguageServerService/GetSidecars` and `/ManageSidecar` directly from `injector/ui-bundle.js` using `window.__APP_CONFIG__.csrfToken`.
- **Rationale**: Leverages Antigravity's existing sidecar lifecycle APIs without requiring extra bridge daemons or native Electron IPC bindings.
- **Alternatives considered**:
  - *Hardcoding fixed ports*: Causes port conflicts when multiple instances run and ignores dynamic supervisor allocation.
  - *CDP-only injection*: Does not work if the daemon is closed, as a dead daemon cannot inject anything.

### 2. Two-Stage Resolution Lifecycle
- **Choice**:
  1. Fast path: Attempt `fetch` to `http://127.0.0.1:${getPort()}/api/scripts`. If successful, render immediately.
  2. Slow/Recovery path: If the fetch fails with a network error:
     - Check `isResolvingDaemon` guard flag to prevent concurrent duplicate calls.
     - Query `GetSidecars`.
     - If the sidecar is `SIDECAR_STATUS_RUNNING` and has a `webPort`: update `window.__AGY_SCRIPTS_PORT__` and re-fetch.
     - If `SIDECAR_STATUS_STOPPED` or `SIDECAR_STATUS_ERRORED`: render `"Starting plugin daemon..."` in the popover, send `ManageSidecar` (`action: "SIDECAR_ACTION_ENABLE"` or `"SIDECAR_ACTION_RESTART"`), and poll `GetSidecars` every 500ms (up to 3000ms max).
     - Once running, re-fetch and render.
     - If resolution times out or fails: render error UI with a "Retry" button.

### 3. Dynamic WebSocket Reconnection
- **Choice**: When a new port is adopted, close the existing WebSocket (`window.__AGY_SCRIPTS_WS__`) and re-initialize `connectWebSocket()` targeting the new port.
- **Rationale**: Prevents stale WebSocket handles pointing to dead or old ports, ensuring real-time log streaming continues to function.

## Risks / Trade-offs

- **[Risk] Missing `__APP_CONFIG__` in mock/test or standalone environments**
  → *Mitigation*: Safely verify `window.__APP_CONFIG__?.csrfToken` before attempting supervisor calls; gracefully fall back to default error display and port 54321.
- **[Risk] Slow sidecar startup exceeding 3 seconds under heavy CPU load**
  → *Mitigation*: Provide clear popover progress text and an immediate "Retry" button that triggers a fresh poll/check cycle.
