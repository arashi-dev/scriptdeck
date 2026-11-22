# project-task-indicator Specification

## Purpose
Provides real-time visibility into project script and task execution by rendering a dynamic status badge on project folder icons in the sidebar and a hover breakdown popover.

## Requirements

### Requirement: Project icon corner task badge display
The system SHALL display an indicator badge at the bottom-right corner of each project's folder icon in the sidebar when one or more tasks are running for that project. When zero tasks are running for a project, the system SHALL hide the indicator badge.

#### Scenario: Badge displayed with active task count
- **WHEN** one or more tasks start executing for a project
- **THEN** an indicator badge appears in the bottom-right corner of the project folder icon showing the numeric count of active running tasks

#### Scenario: Badge hidden when no tasks are running
- **WHEN** all running tasks for a project stop or finish
- **THEN** the indicator badge on that project folder icon is hidden from the sidebar view

### Requirement: Dynamic theme color coding and status prioritization
The system SHALL style the indicator badge using Antigravity CSS theme tokens. The badge SHALL reflect task health using a prioritized color hierarchy: Red for task errors, Yellow for tasks requiring interaction, and Blue (AGY primary) for tasks running normally.

#### Scenario: Running healthy displays AGY primary theme color
- **WHEN** all running tasks for a project are executing without error or pending prompts
- **THEN** the badge uses the primary theme color (`var(--primary, #2F71E3)`)

#### Scenario: Task error displays destructive red color
- **WHEN** at least one task in the project has failed or exited with an error code
- **THEN** the badge color switches to destructive red (`var(--destructive, #ef4444)`)

#### Scenario: Prompt waiting displays warning yellow color
- **WHEN** a running task requires user input and no task has failed
- **THEN** the badge color switches to warning yellow (`var(--warning, #eab308)`)

#### Scenario: Error state takes precedence over interaction and running states
- **WHEN** a project has both failed tasks and tasks waiting for interaction or running normally
- **THEN** the badge color remains destructive red to prioritize error awareness

### Requirement: Interactive prompt detection hooks
The system SHALL inspect running process output streams through a prompt hook pipeline to automatically detect when a script is awaiting user input on stdin.

#### Scenario: CLI confirmation prompt triggers interaction state
- **WHEN** a running script emits output matching an interactive prompt pattern (such as `[y/N]`, `password:`, `(y/n)`, or `? `)
- **THEN** the process manager updates the task status to `needs_interaction` and broadcasts the update to the client

#### Scenario: Sending stdin input clears interaction state back to running
- **WHEN** user input is transmitted to the interactive script via the stdin interface
- **THEN** the task status transitions from `needs_interaction` back to `running` and updates the indicator

### Requirement: Hover status breakdown popover
The system SHALL display a status popover when the user hovers over an active project task indicator badge, summarizing task counts and status breakdowns.

#### Scenario: Hovering indicator opens status popover
- **WHEN** the user hovers the cursor over a project task indicator badge
- **THEN** a popover appears displaying the total running tasks count along with the breakdown of healthy running, interaction-needed, and failed tasks with matching status colors

#### Scenario: Moving cursor away closes status popover
- **WHEN** the cursor leaves the badge and the popover element
- **THEN** the status popover disappears cleanly from the screen

### Requirement: Non-recursive idempotent badge DOM mutations
The system SHALL guard all badge DOM property assignments against redundant writes. It SHALL mutate an existing badge element only when the incoming property value differs from its current DOM value.

#### Scenario: Badge text content not overwritten if count is identical
- **WHEN** task status or summary is updated with the same active running count
- **THEN** the system does not reassign `badge.textContent` or recreate child text nodes

#### Scenario: Badge style and class not updated if status color is unchanged
- **WHEN** badge summary update maintains the same health color type
- **THEN** the system preserves existing CSS class names without re-triggering element mutations

### Requirement: Scoped and debounced sidebar observer
The system SHALL constrain DOM observation for sidebar project headers to the sidebar tree and SHALL debounce mutation callbacks using `requestAnimationFrame`.

#### Scenario: Observer ignores mutations outside sidebar hierarchy
- **WHEN** DOM mutations occur in chat, editor, terminal, or other non-sidebar panels
- **THEN** the sidebar indicator observer is not triggered

#### Scenario: Rapid sidebar mutations debounced to a single execution frame
- **WHEN** multiple sidebar DOM mutations occur within the same event loop turn
- **THEN** indicator and button mount routines execute exactly once on the next animation frame
