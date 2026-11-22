# Proposal

## Why

When a workspace project is located near the bottom of the Antigravity sidebar, opening the scripts popover positions the menu downwards from the trigger button. Because the menu has a fixed downward offset and maximum height, it extends past the bottom edge of the window, clipping the script items and action buttons off-screen. Users are unable to view, execute, or manage scripts for projects lower down in the sidebar.

Implementing viewport-aware positioning with automatic upward flipping ensures the script launcher remains fully visible and usable regardless of project row position in the sidebar.

## What Changes

- **Smart Vertical Flip**: Detect available vertical headroom above and below the trigger button. When available vertical space below is constrained (< 320px) and space above provides greater headroom, open the popover upward (`bottom` anchored above the trigger) rather than downward.
- **Dynamic Viewport Clamping**: Dynamically constrain the popover's `max-height` to the available vertical space in the chosen direction, ensuring the popover never bleeds outside the viewport boundaries on smaller windows or resolutions.
- **Flexbox Scroll Container Adaptation**: Update the popover CSS so `.agy-script-list` uses `flex: 1; min-height: 0; overflow-y: auto;`, allowing the list to flexibly shrink and scroll when the popover height is restricted.
- **Stable Layout Across Content States**: Maintain consistent anchor geometry and viewport constraints across popover state transitions (loading -> loaded script list -> error/empty).

## Capabilities

### New Capabilities
- `script-menu-ui`: Defines viewport-aware positioning, auto-flipping, and dynamic height constraints for the Antigravity scripts launcher popover.

### Modified Capabilities
None.

## Impact

- `injector/ui-bundle.js`: Update `togglePopoverMenu` positioning logic, headroom detection, and flexbox CSS in `injectStyles`.
- `injector/menu-popover.js`: Align styling/layout attributes for flexible list scrolling if needed.
- No breaking changes or impacts to backend daemon APIs or WebSocket streaming.
