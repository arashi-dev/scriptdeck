## MODIFIED Requirements

### Requirement: Dynamic port discovery on connection failure
When the script menu cannot reach the configured daemon port or receives a gateway error from the sidecar bridge, the client UI SHALL query the Antigravity Language Server sidecar service to detect the active dynamic port.

#### Scenario: Running sidecar on dynamic port discovered
- **WHEN** the script menu fails to reach the daemon or receives a `502`/`503`/`504` response on its current port
- **THEN** the client queries `GetSidecars`, identifies the `scriptdeck` sidecar, updates the active port to its `webPort`, and retries the request

### Requirement: On-demand daemon auto-start
When the daemon is stopped or errored while a user-initiated UI surface or action is active, the script menu SHALL automatically request Antigravity's supervisor to start or restart the sidecar process.

#### Scenario: Stopped daemon started on demand
- **WHEN** the user opens the script menu or executes a script while the sidecar status is `SIDECAR_STATUS_STOPPED`
- **THEN** the client sends a `ManageSidecar` start request, shows transitional recovery feedback, polls until the status is `SIDECAR_STATUS_RUNNING`, and reconciles the scripts view

#### Scenario: Errored daemon restarted on demand
- **WHEN** the script menu is open and the sidecar status is `SIDECAR_STATUS_ERRORED`
- **THEN** the background recovery loop sends `ManageSidecar` to recover the sidecar and polls until the daemon is reachable again

### Requirement: Transient UI loading states during startup
The script menu popover SHALL inform the user with transitional feedback while the daemon is starting or recovering rather than showing a dead-end connection error.

#### Scenario: Startup in progress display
- **WHEN** daemon activation is initiated without cached scripts
- **THEN** the popover displays a "Starting plugin daemon..." message with a loading indicator until the daemon is ready

### Requirement: Stream re-attachment across port transitions
When the daemon port changes or the WebSocket connection initializes or resets, the client SHALL connect to `ws://127.0.0.1:<port>/api/stream` and re-attach immediately without leaving stale timers or sockets active.

#### Scenario: WebSocket connects to stream endpoint
- **WHEN** the client opens its live subscription stream on a target daemon port
- **THEN** the WebSocket connects specifically to `ws://127.0.0.1:<port>/api/stream`

#### Scenario: WebSocket reconnects to new port
- **WHEN** the daemon port is updated from an old port to a new dynamic port
- **THEN** any pending reconnect timer is canceled, backoff is reset, any prior WebSocket is cleanly closed with stale callbacks ignored, and a new WebSocket immediately connects to `ws://127.0.0.1:<newPort>/api/stream`

#### Scenario: Destroyed client ignores late close callbacks
- **WHEN** the client is destroyed while an asynchronous sidecar port lookup is in flight
- **THEN** no reconnect timer or new WebSocket is scheduled after the lookup completes

### Requirement: Concurrency debounce guard
The client UI SHALL prevent duplicate concurrent supervisor requests while a sidecar resolution or activation is already in progress.

#### Scenario: Multiple rapid clicks while starting
- **WHEN** background recovery, repeated menu toggles, or script actions overlap while a daemon start request is already pending
- **THEN** the existing start operation is awaited without dispatching duplicate `ManageSidecar` requests

## ADDED Requirements

### Requirement: Automatic background recovery while menu is open
While the script menu is open and either lacks script data or has a disconnected live stream, the client UI SHALL run a capped-backoff background recovery loop without requiring user interaction.

#### Scenario: Background recovery loop resolves temporary outage
- **WHEN** the popover opens while the daemon is unavailable and subsequent background retries find the daemon or sidecar healthy
- **THEN** the client automatically resolves the port, fetches scripts, clears any recovery banner, and stops the retry loop

#### Scenario: Passive stream reconnect respects stopped sidecar when UI is closed
- **WHEN** the script menu and command deck are closed and the WebSocket disconnects because the sidecar is stopped
- **THEN** background reconnect adopts a running port passively if one appears without waking a manually stopped sidecar

### Requirement: WebSocket handshake timeout and zombie liveness detection
The client and server SHALL enforce handshake timeouts and bidirectional heartbeat checks so stalled or half-open WebSocket connections are detected, closed, and re-subscribed automatically.

#### Scenario: Hung handshake times out and reconnects
- **WHEN** a client WebSocket remains in `CONNECTING` past the handshake timeout
- **THEN** the client aborts the stalled socket and schedules a reconnect attempt

#### Scenario: Silent half-open socket is detected by heartbeat
- **WHEN** an open WebSocket stops answering heartbeat `ping` frames within the liveness deadline
- **THEN** the hung socket is terminated and a fresh connection is established automatically

#### Scenario: Window focus, visibility, or network restore accelerates reconnect
- **WHEN** the browser emits `online`, `focus`, or `visibilitychange` to visible while the stream is disconnected or waiting in backoff
- **THEN** the client immediately probes liveness or initiates a fresh reconnect

### Requirement: Resilient sidecar bridge upstream recovery
The sidecar bridge server SHALL recover upstream singleton connections automatically across singleton restarts, port changes, and transient `ECONNREFUSED` failures on both HTTP and WebSocket channels.

#### Scenario: Upstream singleton restarts while bridge stays alive
- **WHEN** the singleton daemon restarts on the same or a new port while a client connects through the sidecar bridge
- **THEN** the bridge invokes singleton recovery (`ensureTarget`) on upstream HTTP or WebSocket failure rather than pinning a stale initial port
