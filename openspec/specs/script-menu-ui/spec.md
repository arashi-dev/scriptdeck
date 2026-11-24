# script-menu-ui Specification

## Purpose
Provides a native Antigravity-themed script execution popover and slide-out log drawer that seamlessly adapts to the active desktop theme and preserves user scroll position across refreshes and interactions.

## Requirements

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

### Requirement: Per-project scroll position memory
The scripts popover SHALL remember the last recorded scroll position for each workspace project during the application session.

#### Scenario: Reopening project popover restores position
- **WHEN** the user scrolls down a project's script list, closes the popover, and subsequently reopens the popover for that same project
- **THEN** the popover restores the previously recorded vertical scroll offset for that project

#### Scenario: Switching between projects maintains independent positions
- **WHEN** the user scrolls project A to offset 200px and opens project B
- **THEN** project B starts at its own recorded scroll position (or 0 if unvisited), and returning to project A restores 200px

### Requirement: Antigravity native theme token integration
The scripts launcher popover and log drawer SHALL inherit Antigravity 2.0's native CSS design tokens and automatically adapt between light and dark themes.

#### Scenario: Dark theme appearance
- **WHEN** Antigravity is operating in dark mode (body has `theme-dark` or `dark`)
- **THEN** the popover uses Antigravity dark theme variables `--agy-bg`, `--agy-border`, `--agy-text-main`, and `--agy-text-muted`

#### Scenario: Light theme appearance
- **WHEN** Antigravity is operating in light mode
- **THEN** the popover automatically reflects light theme values for `--agy-bg`, `--agy-border`, and text colors without hardcoded dark backgrounds

### Requirement: Native glassmorphic elevation styling
The scripts launcher popover SHALL use Antigravity's native backdrop blur, specular highlight, and elevation box shadow.

#### Scenario: Popover elevation rendering
- **WHEN** the scripts popover is displayed
- **THEN** it renders with `backdrop-filter: blur(28px) saturate(190%)` and `box-shadow: var(--agy-specular), var(--agy-shadow)`

### Requirement: Viewport collision detection and auto-flip
The scripts launcher popover SHALL automatically detect vertical viewport headroom and open upward above the trigger button when available space below the button is insufficient.

#### Scenario: Upward flip when bottom space is constrained
- **WHEN** the user opens the scripts menu for a project whose trigger button has less than 320px of available space below it and more headroom above
- **THEN** the popover renders above the trigger button with its bottom edge aligned above the trigger

#### Scenario: Downward placement when bottom space is sufficient
- **WHEN** the user opens the scripts menu for a project whose trigger button has 320px or more space below it
- **THEN** the popover renders below the trigger button with its top edge aligned below the trigger

### Requirement: Viewport height clamping and flex scrolling
The scripts launcher popover SHALL dynamically constrain its maximum height to the available vertical headroom in the chosen placement direction and allow the script list to scroll cleanly within that boundary.

#### Scenario: Popover height constrained in upward flip
- **WHEN** the popover opens upward in a constrained vertical viewport
- **THEN** its maximum height is clamped to available space above the button, ensuring the top edge never extends beyond the viewport boundary

#### Scenario: Popover height constrained in downward placement
- **WHEN** the popover opens downward with limited vertical space
- **THEN** its maximum height is clamped to available space below the button and the script items list enables vertical scrolling

### Requirement: Stable anchor position during content loading
The scripts launcher popover SHALL maintain its relative anchor alignment to the trigger button without layout shift or jump when transitioning from loading to displaying scripts.

#### Scenario: Upward growth from anchor during script loading
- **WHEN** the popover opens upward in the initial loading state and subsequently renders the loaded script items
- **THEN** the popover expands upward from the anchor button while keeping its bottom alignment fixed directly above the button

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
