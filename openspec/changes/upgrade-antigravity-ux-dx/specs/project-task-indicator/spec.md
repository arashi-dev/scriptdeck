# Spec Delta

## MODIFIED Requirements

### Requirement: Project icon corner task badge display
The system SHALL display an indicator badge at the bottom-right corner of each project's folder icon in the sidebar whenever the project has one or more `running`, `needs_interaction`, or `failed` tasks (`runningCount + failedCount > 0`). When zero tasks are running, awaiting interaction, or failed for a project, the system SHALL hide the indicator badge.

#### Scenario: Badge displayed with active task count
- **WHEN** one or more tasks start executing for a project
- **THEN** an indicator badge appears in the bottom-right corner of the project folder icon showing the numeric count of active and failed tasks

#### Scenario: Badge remains visible when a task fails
- **WHEN** a running task exits with a failure status (`failed`) and zero other tasks remain running
- **THEN** the indicator badge stays visible in destructive red showing the failed task count until the script is re-run or its failure status is dismissed

#### Scenario: Badge hidden when no tasks are running
- **WHEN** all tasks for a project are `idle`, `success`, `stopped`, or dismissed
- **THEN** the indicator badge on that project folder icon is hidden from the sidebar view

### Requirement: Hover status breakdown popover
The system SHALL display an interactive status popover when the user hovers over an active or failed project task indicator badge, summarizing counts, listing the affected script names and statuses, refreshing live if statuses change while hovered, and providing quick per-script actions (Stop, Restart/Retry, Attach Terminal, Dismiss).

#### Scenario: Hovering indicator opens status popover
- **WHEN** the user hovers the cursor over a project task indicator badge
- **THEN** a popover appears displaying the breakdown counts alongside individual active, interaction-needed, and failed script entries with quick action controls

#### Scenario: Live update while hovering status popover
- **WHEN** a script transitions status while the hover status popover is open for that project
- **THEN** the popover content updates immediately without requiring the user to move the cursor away and re-hover

#### Scenario: Moving cursor away closes status popover
- **WHEN** the cursor leaves the badge and the popover element
- **THEN** the status popover disappears cleanly from the screen

## ADDED Requirements

### Requirement: Canonical cross-client project matching
The system SHALL match incoming task status events and initial state snapshots against sidebar project headers using canonical disk directories and project alias labels so scripts launched via the UI, CLI, or MCP update the corresponding project badge immediately.

#### Scenario: Script started via CLI or MCP updates sidebar badge
- **WHEN** a script is started or fails via the CLI or MCP server passing the project's filesystem path
- **THEN** the Antigravity UI resolves the canonical project metadata to the matching sidebar project label and immediately updates its folder badge

### Requirement: Clickable folder badge popover trigger
Clicking a project's corner task indicator badge SHALL toggle that project's scripts popover anchored to the project row without triggering sidebar folder expand or collapse navigation.

#### Scenario: Clicking red failed badge opens project scripts menu
- **WHEN** the user clicks a project's corner task indicator badge
- **THEN** event propagation to the project header row is stopped and the scripts launcher popover opens for that project

### Requirement: WebSocket initial and reconnect state sync
Upon WebSocket connection or reconnection, the system SHALL synchronize all active and failed task statuses across all projects so sidebar badges stay consistent with the core daemon.

#### Scenario: Reconnecting after daemon restart or missed events
- **WHEN** the UI WebSocket connects or reconnects to the daemon
- **THEN** the UI receives the current project and status snapshot, adding missing active/failed badges and clearing stale badges for scripts that finished while disconnected
