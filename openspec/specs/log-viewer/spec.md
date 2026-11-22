# log-viewer Specification

## Purpose
Provides dual-surface log inspection through an in-window slide-out drawer and a dedicated Auxiliary Pane sidecar web UI.

## Requirements

### Requirement: Slide-out log drawer
The system SHALL display an in-window slide-out drawer rendering streaming stdout and stderr logs when the user clicks the logs button.

#### Scenario: User opens logs for a script
- **WHEN** the user clicks the logs button next to a script in the menu
- **THEN** the slide-out drawer opens showing the historical and live streaming terminal output for that script

### Requirement: ANSI color formatting and auto-scroll
The system SHALL parse ANSI terminal escape sequences and automatically scroll to the newest output lines unless paused by user interaction.

#### Scenario: Script outputs colored compiler messages
- **WHEN** output contains ANSI escape sequences
- **THEN** the viewer renders formatted colored spans matching the terminal styling

#### Scenario: Auto-scroll control
- **WHEN** new logs arrive while auto-scroll is enabled
- **THEN** the view automatically scrolls to the bottom

### Requirement: Auxiliary Pane web UI view
The system SHALL expose an Auxiliary Pane web UI registered through the sidecar view entrypoint.

#### Scenario: User navigates to Script Logs in Aux Pane
- **WHEN** the user opens the Script Logs view in Antigravity's Auxiliary Pane
- **THEN** the system renders a persistent multi-script log viewer tab side-by-side with chat

### Requirement: Native side panel log tab integration
The system SHALL display script logs as dedicated tabs within Antigravity's auxiliary side panel tab strip instead of a modal or slide-out drawer.

#### Scenario: User opens logs for a script
- **WHEN** the user clicks the "Logs" button for a script in the menu
- **THEN** the auxiliary side panel opens if collapsed, and a dedicated tab labeled `⚡ <script-name>` appears in the side panel tab strip and becomes active

#### Scenario: User opens logs when tab is already open
- **WHEN** the user clicks "Logs" for a script whose tab is already present in the side panel
- **THEN** the existing tab is brought to focus and its log view is displayed without duplicating the tab

### Requirement: Multi-tab concurrent log inspection
The system SHALL support multiple open script log tabs concurrently alongside native side panel items, with individual status indicators and close buttons.

#### Scenario: Multiple scripts have open log tabs
- **WHEN** the user opens logs for multiple distinct scripts
- **THEN** each script displays its own tab in the tab strip with a live status dot reflecting process execution state

#### Scenario: User switches between tabs
- **WHEN** the user clicks an inactive script log tab in the strip
- **THEN** the tab becomes active, its terminal logs and input bar are shown, and other tabs are deactivated

#### Scenario: User closes a log tab
- **WHEN** the user clicks the close icon `✕` on a script log tab
- **THEN** the tab is removed from the tab strip and the UI view is closed, while the background script process continues running undisturbed

### Requirement: Non-destructive panel overlay
The system SHALL mount the log view in a dedicated overlay host within the side panel body without unmounting or altering native side panel DOM content.

#### Scenario: Switching between native panel and script log tab
- **WHEN** the user clicks a native tab (such as a terminal, diff, or file) while a script log tab is open
- **THEN** the log overlay container is hidden, the native tab content is restored intact with preserved state, and the script tab is styled as inactive

#### Scenario: Returning to a script log tab from a native tab
- **WHEN** the user clicks the script log tab after viewing a native tab
- **THEN** the log overlay container is unhidden and displays the latest script logs without reloading native DOM elements

### Requirement: Interactive process stdin input bar
The system SHALL provide a docked terminal input bar at the bottom of the log viewer allowing users to submit text and confirmation choices to the running process's stdin stream.

#### Scenario: User submits confirmation via action button
- **WHEN** a running script prompts for confirmation and the user clicks the `[y]` or `[n]` action button
- **THEN** the selected character followed by a newline is immediately piped to the process's standard input stream

#### Scenario: User submits custom text input
- **WHEN** the user enters text in the prompt input field and presses Enter or clicks Send
- **THEN** the text followed by a newline is transmitted to the running process's standard input stream and the input field is cleared

#### Scenario: Process is not running
- **WHEN** a script process has exited or has not started
- **THEN** the stdin prompt bar and action buttons are disabled to prevent writing to a closed input pipe

### Requirement: Stdin command echoing in log viewer
The system SHALL echo submitted stdin inputs directly into the script log view with distinct visual styling.

#### Scenario: Input sent to process
- **WHEN** input is successfully dispatched to the running process's stdin
- **THEN** an echoed line formatted with a prompt prefix (e.g. `❯ <input>`) is appended to the terminal log stream in a distinct accent color

### Requirement: Backend bidirectional stdin communication
The system SHALL expose REST and WebSocket interfaces to receive stdin input and write to the child process's standard input pipe.

#### Scenario: WebSocket input message received
- **WHEN** a client sends a WebSocket message of type `input` with `scriptName`, `project`, and `data`
- **THEN** the server writes the payload to the running child process's stdin pipe

#### Scenario: REST input request received
- **WHEN** a client sends a `POST /api/scripts/:name/input` request with JSON body `{ input, project }`
- **THEN** the server writes the input to the child process's stdin and returns HTTP 200 with `{ success: true }`
