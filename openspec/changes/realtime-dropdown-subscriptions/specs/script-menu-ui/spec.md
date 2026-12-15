## REMOVED Requirements

### Requirement: Scroll position persistence during popover updates
**Reason**: The manual header refresh button and its `Manual refresh retains scroll offset` scenario are removed in favor of automatic real-time WebSocket reconciliation.
**Migration**: Covered by `Scroll position persistence during live popover updates`.

## ADDED Requirements

### Requirement: Scroll position persistence during live popover updates
The scripts popover SHALL preserve the vertical scroll position of the script list across automatic real-time updates, script execution toggles, and live WebSocket status events.

#### Scenario: Live manifest or config update retains scroll offset
- **WHEN** the user has scrolled down the scripts list in the popover and a background script manifest, configuration, favorite, or sync update arrives
- **THEN** the script list reconciles in place and restores the scroll container's previous vertical scroll position without resetting to top

#### Scenario: Script execution state change retains scroll offset
- **WHEN** the user clicks the Play, Stop, or Debug/Terminal icon button on an item in a scrolled script list
- **THEN** the script status updates while the scroll container maintains its exact vertical scroll position

#### Scenario: WebSocket status update retains scroll offset
- **WHEN** a background WebSocket status tick arrives while the user is viewing a scrolled script list
- **THEN** the running duration and status indicators update without resetting the list scroll position

### Requirement: Real-time dropdown without manual refresh or retry controls
The scripts popover SHALL subscribe to live daemon updates automatically and SHALL NOT render a manual header refresh button or an error-state manual retry button.

#### Scenario: Popover header omits refresh button
- **WHEN** the scripts popover renders either the script list or a loading or connection-recovery state
- **THEN** no manual refresh button is present in the popover header

#### Scenario: Error and loading states omit manual retry button
- **WHEN** the scripts popover opens without cached scripts while the daemon is starting or unreachable
- **THEN** the popover displays a transitional loading/recovery message without a manual retry button and resolves automatically once the daemon responds

### Requirement: Cached list preservation with compact connection banner
When cached scripts exist for the active project and the live stream or daemon fetch fails or is reconnecting, the scripts popover SHALL keep rendering the cached script list alongside a compact connection status indicator until live synchronization completes.

#### Scenario: Transient disconnect while cached scripts are displayed
- **WHEN** the user opens or views a project with cached scripts while the daemon stream is disconnected or recovering
- **THEN** the cached script list remains visible with search input, selection, and scroll position preserved, and a compact connection status banner indicates reconnection or startup is in progress

#### Scenario: Connection banner clears on live reconciliation
- **WHEN** the live stream reconnects and the active project scripts synchronize successfully
- **THEN** the compact connection status banner disappears and the script list updates to the latest live state

### Requirement: Automatic reconciliation of open uncached popover
When the scripts popover is open in a loading or connection-recovery message state, it SHALL transition automatically to the live script list as soon as background recovery or WebSocket synchronization succeeds, without discarding newer updates for older in-flight responses.

#### Scenario: Open uncached popover recovers when stream connects
- **WHEN** the scripts popover is open on a loading or recovery message because the initial scripts fetch failed and the live stream subsequently connects
- **THEN** the popover automatically fetches the active project scripts and replaces the message view with the live script list

#### Scenario: Superseded slow fetch is ignored
- **WHEN** an older script fetch resolves after a newer fetch or live update for the same project
- **THEN** the superseded response does not overwrite the newer script list or cached status
