# script-favorites Specification

## Purpose
Provides interactive favorite starring for package scripts in the Antigravity popover menu, prioritizing favorited scripts at the top in alphanumeric order and persisting preferences in localStorage.

## Requirements

### Requirement: Star icon button per script
The system SHALL render a clickable star icon button on the far left of each script row in the popover menu before the status dot and script name.

#### Scenario: Script is not favorited
- **WHEN** a script is not marked as favorite in the current project
- **THEN** the star button displays an outline star with subtle opacity that becomes prominent on hover

#### Scenario: Script is favorited
- **WHEN** a script is marked as favorite in the current project
- **THEN** the star button displays a solid filled amber star that remains permanently visible

### Requirement: Seamless top-sorting of favorites
The system SHALL display all favorited scripts at the top of the popover list without intermediate section headers, followed by non-favorited scripts, maintaining alphanumeric order within each group.

#### Scenario: Scripts list containing favorites
- **WHEN** the popover renders a list where one or more scripts are favorited
- **THEN** favorited scripts appear before all non-favorited scripts, with items within each subset sorted alphanumerically by script name

#### Scenario: Scripts list with no favorites
- **WHEN** no scripts in the project are favorited
- **THEN** all scripts are displayed in standard alphanumeric order

### Requirement: Togglable favorite state and project-scoped persistence
The system SHALL toggle a script's favorite status on star click and persist the state in the renderer window's `localStorage` keyed by the active project.

#### Scenario: Toggling an unstarred script to favorite
- **WHEN** the user clicks the star button of an unstarred script
- **THEN** the script name is saved to the project's favorites in `localStorage`, the star becomes filled, and the list immediately re-renders with the script in the top favorites group while retaining the current scroll offset

#### Scenario: Toggling a favorited script to unstarred
- **WHEN** the user clicks the star button of an active favorite script
- **THEN** the script name is removed from the project's favorites in `localStorage`, the star becomes an outline, and the list re-renders into its non-favorite position while retaining the current scroll offset

#### Scenario: Multi-project workspace isolation
- **WHEN** scripts are favorited under project A
- **THEN** project B's scripts list only reflects favorites established for project B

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
