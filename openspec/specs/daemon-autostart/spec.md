# daemon-autostart Specification

## Purpose
Enables client-side dynamic port resolution and supervisor-backed on-demand auto-start for the Antigravity background script menu daemon.

## Requirements

### Requirement: Dynamic port discovery on connection failure
When the script menu cannot reach the configured daemon port, the client UI SHALL query the Antigravity Language Server sidecar service to detect the active dynamic port.

#### Scenario: Running sidecar on dynamic port discovered
- **WHEN** the script menu fails to fetch `/api/scripts` on its current port
- **THEN** the client queries `GetSidecars`, identifies the `antigravity-script-menu` sidecar, updates the active port to its `webPort`, and retries the scripts request

### Requirement: On-demand daemon auto-start
When the daemon is stopped or errored, the script menu SHALL automatically request Antigravity's supervisor to start or restart the sidecar process.

#### Scenario: Stopped daemon started on demand
- **WHEN** the user opens the script menu or clicks retry while the sidecar status is `SIDECAR_STATUS_STOPPED`
- **THEN** the client sends `ManageSidecar` with `SIDECAR_ACTION_ENABLE`, shows an initializing state, polls until the status is `SIDECAR_STATUS_RUNNING`, and renders the scripts

#### Scenario: Errored daemon restarted on demand
- **WHEN** the user triggers a refresh while the sidecar status is `SIDECAR_STATUS_ERRORED`
- **THEN** the client sends `ManageSidecar` with `SIDECAR_ACTION_RESTART` and polls until recovery

### Requirement: Transient UI loading states during startup
The script menu popover SHALL inform the user with transitional feedback while the daemon is starting rather than showing a fatal connection error.

#### Scenario: Startup in progress display
- **WHEN** daemon activation is initiated
- **THEN** the popover displays a "Starting plugin daemon..." message with a loading indicator until the daemon is ready or until timeout

### Requirement: Stream re-attachment across port transitions
When the daemon port changes due to sidecar restart or discovery, the client WebSocket connection SHALL be updated to the new port.

#### Scenario: WebSocket reconnects to new port
- **WHEN** the daemon port is updated from an old port to a new dynamic port
- **THEN** the existing WebSocket connection is closed and a new WebSocket connects to `ws://127.0.0.1:<newPort>/api/stream`

### Requirement: Concurrency debounce guard
The client UI SHALL prevent duplicate concurrent supervisor requests while a sidecar resolution or activation is already in progress.

#### Scenario: Multiple rapid clicks while starting
- **WHEN** the user clicks retry or toggles the menu while a daemon start request is pending
- **THEN** the existing start operation continues without dispatching duplicate `ManageSidecar` requests
