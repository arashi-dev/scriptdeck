# daemon-lifecycle Specification

## Purpose
Provides automated background lifecycle management, health supervision, and persistent CDP connection for the script menu daemon in Antigravity 2.0.

## Requirements

### Requirement: Automated Sidecar Startup
The system SHALL register the daemon as an automated Antigravity sidecar so that it starts automatically when Antigravity launches without manual terminal execution.

#### Scenario: Application startup launches daemon
- **WHEN** Antigravity 2.0 launches or refreshes
- **THEN** Antigravity's sidecar supervisor starts the script menu daemon in the background

### Requirement: Sidecar Failure Recovery
The system SHALL configure the sidecar with an automatic restart policy to recover from unexpected process exits.

#### Scenario: Process crash restart
- **WHEN** the script menu daemon exits unexpectedly with a non-zero code
- **THEN** Antigravity automatically restarts the daemon process

### Requirement: Resilient CDP Connection
The daemon SHALL automatically detect Antigravity's active DevTools port and reconnect whenever the application window restarts or reloads.

#### Scenario: Window reload reconnection
- **WHEN** Antigravity reloads or changes its debugging port
- **THEN** the daemon discovers the new port and re-injects the UI bundle into the active window

### Requirement: Clean Sidecar Teardown
The installation tooling SHALL remove sidecar registrations upon uninstallation to cleanly terminate the background daemon.

#### Scenario: Plugin uninstallation
- **WHEN** the user executes the plugin uninstallation script
- **THEN** the sidecar configuration directory is removed and the supervised daemon process is terminated
