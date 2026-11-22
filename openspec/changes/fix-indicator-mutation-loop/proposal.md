# Proposal

## Why

When any script or command is executed, the Antigravity desktop GUI freezes completely and becomes entirely unresponsive. This occurs because `createOrUpdateProjectBadge()` unconditionally mutates the DOM (`badge.textContent = String(summary.runningCount)`), which emits a `childList` mutation record. The global `MutationObserver` on `document.body` reacts to this mutation in the microtask queue by re-running `mountProjectIndicators()`, which re-assigns `badge.textContent`, triggering an infinite recursive microtask storm that starves Chromium's main UI thread.

Fixing this loop and scoping DOM observation guarantees seamless real-time script execution and status tracking without UI stutter or freezes.

## What Changes

- **Idempotent DOM Mutations**: Guard all badge DOM property assignments in `createOrUpdateProjectBadge()` (`textContent`, `className`, `style.display`, `aria-label`) so DOM modifications occur ONLY when values actually change.
- **Scoped Sidebar Observer**: Constrain the sidebar `MutationObserver` to the project navigation / sidebar tree (`[data-testid="conversation-list-sidebar"]` or `[data-testid="sidebar-split"]`) instead of `document.body`.
- **Debounced Scheduling**: Debounce observer reactions using `requestAnimationFrame` to batch rapid sidebar layout shifts into a single pass and eliminate microtask starvation.
- **Batch Indicator Updates in Script Fetching**: Eliminate repeated per-script full-document queries when populating or receiving script status updates.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `project-task-indicator`: Add requirements for idempotent non-recursive badge DOM updates and debounced, scoped sidebar observation to prevent UI thread starvation during script execution.

## Impact

- `injector/project-indicator.js`: Add equality checks before mutating badge attributes, styles, and text content.
- `injector/ui-bundle.js`: Guard badge updates, scope the sidebar `MutationObserver`, and debounce observer runs.
- `injector/button-mount.js`: Ensure button mounting operations also avoid triggering unnecessary DOM mutations.
- `tests/project-indicator.test.js`: Add tests verifying that `createOrUpdateProjectBadge` does not trigger redundant text or class mutations when summary state remains identical.
