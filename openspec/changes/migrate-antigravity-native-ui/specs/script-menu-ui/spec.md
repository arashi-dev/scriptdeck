## ADDED Requirements

### Requirement: Script list scroll persistence in native views
The ScriptDeck Sidecar Web UI and MCP App views SHALL preserve the vertical scroll offset of the script list across manual refreshes, execution state changes, and live status events.

#### Scenario: Manual refresh retains scroll offset in native view
- **WHEN** the user scrolls the script list and clicks Refresh
- **THEN** the reloaded list restores the previous vertical scroll position without jumping to top

#### Scenario: Script execution and live updates retain scroll offset
- **WHEN** the user starts/stops a script or a live SSE/tool status tick updates durations
- **THEN** script rows update in place while preserving the current scroll offset

### Requirement: Workspace scroll offset memory
The native ScriptDeck UI SHALL remember the last vertical scroll offset for each project workspace during the active panel session.

#### Scenario: Switching workspaces preserves independent scroll offsets
- **WHEN** the user scrolls project A to offset 200px, switches to project B, and switches back to project A
- **THEN** project B displays its own stored offset (or 0 if unvisited) and project A restores 200px

### Requirement: Bounded panel height clamping and flex scrolling
The Sidecar Web UI and MCP App views SHALL size cleanly within the Antigravity auxiliary pane or global container bounds so headers remain pinned while script and log regions scroll independently.

#### Scenario: Resized auxiliary pane clamps scroll container height
- **WHEN** Antigravity resizes the auxiliary pane or global view to a compact height
- **THEN** the root container stays within viewport bounds and script/log lists scroll smoothly without clipping controls

## MODIFIED Requirements

### Requirement: Antigravity native theme token integration
The Sidecar Web UI and MCP App UI SHALL inherit Antigravity's native light and dark theme tokens and update automatically when host theme context changes.

#### Scenario: Dark theme appearance
- **WHEN** Antigravity operates in dark mode or sends a dark host context
- **THEN** the UI applies Antigravity dark surface, border, and text color tokens without hardcoded light backgrounds

#### Scenario: Light theme appearance
- **WHEN** Antigravity operates in light mode or sends a light host context
- **THEN** the UI reflects light theme colors automatically across controls and log surfaces

### Requirement: Compact icon-based script action buttons
The native ScriptDeck UI script rows SHALL display compact icon-only action buttons with clear tooltips for execution control and log inspection.

#### Scenario: Stopped script action buttons
- **WHEN** a script row is rendered for an idle, stopped, successful, or failed script
- **THEN** the row displays a Run (▶) button and a View Logs button

#### Scenario: Running script action buttons
- **WHEN** a script row is rendered for a running or waiting-interaction script
- **THEN** the row displays Stop (⏹), Restart, and View Logs action buttons

#### Scenario: Tooltip assistance on icon buttons
- **WHEN** the user hovers over or focuses an action button in the script row
- **THEN** an accessible tooltip and `aria-label` describe the action

## REMOVED Requirements

### Requirement: Scroll position persistence during popover updates
**Reason**: The CDP-injected DOM popover anchored in Antigravity's Electron window is retired cleanly.
**Migration**: Scroll preservation now lives in `Script list scroll persistence in native views` across `sidecar-web-ui` and `mcp-app-ui`.

### Requirement: Per-project scroll position memory
**Reason**: Project-keyed scroll memory for the CDP DOM popover is retired alongside `ui-bundle.js`.
**Migration**: Per-project scroll memory is provided by `Workspace scroll offset memory` inside `sidecar-web-ui` and `mcp-app-ui`.

### Requirement: Native glassmorphic elevation styling
**Reason**: Floating Hub DOM popover chrome is retired along with CDP DOM injection; Antigravity hosts the native UI inside `plugin://` auxiliary panes and `agy-mcp-app://` frames with native panel framing.
**Migration**: Render flat pane-native surfaces inside `sidecar-web-ui` and `mcp-app-ui` respecting Antigravity host theme variables and `prefersBorder` metadata.

### Requirement: Viewport collision detection and auto-flip
**Reason**: Anchor-based upward/downward DOM popover flipping is no longer needed once floating trigger-button popovers are removed.
**Migration**: Use native scrollable pane layouts within `sidecar-web-ui` and `mcp-app-ui`.

### Requirement: Viewport height clamping and flex scrolling
**Reason**: Upward/downward popover viewport clamping scenarios applied strictly to the CDP-injected floating popover anchored beneath sidebar rows.
**Migration**: Replaced by `Bounded panel height clamping and flex scrolling` for Antigravity side-pane and global view containers.

### Requirement: Stable anchor position during content loading
**Reason**: Bottom-edge anchor stability during async load only existed for upward-flipped floating popovers in the Hub DOM.
**Migration**: Render stable skeleton/loading states directly inside the pane or global view container.
