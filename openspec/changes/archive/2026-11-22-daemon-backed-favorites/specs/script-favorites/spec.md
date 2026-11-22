# Spec Delta: script-favorites

## Purpose

Provides persistent, daemon-backed favorite script starring and prioritization, ensuring user preferences survive IDE restarts, window reloads, and dynamic port changes across workspaces.

## ADDED Requirements

### Requirement: Daemon-backed persistent storage of favorites
The daemon SHALL persist favorite script preferences to disk in the user's sidecar/plugin profile directory, keyed by project directory or canonical identifier.

#### Scenario: Survives IDE restarts and port changes
- **WHEN** the IDE restarts and binds to a new loopback origin port
- **THEN** the daemon reads persisted favorites from disk and returns them to the UI, preserving all user starred scripts

#### Scenario: Multi-project workspace isolation
- **WHEN** a script is favorited within project A
- **THEN** project B's scripts list does not inherit project A's favorites, keeping preferences strictly scoped per project

### Requirement: Favorite scripts REST API endpoints
The daemon SHALL provide HTTP REST endpoints allowing clients to query and toggle script favorite states.

#### Scenario: Fetching scripts includes favorite status
- **WHEN** a client performs `GET /api/scripts?project=<project>`
- **THEN** each script object in the returned array includes an `isFavorite` boolean property reflecting its current persistent state

#### Scenario: Toggling a script favorite state
- **WHEN** a client sends `POST /api/scripts/:name/favorite?project=<project>`
- **THEN** the daemon toggles the script's favorite state in persistent storage and responds with `{ ok: true, isFavorite: boolean, favorites: string[] }`

#### Scenario: Querying all favorites for a project
- **WHEN** a client sends `GET /api/favorites?project=<project>`
- **THEN** the daemon responds with `{ project: string, favorites: string[] }`

### Requirement: Star button and prioritized rendering in UI
The popover UI SHALL render an interactive star icon button on the left of each script row, float favorited scripts to the top of the menu in alphanumeric order, and update optimistically on toggle while retaining scroll position.

#### Scenario: Star toggle and immediate re-ordering
- **WHEN** a user clicks the star button of a script in the popover
- **THEN** the star icon visual state toggles immediately, the list floats the script to its new sorted position without resetting the user's current scroll offset, and the update is dispatched to the daemon

#### Scenario: Offline or restarting daemon fallback
- **WHEN** the daemon is restarting or temporarily unreachable
- **THEN** the client caches toggle state in memory and retries sync once the daemon reconnects
