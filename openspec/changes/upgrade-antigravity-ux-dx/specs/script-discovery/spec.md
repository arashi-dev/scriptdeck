# Spec Delta

## MODIFIED Requirements

### Requirement: Live file change monitoring
The system SHALL watch script manifest files (`package.json`, `Cargo.toml`, and `pyproject.toml`) across the primary workspace and known Antigravity projects, automatically re-parsing scripts on modification and broadcasting `scripts_changed` events with canonical project metadata (`dir` and `labels`).

#### Scenario: Script added or removed
- **WHEN** `package.json` is modified on disk in the primary workspace or any known workspace project
- **THEN** updated scripts are immediately reflected across the runner and user interface via a `scripts_changed` WebSocket event carrying canonical `dir` and `labels` metadata

#### Scenario: Non-Node manifest modified in workspace
- **WHEN** `Cargo.toml` or `pyproject.toml` is modified on disk in a known workspace project
- **THEN** the discovery registry reflects the updated targets and broadcasts `scripts_changed` with canonical project metadata
