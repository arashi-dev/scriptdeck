# Spec Delta

## MODIFIED Requirements

### Requirement: Dynamic port discovery on connection failure
When the script menu or background WebSocket client cannot reach the configured daemon port, the client UI SHALL query the Antigravity Language Server sidecar service (`GetSidecars`) to detect the active dynamic port for the `scriptdeck` sidecar.

#### Scenario: Running sidecar on dynamic port discovered
- **WHEN** the script menu fails to fetch `/api/scripts` or the background WebSocket fails to connect on its current port
- **THEN** the client queries `GetSidecars`, identifies the running `scriptdeck` (or legacy `antigravity-script-menu`) sidecar, updates the active port to its `webPort`, and re-attaches without requiring manual user action

## ADDED Requirements

### Requirement: Passive port adoption without waking stopped daemon
During background WebSocket reconnect attempts, the client SHALL adopt a running sidecar's dynamic `webPort` if available, and SHALL NOT invoke `ManageSidecar` to auto-start a deliberately stopped daemon until the user opens a ScriptDeck surface or retries.

#### Scenario: Daemon stopped manually by user
- **WHEN** the sidecar status is `SIDECAR_STATUS_STOPPED` and a background WebSocket reconnect check runs
- **THEN** the UI does not auto-start the daemon, and instead backs off passively until user interaction or external daemon startup
