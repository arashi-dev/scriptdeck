# Spec Delta

## Purpose

Provides a native Antigravity-themed script execution popover and slide-out log drawer that seamlessly adapts to the active desktop theme and preserves user scroll position across refreshes and interactions.

## ADDED Requirements

### Requirement: Scroll position persistence during popover updates
The scripts popover SHALL preserve the vertical scroll position of the script list across manual refreshes, script execution toggles, and live WebSocket status events.

#### Scenario: Manual refresh retains scroll offset
- **WHEN** the user has scrolled down the scripts list in the popover and clicks the refresh button
- **THEN** the script list reloads and restores the scroll container's previous vertical scroll position without resetting to top

#### Scenario: Script execution state change retains scroll offset
- **WHEN** the user clicks "Run" or "Stop" on an item in a scrolled script list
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
