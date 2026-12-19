## MODIFIED Requirements

### Requirement: Dynamic port discovery on connection failure
When the sidecar bridge or MCP `DaemonClient` cannot reach its cached singleton port, the system SHALL re-read `daemon.json` and detect the newly bound dynamic singleton port automatically before retrying.

#### Scenario: Running sidecar on dynamic port discovered
- **WHEN** a request to `/api/scripts` fails because the singleton daemon bound to a new dynamic port
- **THEN** the sidecar bridge or `DaemonClient` reads the active port from `daemon.json`, updates its target port, and retries the request transparently

### Requirement: On-demand daemon auto-start
When the singleton daemon is stopped or unreachable at UI load or tool invocation, the sidecar bridge and MCP server SHALL automatically start or recover the detached singleton daemon and wait until health checks pass.

#### Scenario: Stopped daemon started on demand
- **WHEN** the user opens the Sidecar Web UI or MCP App view while no healthy singleton daemon is running
- **THEN** the bridge or `DaemonClient` spawns the singleton daemon, waits until `/api/health` responds `ok`, and renders the scripts

#### Scenario: Errored daemon restarted on demand
- **WHEN** the user triggers a refresh after the previous singleton process exited or failed health verification
- **THEN** the bridge or `DaemonClient` cleans stale state, starts a fresh singleton instance, and resumes normal operation

### Requirement: Transient UI loading states during startup
The Sidecar Web UI and MCP App UI SHALL inform the user with transitional loading feedback while singleton startup or reconnection is in progress rather than showing a fatal connection error.

#### Scenario: Startup in progress display
- **WHEN** singleton activation or recovery is initiated
- **THEN** the UI displays an initializing state with a loading indicator until scripts load or until timeout

### Requirement: Stream re-attachment across port transitions
When the singleton daemon restarts onto a new dynamic port, the sidecar bridge SHALL re-attach upstream forwarding and active SSE or WebSocket streams SHALL reconnect to the active port.

#### Scenario: WebSocket reconnects to new port
- **WHEN** the singleton daemon port changes while a streaming WebSocket client or bridge upstream is attached
- **THEN** the client or bridge closes the stale upstream socket and connects to `ws://127.0.0.1:<newPort>/api/stream`

#### Scenario: SSE event stream reconnects after singleton recovery
- **WHEN** the Sidecar Web UI's `EventSource` connection drops during a singleton restart
- **THEN** the sidecar bridge recovers the new singleton port and `/api/events` resumes delivering live status and log events

### Requirement: Concurrency debounce guard
The sidecar bridge and MCP `DaemonClient` SHALL deduplicate concurrent recovery or startup requests while an activation attempt is already in progress.

#### Scenario: Multiple rapid clicks while starting
- **WHEN** multiple UI refreshes, button clicks, or tool requests arrive while singleton startup is pending
- **THEN** only one startup sequence executes and all waiting callers share that single resolution promise
