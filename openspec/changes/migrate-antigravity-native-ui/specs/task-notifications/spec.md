## ADDED Requirements

### Requirement: Native log panel view awareness
The system SHALL track which script's logs are actively viewed via view-state updates reported by the Sidecar Web UI and MCP App log tabs, clearing active status when tabs close or panels lose visibility.

#### Scenario: Script logs actively viewed in native log panel
- **WHEN** a focused, visible Sidecar Web UI or MCP App log tab displays a running script and reports view state via `/api/view-state`
- **THEN** the daemon marks that script as actively viewed

#### Scenario: Script logs not viewed in native panel
- **WHEN** the log tab is closed, another script tab is selected, or the panel loses focus or visibility
- **THEN** the system clears active view tracking so background completion notifications can trigger

## MODIFIED Requirements

### Requirement: Background completion notification
The system SHALL send an OS-native desktop completion notification without CDP browser evaluation when a script finishes outside active log viewing and was not stopped manually.

#### Scenario: Background script completion
- **WHEN** a script finishes or fails while not actively viewed
- **THEN** the daemon sends an OS-native notification (such as a Windows toast) displaying project label, script name, outcome, and execution duration

#### Scenario: Suppressing notification during active viewing
- **WHEN** a script terminates while marked as actively viewed in an open focused native log view
- **THEN** the desktop notification is suppressed

## REMOVED Requirements

### Requirement: Active view awareness
**Reason**: Active view detection tied to the CDP-injected slide-out log drawer in Antigravity's Electron DOM is retired.
**Migration**: Replaced by `Native log panel view awareness` reporting focused tab state via `/api/view-state` from `sidecar-web-ui` and `mcp-app-ui`.
