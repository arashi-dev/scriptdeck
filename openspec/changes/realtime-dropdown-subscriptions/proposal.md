# Proposal

## Why

The Antigravity plugin dropdown (`#agy-scripts-popover`) currently never subscribes to live daemon updates because `AntigravityDaemonClient.getWsBase()` omits the `/api/stream` path, causing every WebSocket handshake to fail and leaving the UI reliant on the manual header refresh button (`↻`). Removing the refresh and manual retry buttons requires eliminating all silent disconnects, zombie sockets, bridge upstream deadlocks, stale open-popover states, and unwatched file changes so that real-time subscription and recovery work automatically across every failure mode.

## What Changes

- **Remove manual refresh and retry buttons from the dropdown**: Remove `#agy-btn-popover-refresh` (`↻`) from the popover header in both normal and message states, along with `#agy-btn-popover-retry`, replacing manual recovery with automatic background retry and reconciliation.
- **Fix and harden client WebSocket subscription lifecycle**: Connect `AntigravityDaemonClient` to `/api/stream` (`getWsStreamUrl`), add handshake timeout and ping/pong zombie detection, add socket generation and post-await `isDestroyed` guards, handle synchronous constructor throws, trigger immediate reconnect on `updateDaemonPort()`, `online`, `focus`, and `visibilitychange`, and handle HTTP `502`/`503`/`504` gateway errors through daemon recovery.
- **Preserve cached dropdown state with compact live connection indicator**: When cached scripts exist and the stream or daemon is unavailable/reconnecting, keep displaying the cached list (preserving search input, selection, and scroll) alongside a compact inline connection pill/banner until live sync clears it; when uncached, display the transient spinner state and retry in the background until loaded.
- **Prevent open-popover deadlocks and out-of-order overwrites**: Reconcile `state.activeProject` (and stale caches) inside `hydrateFromDaemon()` on WebSocket `open`/`sync`, add per-project request sequence guards in `fetchScriptsAndRender`, and run a capped-backoff background recovery loop while a popover is open and disconnected or errored.
- **Harden `SidecarBridgeServer` and `ScriptRunnerServer` upstream/downstream resilience**: Prevent `SidecarBridgeServer` from pinning a dead `initialPort`, recover via `ensureTarget()` on HTTP and WebSocket upstream failures (including `POST` and same-port restarts), add upstream connect timeouts and `terminate()` cleanup, and add server-side WebSocket `ping`/`pong` liveness checks.
- **Expand and self-heal daemon filesystem/project watchers**: Recover errored `fs.FSWatcher` instances, lazily attach global config watching when `~/.scriptdeck` is created after startup, watch missing provider manifests (`requirements.txt`, `setup.py`, `manage.py`, `.cargo/config.toml`, `.cargo/config`) and enclosing monorepo `.scriptdeck.yaml/.yml` files, and watch Antigravity project registry files to emit `projects_changed`.

## Capabilities

### New Capabilities

- None (all behavioral changes extend existing durable capabilities).

### Modified Capabilities

- `script-menu-ui`: Remove the manual header refresh and error retry buttons; update scroll-preservation requirements for live WebSocket updates; add compact connection status banner behavior when displaying cached scripts offline/reconnecting and automatic background recovery while open.
- `daemon-autostart`: Update WebSocket stream attachment to enforce `/api/stream`, heartbeat zombie detection, generation/destroy safety, browser lifecycle wake-up triggers, HTTP `502`/`503`/`504` + bridge `ensureTarget()` recovery, and automatic background retry instead of manual refresh/retry clicks.
- `script-discovery`: Expand live filesystem change monitoring to cover all multi-ecosystem script manifests, enclosing monorepo config files, watcher error recovery/lazy directory creation, and Antigravity project registry changes (`projects_changed`).

## Impact

- **Antigravity Injector (`apps/antigravity`)**: `src/injector/daemon-client.ts`, `src/injector/index.ts`, `src/injector/menu-popover.ts`, `src/injector/state.ts`, `src/injector/styles.ts`, `src/injector/globals.d.ts`, and `tests/menu-popover.test.ts`, `tests/reactive-sync.test.ts`.
- **Core Daemon & Bridge (`apps/core`)**: `src/bridge-server.ts`, `src/server.ts`, `src/package-watcher.ts`, `src/index.ts`, and `tests/package-watcher.test.ts`, `tests/server.test.ts`, `tests/persistent-singleton.e2e.test.ts`, `tests/daemon-endpoints.test.ts`.
- **No breaking CLI/MCP API removals**: Existing REST endpoints and WebSocket message types remain backwards-compatible, adding optional `ping`/`pong` heartbeat frames and emitting existing `WS_EVENT_TYPES.PROJECTS_CHANGED`.
