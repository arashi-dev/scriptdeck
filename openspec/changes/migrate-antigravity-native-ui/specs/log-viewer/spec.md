## MODIFIED Requirements

### Requirement: Native side panel log tab integration
The system SHALL display script logs as selectable tabs within the ScriptDeck Sidecar Web UI auxiliary pane and MCP App log viewer instead of an injected CDP overlay or Electron React-fiber terminal hook.

#### Scenario: User opens logs for a script
- **WHEN** the user clicks the Logs button for a script in the Sidecar Web UI or MCP App
- **THEN** a log tab for that script becomes active showing historical and live streamed output

#### Scenario: User opens logs when tab is already open
- **WHEN** the user clicks Logs for a script whose tab is already open in the viewer
- **THEN** the existing tab is brought to focus without duplicating the tab

### Requirement: Multi-tab concurrent log inspection
The native UI log viewer SHALL support multiple open script log tabs concurrently with individual status indicators, interactive stdin submission while running, and close buttons.

#### Scenario: Multiple scripts have open log tabs
- **WHEN** the user opens logs for multiple distinct scripts
- **THEN** each script displays its own tab with a live status indicator reflecting process execution state

#### Scenario: User switches between tabs
- **WHEN** the user clicks an inactive script log tab
- **THEN** the tab becomes active, its formatted output and stdin input bar are shown, and the active viewed script updates cleanly

#### Scenario: User closes a log tab
- **WHEN** the user clicks the close button on a script log tab
- **THEN** the tab is removed from the viewer while any background script process continues running undisturbed

## REMOVED Requirements

### Requirement: Integrated terminal script execution and attach
**Reason**: Spawning and typing `scriptdeck attach` into Antigravity's integrated terminal relied on React-fiber traversal (`commandsService.executeCommand('openNewTerminalTab')`) inside a CDP-injected Hub bundle, which is retired with CDP removal.
**Migration**: Inspect live running output and submit stdin directly inside the Sidecar Web UI or MCP App log panel, or run `scriptdeck attach <script>` manually in an integrated terminal.

### Requirement: Integrated terminal historical log retrieval
**Reason**: Automatic `openNewTerminalTab` invocation for `scriptdeck logs` depended on CDP Hub DOM injection.
**Migration**: View historical and trailing logs in the Sidecar Web UI / MCP App log panel or run `scriptdeck logs <script>` in a terminal.

### Requirement: Integrated terminal session re-use and focus
**Reason**: Tracking internal `terminalService.focusHandlers` depended on CDP-injected React-fiber access in the Electron Hub window.
**Migration**: Reuse and focus per-script tabs inside the native Sidecar Web UI and MCP App log viewers.
