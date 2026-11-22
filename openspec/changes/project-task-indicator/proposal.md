# Proposal

## Why

Users running scripts across multiple projects in Antigravity currently have no peripheral visibility into active script execution, errors, or prompts needing attention without manually opening each project's script menu or log tabs. Adding a smart, corner indicator on the project's folder icon in the sidebar provides instant visual awareness of background tasks, highlights failures or interactive prompts requiring input, and allows fast status inspection on hover.

## What Changes

- Add a dynamic corner badge indicator to the bottom-right corner of each project's folder icon in the Antigravity sidebar:
  - Displays the count of currently running tasks for that project.
  - Automatically hides when there are zero running tasks.
  - Adapts color dynamically using Antigravity theme variables:
    - **Primary / Running (AGY Blue `var(--primary, #2F71E3)`)**: All tasks executing normally.
    - **Destructive / Error (Red `var(--destructive, #ef4444)`)**: At least one task has failed or errored.
    - **Warning / Interaction (Yellow `var(--warning, #eab308)`)**: At least one task is waiting for user interaction / stdin input.
    - Color precedence: Error (Red) > Interaction Needed (Yellow) > Running (Blue).
- Introduce a smart lifecycle and prompt hook pipeline in `ProcessManager`:
  - Detects interactive CLI prompts (e.g., `[y/N]`, `password:`, `(y/n)`, `? `, `confirm:`) in process stdout streams and marks the task as `needs_interaction`.
  - Automatically resets status back to `running` when stdin input is sent.
  - Emits real-time state updates to WebSocket clients.
- Provide a hover status popover for the indicator badge:
  - Triggers on mouse hover over the indicator badge.
  - Displays a clean status breakdown (e.g., `6 tasks running: 1 need interactions or finished, 3 failed`) with corresponding colored status dots.
  - Uses glassmorphic Antigravity native UI styling and safe viewport positioning.

## Capabilities

### New Capabilities
- `project-task-indicator`: Renders dynamic running task badge on project folder icons in the sidebar with health color coding, prompt interaction hooks, and a hover status breakdown popover.

### Modified Capabilities
<!-- None -->

## Impact

- `src/process-manager.js`: Adds interactive prompt detection hooks and transitions for `needs_interaction`.
- `src/server.js`: Broadcasts enriched task state events and project task aggregates over WebSocket.
- `injector/ui-bundle.js` & `injector/button-mount.js`: Mounts badge in project icon container, manages hover popover, and dynamically binds to AGY theme tokens.
- Tests: Adds tests for prompt detection hooks, color prioritization logic, badge mount/unmount lifecycle, and popover rendering.
