# Spec Delta

## Purpose

Provides a standard Model Context Protocol (MCP) stdio server enabling AI agents to discover, run, monitor, and manage package scripts safely and token-efficiently.

## ADDED Requirements

### Requirement: MCP stdio server entrypoint
The system SHALL provide a `scriptdeck mcp` CLI command that initializes a standard JSON-RPC 2.0 stdio transport conforming to the Model Context Protocol (MCP) specification.

#### Scenario: Agent connects via stdio
- **WHEN** an AI agent launches `scriptdeck mcp` over stdio
- **THEN** the server responds to `initialize` and lists available tools

#### Scenario: Daemon auto-spawns on MCP connection
- **WHEN** `scriptdeck mcp` starts while the ScriptDeck core daemon is offline
- **THEN** it automatically spawns the background daemon and connects cleanly

### Requirement: List scripts tool
The system SHALL provide a `scriptdeck_list_scripts` tool returning a compact array of available scripts for the current workspace or specified project without token bloat.

#### Scenario: List workspace scripts
- **WHEN** an agent calls `scriptdeck_list_scripts`
- **THEN** the system returns a lightweight array containing script name, command, runner, and current status

### Requirement: Run script tool with explicit detachment
The system SHALL provide a `scriptdeck_run_script` tool supporting an explicit `detach` parameter to choose between synchronous exit waiting and immediate background detached execution.

#### Scenario: Running long-lived service in detached mode
- **WHEN** an agent calls `scriptdeck_run_script` with `script: "dev"` and `detach: true`
- **THEN** the server spawns the script in the background and returns running status and PID in under 500 milliseconds

#### Scenario: Running short-lived build or test in wait mode
- **WHEN** an agent calls `scriptdeck_run_script` with `script: "test"` and `detach: false`
- **THEN** the server waits for execution to complete and returns exitCode, durationMs, and outputTail in a single response

#### Scenario: Wait mode safeguard timeout
- **WHEN** a script executed with `detach: false` exceeds the specified timeout
- **THEN** the server transitions the script to background execution and returns a timeout warning with current status

### Requirement: Get logs tool with token safeguards
The system SHALL provide a `scriptdeck_get_logs` tool that automatically strips ANSI color codes and enforces line count limits to prevent LLM context exhaustion.

#### Scenario: Clean log tail retrieval
- **WHEN** an agent calls `scriptdeck_get_logs` with a script name
- **THEN** the server returns up to the requested line limit with all ANSI escape sequences removed

### Requirement: Stop script tool
The system SHALL provide a `scriptdeck_stop_script` tool that terminates running script process trees cleanly.

#### Scenario: Clean process termination
- **WHEN** an agent calls `scriptdeck_stop_script` on a running script
- **THEN** the server terminates the process tree and returns confirmation

### Requirement: Send input tool
The system SHALL provide a `scriptdeck_send_input` tool delivering interactive standard input to a running script PTY.

#### Scenario: Interactive prompt response
- **WHEN** an agent calls `scriptdeck_send_input` with text or confirmation characters
- **THEN** the server writes the input directly to the script PTY stream
