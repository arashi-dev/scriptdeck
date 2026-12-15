# Design

## Context

The Antigravity injector (`apps/antigravity/src/injector/`) communicates with `ScriptRunnerServer` (`apps/core/src/server.ts`) either directly or through `SidecarBridgeServer` (`apps/core/src/bridge-server.ts`) when running as an Antigravity sidecar. See `proposal.md` (`Why`) for the user-facing problem statement.

Currently:
- `AntigravityDaemonClient.getWsBase()` (`apps/antigravity/src/injector/daemon-client.ts`) targets `ws://127.0.0.1:<port>` instead of `/api/stream`, causing every WebSocket connection to fail handshake against `WebSocketServer({ server, path: '/api/stream' })`.
- `menu-popover.ts` exposes `#agy-btn-popover-refresh` (`↻`) and `#agy-btn-popover-retry`, which masked missing live updates and open-popover deadlocks.
- `index.ts` returns early in `renderActivePopover()` when no cached scripts exist and never fetches `/api/scripts` for `state.activeProject` inside `hydrateFromDaemon()`.
- `SidecarBridgeServer` falls back to a cached `initialPort` when `daemon.json` is absent or dead and drops downstream WebSockets without attempting `ensureTarget()`.
- `PackageWatcher` skips recovery on `fs.FSWatcher` errors, misses Python/Cargo auxiliary manifests and enclosing monorepo configs, and never watches Antigravity's `~/.gemini` project registry.

## Goals / Non-Goals

**Goals:**
- Guarantee live WebSocket subscription (`/api/stream`) and automatic re-subscription across port transitions, daemon restarts, sidecar restarts, bridge upstream outages, sleep/wake, and half-open sockets.
- Eliminate all manual refresh and manual retry controls from the dropdown without creating loading/error deadlocks or losing cached scripts, scroll offset, or search input.
- Ensure every file/config/project change that affects a project's script list or policies triggers a live update in open UI surfaces.

**Non-Goals:**
- Waking a manually stopped sidecar in the background when both the dropdown and Command Deck are closed (preserving existing passive `adoptRunningPortSilently()` behavior tested in `reactive-sync.test.ts`).
- Replacing native `fs.watch` with heavy polling across arbitrary source trees (watching remains scoped to project root manifest/config files, `.cargo/`, enclosing workspace root config, global `~/.scriptdeck/`, and Gemini project metadata).
- Redesigning the CLI/TUI or Command Deck layouts outside shared state/subscription updates.

## Decisions

### 1. `/api/stream` Endpoint and Bidirectional Liveness Heartbeat
- **Decision**: Use `getWsStreamUrl(this.getPort())` (`ws://127.0.0.1:<port>/api/stream`) in `AntigravityDaemonClient`, enforce a `CONNECTING` handshake timeout (4s), and add a lightweight application-level heartbeat (`{ type: 'ping' }` -> `{ type: 'pong' }`, 15s idle cadence / 5s response deadline) alongside server-side RFC 6455 `ws.ping()` sweeps (25s) in `ScriptRunnerServer`.
- **Rationale**: Browser `WebSocket` APIs do not expose RFC 6455 control ping/pong frames to JavaScript, so application-level `ping`/`pong` is necessary to detect half-open/frozen TCP sockets from the browser side, while server-side `ws.ping()` reaps dead clients. Any incoming WS message resets the client's idle liveness timer to avoid redundant pings during active streaming.
- **Bridge compatibility**: If `SidecarBridgeServer` proxies to an older singleton (`versionMismatch` during update) that ignores `{ type: 'ping' }`, `SidecarBridgeServer` probes `upstreamWs.ping()` at the Node `ws` layer when forwarding `{ type: 'ping' }` and answers `{ type: 'pong' }` if upstream is open and responsive, preventing false disconnect loops across mixed versions.
- **Alternative considered**: Periodic HTTP polling of `/api/scripts` while the popover is open. Rejected because real-time status/prompt/port/manifest updates require push delivery and polling wastes background work.

### 2. Generation-Guarded Socket State Machine & Lifecycle Triggers
- **Decision**: Add a monotonic `wsGeneration` counter and centralized `_scheduleReconnect({ immediate })` helper in `AntigravityDaemonClient`. Every socket handler (`onopen`, `onmessage`, `onclose`, `onerror`) checks `gen === this.wsGeneration && !this.isDestroyed`, and `onclose` re-checks `this.isDestroyed` and `gen === this.wsGeneration` *after* `await this.adoptRunningPortSilently()`. Wrap `new WebSocketImpl(...)` in `try/catch`. In `updateDaemonPort()`, cancel any pending `reconnectTimer`, reset backoff, close any superseded socket cleanly, and connect immediately.
- **Browser wake-up triggers**: Register `online`, `focus`, and `document` `visibilitychange` (`visible`) listeners in `apps/antigravity/src/injector/index.ts` (and clean them up in `__AGY_SCRIPTS_CLEANUP__`) to immediately probe/reconnect a disconnected or idle WebSocket and reconcile an open popover.
- **Alternative considered**: Guarding only `this.ws?.readyState`. Rejected because an in-flight `await adoptRunningPortSilently()` during `destroy()` or rapid port switching still schedules zombie timers.

### 3. Open-Popover Reconciliation, Cached Banner, and Background Recovery
- **Decision**:
  - Remove `#agy-btn-popover-refresh` (`↻`) and `#agy-btn-popover-retry` from `menu-popover.ts` (and clean up `onRefresh` wiring).
  - Track `streamStatus` (`'connecting' | 'connected' | 'reconnecting' | 'offline'`) and `recoveryMessage` in `ScriptDeckState`.
  - Add a compact `.agy-connection-banner` slot above the search bar in `renderPopover` shown whenever cached scripts are displayed while `streamStatus !== 'connected'` or background recovery is running (`Starting plugin daemon...` / `Reconnecting to daemon...`), preserving `.agy-script-list` DOM nodes, search value/focus, and `scrollTop`.
  - When uncached, `renderPopoverStateMessage` displays the centered spinner (`Loading scripts...`, `Starting plugin daemon...`, or `Reconnecting to plugin daemon...`) while a capped-backoff background recovery loop (1s -> 2s -> 4s -> 8s -> 10s) invokes `resolveOrStartDaemon()` + `fetchScriptsAndRender()` until recovered or the popover closes.
  - Extend `hydrateFromDaemon()` (invoked on WS `open` / `SYNC`) to immediately re-fetch `/api/scripts` for `state.activeProject` when `state.isMenuOpen` (and refresh cached projects when `state.isCommandDeckOpen`, marking off-screen cached entries stale so reopening reconciles cleanly).
  - Guard `fetchScriptsAndRender()` with a per-project monotonic sequence counter so out-of-order HTTP responses never overwrite newer state, and extend `_fetchJson` to treat HTTP `502`/`503`/`504` as bridge/daemon recoverable errors alongside network exceptions.
- **Alternative considered**: Replacing the cached script list with a full-screen spinner on every disconnect. Rejected because brief daemon updates/restarts would wipe search filters and scroll position.

### 4. Sidecar Bridge Upstream Recovery (`bridge-server.ts` & `index.ts`)
- **Decision**:
  - In `runSidecarBridge()` (`apps/core/src/index.ts`), `getTargetPort` checks `readDaemonState(paths)?.port` and probes/validates rather than blindly returning a potentially dead `initialPort` when `daemon.json` was cleared.
  - In `SidecarBridgeServer`, when upstream WS connect fails, times out (3s), or HTTP upstream fails with `ECONNREFUSED`/`ECONNRESET` (including same-port restarts where `recoveredPort === targetPort`), invoke `ensureTarget()` once (coalesced so concurrent requests share one recovery promise) and retry upstream before failing `downstreamWs` or returning HTTP `502`. For non-GET/HEAD requests, buffer small request bodies or retry only when `proxyReq` failed before socket connection (`ECONNREFUSED`) so committed requests are never duplicated.
  - On `downstreamWs` close/error, force-terminate an in-flight `CONNECTING` `upstreamWs` so orphaned sockets never leak.

### 5. Watcher Coverage, Error Recovery, and Project Registry Sync
- **Decision**:
  - Add `requirements.txt`, `setup.py`, and `manage.py` to `WATCHED_MANIFEST_FILES` in `apps/core/src/package-watcher.ts`.
  - Watch `.cargo/` (`config.toml`, `config`) per project when present (or lazily if created) and watch each project's enclosing monorepo root `.scriptdeck.yaml/.yml` (`findEnclosingWorkspaceRoot(dir)`), emitting `config_changed` scoped to affected projects.
  - On `fs.FSWatcher` `'error'` (or missing dir at startup such as `~/.scriptdeck`), schedule a bounded re-attach attempt (coalesced, cleaned up in `stopWatching()`).
  - Watch `~/.gemini/projects.json` and `~/.gemini/config/projects` in `ProjectResolver` / `PackageWatcher` (with debounce), calling `projectResolver.refresh()`, `packageWatcher.watchProjects(...)`, and broadcasting `WS_EVENT_TYPES.PROJECTS_CHANGED`, which `apps/antigravity/src/injector/index.ts` handles via `state.matcher.ingestProjects(...)` and active popover reconciliation.

## Risks / Trade-offs

- **Non-idempotent `POST` retry in `SidecarBridgeServer`** -> Retry `POST` upstream only when the TCP connection itself refused before bytes were processed (`ECONNREFUSED`), never after headers or partial response are received.
- **Background recovery spam if environment/sidecar is permanently broken** -> Cap recovery backoff at 10s, share a single `pendingResolvePromise` via `resolveOrStartDaemon()`, and stop active `ManageSidecar` recovery immediately when `isMenuOpen` becomes false.
- **Increased watcher count in large multi-project workspaces** -> Watch only root config/manifest files and existing `.cargo/` directories (no recursive tree watches), deduplicate by canonical directory key, and close all handles in `stopWatching()`.
- **Existing test and spec coupling to `#agy-btn-popover-refresh`** -> Update `apps/antigravity/tests/menu-popover.test.ts` and delta specs cleanly alongside implementation so test suites reflect the new UI contract.
