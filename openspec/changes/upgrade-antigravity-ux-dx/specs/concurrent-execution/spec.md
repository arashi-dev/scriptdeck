# Spec Delta

## ADDED Requirements

### Requirement: Script status reset to idle
The daemon SHALL support resetting a non-running script's status (`failed`, `success`, or `stopped`) back to `idle` via `POST /api/scripts/:name/reset` and broadcasting the updated `idle` status to WebSocket clients while preserving existing log history.

#### Scenario: Dismissing a failed script status
- **WHEN** a client sends `POST /api/scripts/:name/reset?project=<project>` for a script currently in `failed` status
- **THEN** the script status updates to `idle`, `exitCode` is cleared, and a `status` WebSocket event is broadcast with canonical project metadata

### Requirement: Atomic script restart
The daemon SHALL support restarting a script via `POST /api/scripts/:name/restart` by cleanly stopping its active process tree if running and immediately starting a new execution instance.

#### Scenario: Restarting a currently running script
- **WHEN** a client sends `POST /api/scripts/:name/restart?project=<project>` while the script is `running` or `needs_interaction`
- **THEN** the active process tree is terminated first and a fresh process instance starts without leaving orphaned children

### Requirement: Bulk stop all running scripts
The daemon SHALL expose `POST /api/stop-all` (optionally scoped by `?project=`) to terminate all active `running` or `needs_interaction` scripts for that project or across all projects.

#### Scenario: Stopping all scripts scoped to one project
- **WHEN** a client sends `POST /api/stop-all?project=<project>`
- **THEN** only running scripts belonging to that project are terminated while scripts in other projects continue running

### Requirement: Canonical project metadata in status broadcasts
The daemon SHALL include resolved canonical project directory (`dir`) and known alias labels (`labels`) in WebSocket `status` broadcasts and `/api/ps` entries so clients identify the target project consistently regardless of whether a run was initiated via UI, CLI, or MCP.

#### Scenario: Status broadcast triggered by path-based CLI execution
- **WHEN** a script is started via CLI or MCP with a filesystem directory path
- **THEN** the emitted WebSocket `status` event includes both `dir` and all matching `labels` resolved by `ProjectResolver`
