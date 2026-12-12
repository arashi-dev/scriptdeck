# Spec Delta

## ADDED Requirements

### Requirement: Exposed port summary in hover status popover
The project status hover popover SHALL display a compact exposed-ports summary for active tasks that expose listening endpoints, with full endpoint strings accessible via tooltip.

#### Scenario: Active task in hover popover shows exposed ports
- **WHEN** the user hovers over a project indicator badge while a task in that project listens on `0.0.0.0:3000` and `127.0.0.1:4000`
- **THEN** the mini task row renders a compact comma-separated port summary truncated with `...` if overflowing and exposes the full endpoint list in its tooltip

#### Scenario: Live port change refreshes an open hover popover
- **WHEN** the hover status popover is open and an active task opens or closes a listening port
- **THEN** the hover popover refreshes its port summary cleanly without losing visibility
