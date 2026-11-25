# Spec Delta

## MODIFIED Requirements

### Requirement: Compact icon-based script action buttons
The script launcher popover SHALL display compact icon-only buttons within each script item row for script execution (`Play` for non-running scripts, `Stop` for `running` or `needs_interaction` scripts), quick `Restart` (for `running`, `needs_interaction`, or `failed` scripts), `Dismiss` status reset (for finished/failed/stopped scripts), and terminal inspection (`Attach` or `Logs`).

#### Scenario: Stopped script action buttons
- **WHEN** a script row is rendered for an `idle`, `stopped`, `success`, or `failed` script
- **THEN** the action container displays a Play icon button with run action and a Terminal icon button with logs action, plus Restart and Dismiss controls when the status is non-idle

#### Scenario: Running script action buttons
- **WHEN** a script row is rendered for a `running` or `needs_interaction` script
- **THEN** the action container displays a Stop icon button, a Restart icon button, and a Terminal icon button that attaches to the live session

#### Scenario: Tooltip assistance on icon buttons
- **WHEN** the user hovers over an icon button in the script row
- **THEN** an accessible tooltip displays the intended action (e.g. "Run script", "Stop script", "Restart script", "Dismiss status", or "Attach in terminal" / "View logs in terminal")

## ADDED Requirements

### Requirement: Cached instant open and incremental DOM patching
The scripts popover SHALL render immediately from per-project client cache when available, revalidate in the background, and patch DOM elements incrementally on live updates so search input focus, hover state, and scroll offset are preserved while active script timers tick every second.

#### Scenario: Reopening previously loaded project menu
- **WHEN** the user opens the scripts popover for a project already present in the client cache
- **THEN** cached scripts display immediately without a "Loading scripts..." flash while fresh state is reconciled in the background

#### Scenario: Live status update preserves search focus and timers
- **WHEN** a WebSocket status update or 1-second timer tick occurs while the user is filtering scripts in the popover
- **THEN** affected rows update their status dots, timers, and buttons in place without clearing the filter input or resetting scroll position

### Requirement: Quick search filter and keyboard navigation
The scripts popover SHALL provide a filter input focused on open and support keyboard navigation across visible script rows using `ArrowUp`, `ArrowDown`, `Enter`, `Shift+Enter`, and `Escape`.

#### Scenario: Filtering and launching via keyboard
- **WHEN** the user types a filter query and presses `Enter` on a highlighted non-running script
- **THEN** the popover filters matching scripts live and starts the highlighted script

#### Scenario: Attaching or restarting via keyboard
- **WHEN** a `running` or `needs_interaction` script is highlighted and the user presses `Enter` or `Shift+Enter`
- **THEN** `Enter` opens/focuses its attached terminal and `Shift+Enter` restarts the script

### Requirement: Inline prompt preview and quick stdin reply
When a script status is `needs_interaction`, the popover row SHALL display an amber status indicator, the detected prompt line, and an inline stdin reply bar (including quick `Yes`/`No` controls for confirmation prompts).

#### Scenario: Replying to an interactive confirmation prompt from the popover
- **WHEN** a script enters `needs_interaction` with a confirmation prompt and the user clicks a quick reply chip or submits text
- **THEN** the input is delivered to the script's stdin via the daemon and the status returns to `running`

### Requirement: Header Stop All and per-script runner indicator
The popover header SHALL expose a "Stop All" action whenever one or more scripts in the project are running or awaiting interaction, and rows SHALL display a runner badge when a project mixes multiple script ecosystems.

#### Scenario: Stopping all project scripts from popover header
- **WHEN** two scripts are running in the active project and the user clicks "Stop All"
- **THEN** both running scripts in that project are terminated cleanly and row statuses update immediately
