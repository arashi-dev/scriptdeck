# Spec Delta

## MODIFIED Requirements

### Requirement: Daemon-backed persistent storage of favorites
The daemon SHALL persist favorite script preferences to disk in the user's sidecar/plugin profile directory, keyed by project directory or canonical identifier normalized to lowercase forward-slash form across all platforms, while normalizing legacy persisted keys on load.

#### Scenario: Survives IDE restarts and port changes
- **WHEN** the IDE restarts and binds to a new loopback origin port
- **THEN** the daemon reads persisted favorites from disk and returns them to the UI, preserving all user starred scripts

#### Scenario: Multi-project workspace isolation
- **WHEN** a script is favorited within project A
- **THEN** project B's scripts list does not inherit project A's favorites, keeping preferences strictly scoped per project

#### Scenario: Cross-platform canonical key normalization and legacy migration
- **WHEN** favorites are queried or persisted using a Windows path (`E:\Arash\Dev\Project`), forward-slash path, or `file://` URI on Windows, macOS, or Linux, or loaded from an existing `favorites.json` containing legacy backslash keys
- **THEN** all keys resolve to the canonical lowercase forward-slash identifier (`e:/arash/dev/project`) consistently across platforms without losing existing persisted favorites
