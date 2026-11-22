# Spec Delta

## Purpose

Ensures sidebar project task indicator badges and buttons maintain non-recursive, idempotent DOM updates and debounced sidebar observation without freezing the application UI.

## ADDED Requirements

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
