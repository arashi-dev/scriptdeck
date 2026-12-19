## MODIFIED Requirements

### Requirement: Star icon button per script
The system SHALL render a clickable star icon button on each script row in the native Sidecar Web UI and MCP App views before the status indicator and script name.

#### Scenario: Script is not favorited
- **WHEN** a script is not marked as favorite in the current project
- **THEN** the star button displays an outline star with subtle opacity that becomes prominent on hover or focus

#### Scenario: Script is favorited
- **WHEN** a script is marked as favorite in the current project
- **THEN** the star button displays a solid filled amber star that remains permanently visible

### Requirement: Seamless top-sorting of favorites
The system SHALL display all favorited scripts at the top of each project's script list without intermediate section headers, followed by non-favorited scripts, maintaining alphanumeric order within each group.

#### Scenario: Scripts list containing favorites
- **WHEN** the UI renders a project list where one or more scripts are favorited
- **THEN** favorited scripts appear before non-favorited scripts, sorted alphanumerically within each group

#### Scenario: Scripts list with no favorites
- **WHEN** no scripts in the project are favorited
- **THEN** all scripts appear in standard alphanumeric order

### Requirement: Togglable favorite state and project-scoped persistence
The system SHALL toggle a script's favorite status on star click and persist the change through the daemon's project-scoped favorites store rather than relying on Antigravity Hub `localStorage`.

#### Scenario: Toggling an unstarred script to favorite
- **WHEN** the user clicks the star button of an unstarred script
- **THEN** the UI toggles the star to filled, re-orders the script into the top favorites group without resetting scroll position, and persists the update via the daemon API or MCP tool

#### Scenario: Toggling a favorited script to unstarred
- **WHEN** the user clicks the star button of a favorited script
- **THEN** the UI removes the filled star, restores the script to its non-favorite position while preserving scroll position, and persists the update to the daemon

#### Scenario: Multi-project workspace isolation
- **WHEN** scripts are favorited under project A
- **THEN** project B's script list only reflects favorites saved for project B

### Requirement: Star button and prioritized rendering in UI
The Sidecar Web UI and MCP App views SHALL render a clickable star icon on each script row, float favorited scripts to the top alphanumerically, and update optimistically while preserving scroll position.

#### Scenario: Star toggle and immediate re-ordering
- **WHEN** a user clicks the star button of a script in the Sidecar Web UI or MCP App
- **THEN** the star icon toggles immediately, the list moves the script into its sorted group without resetting vertical scroll offset, and the change is persisted to the daemon and broadcast to sibling views

#### Scenario: Offline or restarting daemon fallback
- **WHEN** the daemon is restarting or temporarily unreachable during a star toggle
- **THEN** the UI retains optimistic state in memory and reconciles with the daemon once connectivity resumes
