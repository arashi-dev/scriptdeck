# Spec Delta

## Purpose

Decouples the core script execution daemon from client-specific GUI plugins, establishing a standard communication protocol so multiple GUI clients and AI agent interfaces can interact with a standalone runner process.

## ADDED Requirements

### Requirement: Standalone Core Daemon
The core runner daemon in `apps/core` SHALL run as an independent background service providing process execution, script discovery, log ring buffering, and real-time event streaming over REST and WebSocket.

#### Scenario: Daemon startup and discovery
- **WHEN** the core daemon starts on its configured or dynamic port
- **THEN** it exposes `/api/scripts` and `/api/stream` and accepts requests from any authorized local client.

### Requirement: Multi-Client Connectivity Protocol
Client GUI plugins SHALL communicate with the core daemon via standard REST endpoints and WebSocket events defined in the shared protocol package.

#### Scenario: Client connects to daemon
- **WHEN** a client plugin initializes (such as Antigravity or a future Claude plugin)
- **THEN** it connects to the daemon's REST API to fetch scripts and opens a WebSocket connection to stream real-time logs and process statuses.

### Requirement: Antigravity Plugin Packaging
The `apps/antigravity` application SHALL provide valid Antigravity plugin metadata, sidecar configuration, and CDP injection scripts compatible with Antigravity 2.0.

#### Scenario: Antigravity plugin installation and discovery
- **WHEN** the Antigravity installation script links `apps/antigravity` into `~/.gemini/config/plugins`
- **THEN** Antigravity discovers `plugin.json` and launches the daemon sidecar to inject the script runner menu into the IDE header.
