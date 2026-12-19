## MODIFIED Requirements

### Requirement: Project icon corner task badge display
The system SHALL display a numeric active/attention count badge on each project entry in the native Sidecar Web UI and MCP App project selector when one or more tasks are running or need attention for that project, hiding the badge when zero tasks require attention.

#### Scenario: Badge displayed with active task count
- **WHEN** one or more tasks start executing or fail for a project
- **THEN** the badge on that project entry in the native Sidecar Web UI and MCP App displays the prioritized task count

#### Scenario: Badge hidden when no tasks are running
- **WHEN** all running tasks for a project finish cleanly or are idle/stopped
- **THEN** the count badge on that project entry is hidden

### Requirement: Hover status breakdown popover
The native Sidecar Web UI and MCP App SHALL display a status breakdown summary when hovering or inspecting an active project indicator, summarizing task counts and health breakdowns.

#### Scenario: Hovering indicator opens status popover
- **WHEN** the user hovers over or focuses an active project task indicator in the Sidecar Web UI or MCP App
- **THEN** a breakdown summary appears showing total active tasks alongside running, interaction-needed, and failed counts with matching status colors

#### Scenario: Moving cursor away closes status popover
- **WHEN** the pointer and focus leave the project indicator and breakdown surface
- **THEN** the status breakdown summary disappears cleanly

## REMOVED Requirements

### Requirement: Non-recursive idempotent badge DOM mutations
**Reason**: Non-recursive DOM property diffing only existed to prevent feedback loops with the injected Hub sidebar `MutationObserver`, which is removed alongside CDP injection.
**Migration**: Standard reactive rendering inside `sidecar-web-ui` and `mcp-app-ui` owns its own isolated document without observing Antigravity's React tree.

### Requirement: Scoped and debounced sidebar observer
**Reason**: Antigravity's native sidebar DOM is no longer observed or mutated via CDP injection.
**Migration**: Project and task status updates drive rendering via `/api/events` SSE (in Sidecar Web UI) and MCP tool calls (in MCP App UI).
