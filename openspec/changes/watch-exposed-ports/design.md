# Design

## Context

See `proposal.md` for motivation and scope. Currently in ScriptDeck:
- `ProcessManager` (`apps/core/src/process-manager.ts`) tracks each running script under `ScriptProcessState` using a root `pid` belonging to a shell wrapper (`cmd.exe` on Windows via ConPTY or `shell: true`; `/bin/sh` with `detached: true` on POSIX), and buffers stdout/stderr chunks in `state.logBuffer`.
- `ScriptRunnerServer` (`apps/core/src/server.ts`) exposes script statuses via `GET /api/ps`, `GET /api/scripts`, and WebSocket `/api/stream` (`SYNC` and `STATUS` events).
- `apps/cli/src/cli.ts` (`handlePs`) queries `client.getScripts(project)` for `scriptdeck ps` and `client.getPs()` + `client.getScripts(...)` for `scriptdeck ps -a`, rendering via `formatPsTable()` in `apps/cli/src/formatter.ts`.
- Antigravity UI modules (`state.ts`, `menu-popover.ts`, `command-deck.ts`, `project-indicator.ts`) hydrate from REST + WebSocket events and patch DOM rows incrementally via `__renderSignature__`.
- Windows background commands must pass `windowsHide: true` and avoid deprecated `wmic` (removed on newer Windows 11 builds).

## Goals / Non-Goals

**Goals:**
- Accurately detect all TCP listening sockets (`ip` + `port`) owned by any descendant process in a running script's tree on Windows, macOS, and Linux using built-in OS facilities (zero compiled native addons).
- Incur zero background polling overhead when no scripts are active, and clear exposed ports immediately on exit, stop, or status reset.
- Enrich OS-verified listening sockets with `http` / `https` / `ws` / `wss` protocol schemes when explicit matching local URLs appear in the script's recent output logs, falling back cleanly to plain `ip:port` when unknown.
- Surface exposed ports consistently across Core REST/WS, CLI (`ps`, `ps -a`, `--no-trunc`, `--json`), MCP tool responses, and Antigravity UI surfaces.

**Non-Goals:**
- Detecting UDP sockets or outbound client connections (TCP `LISTEN` only to avoid DNS/mDNS/ephemeral socket noise).
- Active TCP/TLS/HTTP/WebSocket probing against localhost ports (risks log pollution and side effects on user servers/mocks).
- Discovering host ports opened by out-of-tree system daemons such as Docker Engine (`docker compose up`) whose listening processes are not descendants of the script's `state.pid`.
- Adding per-script port configuration overrides to `.scriptdeck.yaml` in this change.

## Decisions

### 1. Shared Endpoint Schema & Display Formatting (`packages/shared`)
- **Choice**: Define `ExposedEndpoint` and browser-safe formatting helpers in `packages/shared/src/browser.ts`:
  ```ts
  export interface ExposedEndpoint {
    ip: string;
    port: number;
    transport: 'tcp';
    protocol: 'http' | 'https' | 'ws' | 'wss' | null;
    display: string;
    pid?: number | null;
    processName?: string | null;
  }
  ```
  Helper functions:
  - `formatEndpointAddress(ip, port)`: formats IPv6 addresses with brackets (`[::1]:4000`, `[::]:3000`) and IPv4 normally (`0.0.0.0:3000`).
  - `formatExposedEndpoint(ep)`: returns `${ep.protocol}://${addr}` when `ep.protocol` is present, or plain `addr` when `null`.
  - `getEndpointBrowserUrl(ep)`: returns a navigable browser URL only for `http` / `https`, rewriting wildcard bind hosts (`0.0.0.0`, `::`, `[::]`) to `127.0.0.1` so desktop browsers on Windows/macOS/Linux do not fail with `ERR_ADDRESS_INVALID`, while UI text continues showing the truthful bound IP (`0.0.0.0:3000`).
- **Alternatives considered**:
  - Computing `display` independently in CLI and UI -> risks formatting drift across surfaces.
  - Using `tcp://` prefix for unknown protocols -> rejected per user preference for clean plain `ip:port` display.

### 2. Cross-Platform `PortMonitor` with Idle-Zero & Cached Process-Tree Polling (`apps/core`)
- **Choice**: Create `apps/core/src/port-monitor.ts` attached to `ProcessManager` (with injectable OS probe hooks for deterministic unit testing).
  - **Lifecycle**: Polling runs **only** while at least one script has status `'running'` or `'needs_interaction'` and a non-null `pid`. When a script starts, schedule quick burst polls (`250ms`, `750ms`, `1500ms`) followed by a steady `2500ms` interval (guarded against overlapping scans). Stop timers immediately when zero scripts are active. On exit, `stopScript`, or `resetStatus`, clear `state.ports = []` immediately.
  - **Linux (`linux`)**: Pure `/proc` traversal (zero subprocesses):
    - Read `/proc/<pid>/stat` (`pid`, `ppid`, `pgrp`, `comm`) to resolve descendants of `state.pid` (including processes where `pgrp === state.pid`).
    - Parse `/proc/net/tcp` and `/proc/net/tcp6` for state `0A` (`TCP_LISTEN`), decoding hex IP/port and socket `inode`.
    - Inspect `/proc/<treePid>/fd/*` symlink targets for `socket:[<inode>]` to map sockets to descendant PIDs.
  - **macOS (`darwin`)**:
    - Run `ps -axo pid=,ppid=,pgid=,comm=` to build the descendant + `pgid` PID set.
    - Run `lsof -nP -iTCP -sTCP:LISTEN -F pcn` to list listening sockets (`*:<port>` normalized to `0.0.0.0` / `[::]`).
  - **Windows (`win32`)**:
    - Run `netstat -ano` (`windowsHide: true`) and parse `TCP` rows in state `LISTENING` (covers both IPv4 `0.0.0.0:3000` and IPv6 `[::]:3000` / `[::1]:4000`).
    - Maintain per-run `descendantPids` (seeded with `state.pid`) and `unrelatedListeningPids` caches. Only spawn hidden PowerShell (`powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)\" }"` with `{ windowsHide: true }`) when `netstat -ano` reports a listening PID not yet in either cache (and prune cached PIDs no longer alive). This keeps steady-state Windows polling to a single ~35ms `netstat` call while preserving tracking even if an intermediate wrapper (`pnpm` / `cmd`) exits after spawning a child server.
- **Alternatives considered**:
  - Polling `Get-NetTCPConnection` + `Win32_Process` via PowerShell every tick -> ~300-450ms CPU spike per poll on Windows.
  - Bundling a custom compiled Win32 C++/N-API addon -> breaks zero-compile distribution and adds per-arch build/AV friction.
  - Using `wmic` -> deprecated and absent on Windows 11 24H2+.

### 3. Hybrid Log-Correlated Protocol Enrichment
- **Choice**: Extract scheme hints from the trailing lines of `state.logBuffer` (ANSI-stripped `stdout`/`stderr`) matching `(https?|wss?)://(\[[^\]]+\]|[^\s/:]+):(\d+)`:
  - Only consider URLs whose host is local (`localhost`, `127.0.0.1`, `0.0.0.0`, `::`, `::1`, a local NIC IP from `os.networkInterfaces()`, or the socket's own bound IP). External hostnames are ignored so proxy/API target logs never mislabel local ports.
  - Apply the matched scheme only to OS-verified listening sockets with matching `port`. If logs report both `http(s)` and `ws(s)` for the same port, prefer `http`/`https` as the primary scheme (since WebSocket upgrades over HTTP on shared ports).
  - Keep distinct OS sockets verbatim (do not collapse `[::1]` and `127.0.0.1`), sorted deterministically by `port` ascending, IPv4 before IPv6, then `ip`.
- **Alternatives considered**:
  - Active localhost TCP/HTTP/TLS/WS probing -> intrusive, generates 404/invalid-request errors in user server logs, and still cannot distinguish `/ws` subpaths reliably.
  - Pure log regex without OS sockets -> misses silent servers, dynamic port fallbacks, or closed ports after partial restarts.

### 4. CLI `ps` & MCP Integration (`apps/cli`)
- **Choice**:
  - Update `apps/core/src/server.ts` so both `/api/ps` and `/api/scripts` return `ports: ExposedEndpoint[]` (since `scriptdeck ps` calls `getScripts()` while `scriptdeck ps -a` calls `getPs()` + `getScripts()`).
  - Parse `--no-trunc` in `handlePs()` and pass `{ noTrunc }` to `formatPsTable()`.
  - Add a `PORTS` column to `formatPsTable()`:
    - Default (`noTrunc = false`): comma-separated `display` values capped to fit available terminal columns (derived from `process.stdout.columns` minus the other column widths, bounded between 24 and 48 chars; defaulting to 44 chars when non-TTY), truncating overflow cleanly with `...`.
    - `--no-trunc`: full comma-separated endpoint list without `...`.
    - `--json`: full script objects including untruncated `ports` arrays.
  - Update `apps/cli/src/mcp-server.ts` (`handleListScripts`, `handleListProjects`, `waitForRunCompletion`) to forward `ports` whenever present on active scripts.

### 5. Antigravity UI Incremental Rendering (`apps/antigravity`)
- **Choice**:
  - Extend `ScriptEntry` / `TaskEntry` in `apps/antigravity/src/injector/state.ts` to sync `ports` from `SYNC`, `STATUS`, and `getScripts()`.
  - Include `ports` (serialized) and row-expansion state (`expandedPortKeys` Set keyed by `project::script`) in `row.__renderSignature__` in `menu-popover.ts` so live port updates patch only the affected row and never break scroll position or search/prompt input focus.
  - Render `.agy-script-ports` below `.agy-script-cmd` only when `ports.length > 0`:
    - Displays comma-separated clickable endpoint links/chips (wrapping up to 2 lines with `...` overflow truncation via CSS/clamp unless expanded; full list in `title` tooltip, plus an inline expand/collapse toggle when overflowing or >2 endpoints).
    - `http`/`https` endpoints open `getEndpointBrowserUrl(ep)` via `window.open(..., '_blank', 'noopener')`; `ws`/`wss`/plain endpoints copy `ep.display` to clipboard.
  - Mirror the same `.agy-script-ports` row rendering in `command-deck.ts`, and render a compact single-line port summary in `project-indicator.ts` (`formatStatusBreakdown`).

## Risks / Trade-offs

- **Delayed port discovery right after launch** -> Mitigated by burst polling (`250ms`, `750ms`, `1500ms`) immediately after `runScript` starts before settling to `2500ms`.
- **PID reuse across long-running sessions on Windows cache** -> Mitigated by validating cached descendant PIDs against the current `Win32_Process` snapshot whenever a new listening PID triggers refresh, and resetting per-run PID caches on `activeRunId` change.
- **Same server logging multiple URLs or custom host aliases** -> Only local/loopback/interface IPs match schemes, and external domains are ignored; worst case falls back safely to plain `ip:port`.
- **Windows `netstat -ano` output locale / IPv6 formatting** -> `netstat -ano` prints standardized protocol tokens (`TCP`, `LISTENING` in English Windows builds; fallback regex checks column structure / port token) and bracketed IPv6 (`[::]:port`, `[::1]:port`), tested against real and fixture `netstat` outputs including localized or edge-case lines.
