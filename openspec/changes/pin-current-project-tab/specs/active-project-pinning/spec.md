# Spec Delta

## Purpose

Resolves the active chat's workspace when ScriptDeck opens and pins it as a sticky first workspace tab that remains visible during horizontal tab scrolling while preserving unrestricted manual tab switching.

## ADDED Requirements

### Requirement: Layered active project resolution on panel open
The system SHALL resolve the initial active project once during panel open in order: explicit host or deep-link context, daemon-tracked last authoritative project, then non-pinned fallback.

#### Scenario: Explicit host or deep-link signal wins
- **WHEN** the panel opens with an explicit project reference supplied by the host or URL query parameters and a different project was previously active on the daemon
- **THEN** the panel selects and pins the explicit project reference

#### Scenario: Daemon last active project used when host provides no signal
- **WHEN** the panel opens without host or query-parameter project context and the daemon has recorded a last authoritative project
- **THEN** the panel selects and pins that daemon-recorded project

#### Scenario: Fallback selects without pinning when no reliable signal exists
- **WHEN** the panel opens with neither explicit context nor a daemon-recorded last active project
- **THEN** the panel selects the first project with active tasks (or the first discovered project if none are active) without marking any tab as pinned

### Requirement: Authoritative last active project tracking
The core daemon SHALL record `lastActiveProject` only from authoritative project-scoped requests and expose it through `GET /api/projects` and the initial `sync` stream event.

#### Scenario: Authoritative project request updates last active project
- **WHEN** a client or MCP tool calls a project-scoped endpoint with a valid explicit project directory or known alias
- **THEN** the daemon updates `lastActiveProject` to the canonical project directory and metadata and returns it in `GET /api/projects` and `sync` payloads

#### Scenario: Non-authoritative fallback request does not overwrite last active project
- **WHEN** a request omits a project parameter and resolves only to the daemon default workspace
- **THEN** the daemon preserves the existing `lastActiveProject` value unchanged

### Requirement: Sticky pinned first workspace tab
The workspace tab strip SHALL place a confidently resolved current project at position 0 and keep it pinned to the left edge during horizontal scrolling with opaque backing and a visual divider.

#### Scenario: Pinned tab stays visible while scrolling horizontally
- **WHEN** a project is pinned and the user scrolls the workspace tab strip horizontally across many projects
- **THEN** the pinned tab remains visible at the left edge of the tab strip with a pin indicator and opaque background so scrolled tabs do not bleed behind it

#### Scenario: No pin indicator when unpinned
- **WHEN** no project was confidently resolved on open
- **THEN** the tab strip renders discovered workspaces in standard order without a pinned marker or sticky divider

### Requirement: Session-locked pin with free manual tab switching
The UI SHALL lock the resolved pin for the lifetime of the opened panel session and SHALL allow manual selection of any other workspace tab without changing the pin or snapping selection back.

#### Scenario: Manual switch keeps pinned project anchored first
- **WHEN** the user clicks a non-pinned workspace tab while another project is pinned
- **THEN** the active selection highlight and script list switch to the clicked project while the pinned project stays anchored at the left edge for one-click return

#### Scenario: Clicking the pinned tab returns to the current project
- **WHEN** the user is viewing another project tab (including after scrolling horizontally) and clicks the pinned first tab
- **THEN** the active selection and script list return to the pinned project

#### Scenario: Later sync or daemon updates do not re-pin mid-session
- **WHEN** the panel is already open and a subsequent `sync` event, `projects_changed` event, or daemon `lastActiveProject` change arrives
- **THEN** the panel keeps both the existing pinned tab and the user's currently selected tab unchanged
