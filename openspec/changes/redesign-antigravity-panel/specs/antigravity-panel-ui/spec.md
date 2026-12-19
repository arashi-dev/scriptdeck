# Spec Delta

## Purpose

Defines the redesigned Antigravity Aux Pane ScriptDeck panel delivering seamless native host theming, compact workspace and cross-project navigation, zero-jank live updates, inline interactive prompt replies, a resizable multi-tab log console, keyboard control, and parity across Sidecar Web UI and MCP App surfaces.

## ADDED Requirements

### Requirement: Seamless native Antigravity theming and iconography
The panel SHALL visually blend into the Antigravity Aux Pane by binding its semantic styles to the host's full theme variable set (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`) with live light, dark, and custom theme adaptation, flat hairline-divided surfaces, uniform inline stroke SVG icons, and the ScriptDeck brand mark.

#### Scenario: Host theme variables applied dynamically
- **WHEN** the host provides or updates theme mode and CSS color/font variables at runtime
- **THEN** the panel updates its surfaces, text hierarchy, semantic status colors, borders, and focus rings immediately without reloading or retaining mismatched fallback colors

#### Scenario: Uniform SVG icon rendering
- **WHEN** script rows, header controls, dropdown entries, or log drawer actions are rendered
- **THEN** all action and status icons render as consistent inline SVG icons rather than raw Unicode symbol glyphs, with accessible labels and tooltips

#### Scenario: Sidecar theme fallback neutrality
- **WHEN** the panel renders inside the Sidecar Web UI without injected SEP-1865 CSS variables
- **THEN** the panel chains fallbacks through `--agy-*` variables and neutral light/dark defaults matching Antigravity's Aux Pane chrome without heavy card shadows or external stylesheet dependencies

### Requirement: Compact pinned workspace dropdown
The panel SHALL consolidate workspace selection and script filtering into a single toolbar row where the workspace switcher opens a vertical dropdown listing workspaces with the pinned current workspace anchored at index 0, live status counts, ecosystem labels, and an attention indicator on the trigger when another workspace has running, prompting, or failed scripts.

#### Scenario: Pinned workspace anchored at top of dropdown
- **WHEN** a current workspace has been resolved and pinned for the session and the user opens the workspace dropdown
- **THEN** the pinned workspace appears first with a pin marker, while selecting another workspace switches the active script list without changing the pinned workspace

#### Scenario: Dropdown search for many workspaces
- **WHEN** more than 4 workspaces are available and the user opens the workspace dropdown
- **THEN** a workspace search input is shown and filters the workspace list by name or directory path as the user types

#### Scenario: Attention dot for background workspace issues
- **WHEN** a workspace other than the currently selected workspace has a task in `needs_interaction` or `failed` state
- **THEN** the workspace dropdown trigger displays a prioritized status indicator dot reflecting the highest-severity background state (`failed` over `needs_interaction`)

### Requirement: Interactive global active tasks popover
The header global status pill SHALL open a cross-workspace popover listing all currently running, `needs_interaction`, and failed scripts across every discovered workspace, with direct actions to view logs, stop, restart, reset, or jump to that script's workspace.

#### Scenario: Inspect and act on a task in another workspace
- **WHEN** a user viewing workspace A clicks the header status pill while workspace B has a running or failed script
- **THEN** the popover displays workspace B's script with its status, elapsed duration or exit code, and working actions (Logs, Stop/Restart or Reset, and workspace jump)

#### Scenario: Popover closes cleanly on escape or outside click
- **WHEN** the global active tasks popover or workspace dropdown is open and the user presses Escape or clicks outside
- **THEN** the popover closes without modifying the active script list or open log tabs

### Requirement: Zero-jank incremental updates and optimistic action feedback
The panel SHALL update running durations, script statuses, and streaming logs incrementally without replacing active inputs, resetting scroll offsets, or destroying button hover/focus state, and SHALL show pending disabled feedback while script control requests are in flight.

#### Scenario: Duration tick preserves hover and focus
- **WHEN** one or more scripts are running and the live elapsed-duration timer ticks
- **THEN** only the duration display elements update in place without rebuilding script row DOM nodes or losing focus/hover on action buttons

#### Scenario: Live status update preserves stdin draft and focus
- **WHEN** the user is focused on and typing into the log drawer stdin input and a status or duration event arrives
- **THEN** the stdin input retains focus, cursor state, and draft text uninterrupted

#### Scenario: Pending action prevents double-submit
- **WHEN** the user clicks Run, Stop, Restart, Clear, or Reset on a script
- **THEN** that script's triggered action enters a disabled pending state with visual feedback until the request resolves or fails

### Requirement: Inline prompt response with Yes/No quick actions
When a script is in `needs_interaction` state and exposes a prompt message, the panel SHALL render an inline amber interaction card directly inside that script row with the prompt text, an inline text input to send a reply, and one-click `Yes` and `No` buttons when the prompt matches a binary confirmation pattern (`[y/n]`, `[Y/n]`, `[y/N]`, or `(y/n)`).

#### Scenario: Binary confirmation prompt renders Yes and No buttons
- **WHEN** a running script transitions to `needs_interaction` with prompt text containing `[y/N]` (or `[y/n]`, `[Y/n]`, `(y/n)`)
- **THEN** the script row displays the prompt text along with `Yes` and `No` buttons that send `y\n` and `n\n` respectively, plus an inline reply input

#### Scenario: Free-form prompt renders reply input without Yes/No buttons
- **WHEN** a running script transitions to `needs_interaction` with prompt text that does not match a binary confirmation pattern
- **THEN** the script row displays the prompt text and an inline stdin reply input with a Send button, without displaying `Yes`/`No` quick-reply buttons

### Requirement: Script metadata, exit codes, and clear/reset controls
Each script row SHALL display its status dot, name, runner badge, favorite toggle, command preview, optional description subtitle, exposed endpoint pills, duration or exit code for non-zero/completed runs, and accessible controls to reset non-running task statuses and clear script logs.

#### Scenario: Failed script displays exit code and reset button
- **WHEN** a script has failed with a non-zero exit code (such as `exitCode: 101`)
- **THEN** the row displays the exit code badge (`exit 101`) and a Reset action button that resets the script status back to `idle`

#### Scenario: Clear logs action empties tab and backend history
- **WHEN** the user activates the Clear logs action in the log console toolbar
- **THEN** the panel clears the script's buffered logs on the daemon and empties the open log tab output immediately

### Requirement: Resizable multi-tab log console with search, wrap, and follow-lock
When one or more log tabs are open, the panel SHALL render a stacked split log console occupying a resizable portion of the panel height with a pointer drag handle, Collapse and Maximize toggles, in-log text search/filter, line-wrap toggle, copy-logs button, and automatic scroll-following that pauses when the user scrolls up and displays a Jump to latest button.

#### Scenario: Scripts occupy full panel height when no log tab is open
- **WHEN** zero log tabs are open
- **THEN** the log drawer and drag handle are hidden and the script list uses the full vertical height of the main content area

#### Scenario: Resizing and maximizing the log drawer
- **WHEN** the user drags the split handle between Scripts and Logs or clicks Maximize/Collapse
- **THEN** the drawer height adjusts smoothly within safe minimum bounds (persisted via `localStorage` when available and kept in memory when storage is unavailable)

#### Scenario: Auto-scroll pauses on upward scroll and resumes via Jump to latest
- **WHEN** a user viewing streaming logs scrolls up away from the bottom and new log chunks arrive
- **THEN** new lines append without forcing `scrollTop` back down, and a `Jump to latest` button appears that scrolls to the bottom and re-enables auto-follow

#### Scenario: Filtering and wrapping log lines
- **WHEN** the user enters a search query in the log filter input or toggles line wrap
- **THEN** only matching log lines are displayed (preserving ANSI styling on visible lines) and line wrapping toggles between wrapped and horizontal-scroll modes

### Requirement: Keyboard-first panel navigation
The panel SHALL support keyboard shortcuts for navigating and controlling scripts inside the Aux Pane without interfering with active text input typing.

#### Scenario: Focus search and navigate script rows
- **WHEN** the user presses `/` or `Ctrl/Cmd+K` outside a text input, or presses `ArrowDown`/`ArrowUp` while navigating the script list
- **THEN** `/` or `Ctrl/Cmd+K` focuses the script filter input, and `ArrowDown`/`ArrowUp` moves the visible active-row selection highlight across filtered script rows

#### Scenario: Execute or restart selected script via keyboard
- **WHEN** a script row is selected and the user presses `Enter` or `Shift+Enter`
- **THEN** `Enter` runs an idle/stopped/failed script or opens/focuses logs for an active script, and `Shift+Enter` restarts the script

#### Scenario: Escape unwinds overlays in priority order
- **WHEN** the user presses `Escape`
- **THEN** it closes any open dropdown/popover first, otherwise clears the active filter input, otherwise exits maximized log mode

### Requirement: Sidecar Web UI and MCP App feature and URL-preview parity
Both the Sidecar Web UI and MCP App surfaces SHALL expose equivalent script control actions (including Clear logs and Reset status) and exposed endpoint opening, with the MCP App preferring native in-pane browser preview when supported by Antigravity.

#### Scenario: MCP App clears logs and resets script via app-only tools
- **WHEN** the user triggers Clear logs or Reset status inside the MCP App panel
- **THEN** the panel invokes the app-scoped MCP tools `scriptdeck_clear_logs` and `scriptdeck_reset_script` against the daemon and updates the UI state

#### Scenario: Clicking an exposed HTTP endpoint pill
- **WHEN** the user clicks an exposed `http://` or `https://` endpoint pill on a running script row
- **THEN** the MCP App attempts to open the URL in Antigravity's native side-pane browser preview and falls back to opening externally if unavailable, while the Sidecar Web UI opens the URL via `openUrl` without navigating away from the panel
