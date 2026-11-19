# Proposal

## Why

In projects with many `package.json` scripts (build, test, lint, dev, format, deploy, typecheck, etc.), users frequently execute a small subset (e.g., `dev`, `test`) but must repeatedly scan or scroll through an unsorted or long list. Allowing users to star their favorite scripts pins their primary workflows to the top of the menu, saving time and reducing friction.

## What Changes

- Add a togglable star icon button on the far left (Option A) of each script item row in the popover menu.
- Prioritize favorited scripts to appear first in the scripts list (seamless top-sorting without obstructive section headers).
- Preserve alphanumeric order (`localeCompare` with numeric sensitivity) within the favorites group and within the non-favorites group.
- Persist favorited scripts in the renderer's `localStorage` scoped by project (`activeProject || '__default__'`) so selections survive window reloads, popover closes, and IDE sessions.
- Maintain existing scroll persistence via `projectScrollMap` across favorite toggle re-renders.

## Capabilities

### New Capabilities

- `script-favorites`: Allows users to star/unstar scripts, stores preferences in client-side storage scoped by project, and displays favorited scripts prioritized at the top of the popover menu in alphanumeric order.

### Modified Capabilities

None.

## Impact

- **UI Renderer**: Modifies `injector/ui-bundle.js` and `injector/menu-popover.js` to render the star icon button, handle click toggling, sort items by favorite status then alphanumerically, and read/write `localStorage`.
- **Styling**: Adds styles for `.agy-star-btn`, `.agy-star-icon`, hover opacity states, and active gold/amber fill (`#fbbf24`, stroke `#f59e0b`).
- **Backend / Daemon**: None. All favorite state is stored client-side in the renderer window's `localStorage`, requiring no server or schema modifications.
- **Tests**: Adds unit tests for favorite sorting and toggle state persistence.
