# log-viewer Specification

## Purpose
Provides dual-surface log inspection through an in-window slide-out drawer and a dedicated Auxiliary Pane sidecar web UI.

## Requirements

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

### Requirement: Backend bidirectional stdin communication
The system SHALL expose REST and WebSocket interfaces to receive stdin input and write to the child process's standard input pipe.

#### Scenario: WebSocket input message received
- **WHEN** a client sends a WebSocket message of type `input` with `scriptName`, `project`, and `data`
- **THEN** the server writes the payload to the running child process's stdin pipe

#### Scenario: REST input request received
- **WHEN** a client sends a `POST /api/scripts/:name/input` request with JSON body `{ input, project }`
- **THEN** the server writes the input to the child process's stdin and returns HTTP 200 with `{ success: true }`

### Requirement: Integrated terminal script execution and attach
The system SHALL open Antigravity's native integrated terminal tab and automatically execute `scriptdeck attach <script>` when the user triggers terminal inspection for a running script.

#### Scenario: User inspects running script logs
- **WHEN** the user clicks the debug/terminal icon button for a script whose status is `running`
- **THEN** an integrated terminal tab is opened in Antigravity and `scriptdeck attach <script>` is executed to connect an interactive PTY session

### Requirement: Integrated terminal historical log retrieval
The system SHALL open Antigravity's native integrated terminal tab and automatically execute `scriptdeck logs <script>` when the user triggers terminal inspection for a script that is not running.

#### Scenario: User inspects stopped or idle script logs
- **WHEN** the user clicks the debug/terminal icon button for a script whose status is `idle`, `success`, `failed`, or `stopped`
- **THEN** an integrated terminal tab is opened in Antigravity and `scriptdeck logs <script>` is executed to display historical output logs in the terminal scrollback without re-running the script

### Requirement: Integrated terminal session re-use and focus
The system SHALL track open terminal session IDs associated with each script and focus an existing active terminal tab rather than spawning a duplicate tab when the user re-triggers terminal inspection for that script.

#### Scenario: Re-inspecting a script with an active open terminal
- **WHEN** the user clicks the debug/terminal icon button for a script that already has an open terminal tab in Antigravity
- **THEN** the existing terminal tab is brought into focus and no duplicate terminal tab is spawned

#### Scenario: Inspecting a script whose previous terminal tab was closed
- **WHEN** the user clicks the debug/terminal icon button for a script whose previously opened terminal tab was closed by the user
- **THEN** the system detects that the previous terminal process no longer exists and spawns a new terminal tab
