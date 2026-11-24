# Spec Delta

## ADDED Requirements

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

## REMOVED Requirements

### Requirement: Slide-out log drawer
**Reason**: Replaced by Antigravity's native integrated terminal, eliminating custom drawers and custom UI wrappers.
**Migration**: Use the integrated terminal debug/terminal icon button on the script row.

### Requirement: Auxiliary Pane web UI view
**Reason**: Replaced by Antigravity's native integrated terminal tabs.
**Migration**: Access script logs directly in the integrated terminal tab.

### Requirement: ANSI color formatting and auto-scroll
**Reason**: ANSI color formatting, 24-bit truecolor, font rendering, and terminal scrolling are handled natively by Antigravity's integrated terminal shell.
**Migration**: Native terminal handles all ANSI rendering automatically.

### Requirement: Non-destructive panel overlay
**Reason**: Custom `#agy-sidepanel-logs-host` overlay DOM is completely removed, eliminating overlay mounting overhead and preventing DOM collisions with native Antigravity views.
**Migration**: Terminal views live natively as first-class Antigravity terminal tabs.

### Requirement: Interactive process stdin input bar
**Reason**: Stdin inputs, confirmation keys (`y`/`n`), and keystrokes are submitted directly through the native integrated terminal's PTY session.
**Migration**: Type directly into the integrated terminal attached to the running script.

### Requirement: Stdin command echoing in log viewer
**Reason**: Terminal shells and PTY drivers natively echo keystrokes and inputs directly into the terminal buffer.
**Migration**: Native terminal provides authentic command echoing.
