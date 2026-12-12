# Spec Delta

## Purpose

Monitors TCP listening sockets across running script process trees to surface exposed bound IPs, ports, and log-inferred URL schemes across the ScriptDeck daemon, CLI, Antigravity UI, and MCP tools.

## ADDED Requirements

### Requirement: Process-tree listening socket discovery
The system SHALL inspect OS TCP listening sockets owned by any process in an active script's descendant process tree (including POSIX process-group descendants) and record each bound IP address, port, transport, and owning PID.

#### Scenario: Multi-level child server binds multiple endpoints
- **WHEN** an active script spawns a package manager wrapper that starts a server binding `0.0.0.0:3000` and `127.0.0.1:4000`
- **THEN** the system detects both listening endpoints and associates them with that running script

#### Scenario: Idle workspace incurs no background socket polling
- **WHEN** zero scripts have status `running` or `needs_interaction`
- **THEN** the port monitor pauses OS socket inspection until a script becomes active

#### Scenario: Script exit or stop clears tracked endpoints
- **WHEN** an active script exits, is stopped via `stopScript`, or is reset to `idle`
- **THEN** its exposed endpoints list clears immediately to empty

### Requirement: Log-correlated protocol enrichment with plain fallback
The system SHALL correlate OS-verified listening ports against local URLs observed in the script's recent stdout/stderr logs to infer `http`, `https`, `ws`, or `wss` schemes, and SHALL format endpoints as plain `ip:port` when no matching scheme is found.

#### Scenario: Matching local URL in logs enriches scheme
- **WHEN** an active script listens on `0.0.0.0:3000` and `127.0.0.1:4000` while its logs emit `http://localhost:3000` and `ws://127.0.0.1:4000`
- **THEN** the endpoints resolve to `http://0.0.0.0:3000` and `ws://127.0.0.1:4000`

#### Scenario: Silent or scheme-less logs fall back to plain ip:port
- **WHEN** an active script listens on `127.0.0.1:8080` and its logs do not emit a matching URL with a scheme
- **THEN** the endpoint formats as plain `127.0.0.1:8080` without guessing a protocol prefix

#### Scenario: External URLs in logs do not fabricate exposed ports
- **WHEN** script logs mention an external URL such as `https://api.example.com:3000` without a local process-tree listening socket on port `3000`
- **THEN** the system does not report port `3000` as an exposed script endpoint

### Requirement: Daemon REST and WebSocket endpoint propagation
The core daemon SHALL include `ports` on script entries returned by `/api/ps` and `/api/scripts` and SHALL broadcast live WebSocket status events whenever a running script's exposed endpoints change.

#### Scenario: REST API endpoints return exposed ports
- **WHEN** a client requests `GET /api/ps` or `GET /api/scripts` while a script is listening on one or more ports
- **THEN** each matching script entry includes its current `ports` array (and `[]` when none are open)

#### Scenario: WebSocket clients receive live port updates
- **WHEN** an already-running script opens or closes a listening port
- **THEN** the daemon broadcasts a `status` WebSocket message with the updated `ports` array, and new WebSocket connections receive current `ports` in the `sync` snapshot

### Requirement: CLI ps PORTS column and truncation flags
The `scriptdeck ps` and `scriptdeck ps -a` commands SHALL display exposed endpoints in a comma-separated `PORTS` column truncated with `...` on overflow by default, SHALL support `--no-trunc` to print all endpoints without truncation, and SHALL emit full `ports` arrays under `--json`.

#### Scenario: Default ps table truncates overflowing ports with ellipsis
- **WHEN** the user runs `scriptdeck ps` and a running script's formatted endpoints exceed the column width budget
- **THEN** the `PORTS` cell displays comma-separated endpoints truncated cleanly with `...`

#### Scenario: No-trunc flag displays all endpoints in full
- **WHEN** the user runs `scriptdeck ps --no-trunc`
- **THEN** the `PORTS` column renders every exposed endpoint in full without truncation or `...`

#### Scenario: JSON ps output exposes structured ports
- **WHEN** the user runs `scriptdeck ps --json` (or `scriptdeck ps -a --json`)
- **THEN** each returned script JSON object includes the complete untruncated `ports` array

### Requirement: MCP exposed port reporting
ScriptDeck MCP tools (`scriptdeck_list_scripts`, `scriptdeck_list_projects`, and non-completed `scriptdeck_run_script` or `scriptdeck_restart_script` responses) SHALL include exposed `ports` metadata for active scripts.

#### Scenario: MCP list tools report active script ports
- **WHEN** an AI agent calls `scriptdeck_list_scripts` or `scriptdeck_list_projects` while a dev server is running
- **THEN** the running script entry includes its detected `ports` endpoints

#### Scenario: Detached MCP run returns initial ports when bound promptly
- **WHEN** an AI agent calls `scriptdeck_run_script` with `detach: true` and the started process exposes a port within the startup inspection window
- **THEN** the MCP result includes the detected `ports` alongside `status` and `pid`
