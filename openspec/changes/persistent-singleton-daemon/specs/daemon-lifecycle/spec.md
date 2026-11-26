# Spec Delta

## MODIFIED Requirements

### Requirement: Automated Sidecar Startup
The system SHALL register the daemon adapter as an automated Antigravity sidecar that ensures the persistent singleton runner is running and bridges requests from the sidecar port to that runner without creating duplicate script runners.

#### Scenario: Application startup launches daemon
- **WHEN** Antigravity 2.0 launches or refreshes and starts the sidecar with an assigned web port
- **THEN** Antigravity's sidecar supervisor starts the sidecar bridge, which ensures a single detached runner is active, listens on the assigned sidecar port, proxies API and WebSocket requests to the singleton runner, and injects the UI bundle

## ADDED Requirements

### Requirement: Persistent singleton script runner
The system SHALL maintain a single detached runner instance per user environment that owns script execution, logs, and discovery state, surviving Antigravity window reloads and language-server restarts.

#### Scenario: Antigravity reloads while a script is running
- **WHEN** a long-running script such as `dev` is active and Antigravity reloads or restarts its language server
- **THEN** the running script process tree remains alive under the singleton runner and the reloaded UI and CLI observe its active status and buffered logs

#### Scenario: Concurrent startup lock prevents duplicate runners
- **WHEN** a CLI client, MCP server, and Antigravity sidecar attempt to initialize the runner simultaneously while no singleton is running
- **THEN** only one detached singleton runner binds and persists its active port and PID in `daemon.json`

### Requirement: Orphaned sidecar bridge cleanup
A sidecar bridge process SHALL monitor its supervising parent lifecycle and exit cleanly when orphaned without terminating scripts running in the singleton runner.

#### Scenario: Supervising language server exits unexpectedly on Windows
- **WHEN** the supervising parent process of an Antigravity sidecar bridge terminates without delivering `SIGINT` or `SIGTERM`
- **THEN** the orphaned sidecar bridge closes its local listener and CDP connection and exits while the singleton runner continues running active scripts

### Requirement: Dynamic client daemon discovery
CLI and MCP clients without an explicit port override SHALL dynamically re-resolve the active singleton endpoint from `daemon.json` rather than caching a startup port permanently.

#### Scenario: MCP server starts concurrently with a daemon transition
- **WHEN** a long-lived `scriptdeck mcp` process encounters an updated `daemon.json` or a failed request on a stale port
- **THEN** subsequent requests resolve the current singleton port from `daemon.json` and target the active runner

### Requirement: Idempotent reattach to running scripts
Requesting execution of an already-running script SHALL return its existing active execution state with an `alreadyRunning` indicator without spawning a duplicate process, and CLI runs SHALL display reattachment status and recent output before streaming live logs.

#### Scenario: Developer runs scriptdeck dev while dev is already active
- **WHEN** the developer runs `scriptdeck dev` after an Antigravity reload while `dev` is already running in the singleton runner
- **THEN** the server returns the existing PID with `alreadyRunning: true` and the CLI prints a reattach notice with recent buffered logs before streaming live output

### Requirement: Active-script-aware daemon version handoff
When a newer ScriptDeck runtime starts and detects an older healthy singleton runner, it SHALL replace the older runner automatically only when no scripts are active and SHALL preserve it when scripts are running.

#### Scenario: Newer version starts while dev server is active
- **WHEN** an updated ScriptDeck sidecar or CLI connects to an older healthy singleton that has at least one running script
- **THEN** the existing singleton continues serving the active script uninterrupted until stopped or idle
