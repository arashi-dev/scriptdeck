# Proposal

## Why

Currently, the package scripts trigger button is mounted as a persistent text pill badge (`[⚡ Scripts]`) inside the project title in the sidebar. This clutters the project header row, prematurely truncates project names, and diverges from Antigravity's native sidebar patterns where secondary project actions (`Project options` and `New Conversation in Project`) appear cleanly on hover in the right action slot.

## What Changes

- Transform the scripts trigger into a native-styled 24x24 icon button using the Antigravity `terminal` Material Symbol icon (`>_`).
- Relocate the trigger button from the project title container into Antigravity's native hover action container (`.absolute.right-1`), positioned immediately to the left of the `Project options` button.
- Make the button visible exclusively when hovering over (or focusing within) the project header row, inheriting Antigravity's native `group-hover/header:opacity-100` behavior.
- Increase the project header button's right padding from `pr-16` (64px) to `88px` so project names truncate cleanly without colliding with the 3 action buttons.
- Update popover alignment to open properly beneath the relocated terminal button on the right side of the project row.

## Capabilities

### New Capabilities
- `sidebar-scripts-trigger`: Renders and manages the native hover-triggered scripts launcher button within Antigravity project header action bars.

### Modified Capabilities

## Impact

- `injector/ui-bundle.js`: Updates `mountTriggerButtons()`, injected CSS rules for the trigger button, and popover positioning coordinates.
- `injector/button-mount.js`: Updates standalone modular trigger button creation and mount target logic.
- External dependencies: None (uses native Antigravity styles and inline Material Symbol SVG).
