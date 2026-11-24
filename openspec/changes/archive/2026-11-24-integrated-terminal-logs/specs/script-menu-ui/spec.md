# Spec Delta

## ADDED Requirements

### Requirement: Compact icon-based script action buttons
The script launcher popover SHALL display compact icon-only buttons for script execution (Play / Stop) and terminal inspection (Debug / Terminal) within each script item row.

#### Scenario: Stopped script action buttons
- **WHEN** a script row is rendered for an idle, stopped, successful, or failed script
- **THEN** the action container displays a Play (▶) icon button with run action and a Debug/Terminal icon button with logs/attach action

#### Scenario: Running script action buttons
- **WHEN** a script row is rendered for a running script
- **THEN** the action container displays a Stop (⏹) icon button with stop action and a Debug/Terminal icon button with logs/attach action

#### Scenario: Tooltip assistance on icon buttons
- **WHEN** the user hovers over an icon button in the script row
- **THEN** an accessible tooltip displays the intended action (e.g. "Run script", "Stop script", or "View logs / Attach in terminal")

## MODIFIED Requirements

### Requirement: Scroll position persistence during popover updates
The scripts popover SHALL preserve the vertical scroll position of the script list across manual refreshes, script execution toggles, and live WebSocket status events.

#### Scenario: Manual refresh retains scroll offset
- **WHEN** the user has scrolled down the scripts list in the popover and clicks the refresh button
- **THEN** the script list reloads and restores the scroll container's previous vertical scroll position without resetting to top

#### Scenario: Script execution state change retains scroll offset
- **WHEN** the user clicks the Play, Stop, or Debug/Terminal icon button on an item in a scrolled script list
- **THEN** the script status updates while the scroll container maintains its exact vertical scroll position

#### Scenario: WebSocket status update retains scroll offset
- **WHEN** a background WebSocket status tick arrives while the user is viewing a scrolled script list
- **THEN** the running duration and status indicators update without resetting the list scroll position
