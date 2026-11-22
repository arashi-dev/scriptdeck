# Design

## Context

The scripts launcher menu is implemented as a fixed-position DOM overlay (`#agy-scripts-popover`) in `injector/ui-bundle.js`. When a user clicks a script trigger button on any project header in the Antigravity sidebar, `togglePopoverMenu(anchorBtn, project)` computes anchor coordinates and opens the popover.

Currently, `togglePopoverMenu` blindly positions the popover below the anchor (`popover.style.top = `${rect.bottom + 6}px``) with a fixed CSS `max-height: 480px`. When the project is near the bottom of the sidebar or viewport, the menu overflows off the bottom of the window, cutting off scripts and action buttons.

## Goals / Non-Goals

**Goals:**
- Provide collision-aware vertical placement that checks available viewport headroom.
- Flip the popover upward when space below is constrained (< 320px) and headroom above is greater.
- Anchor upward-flipped popovers using CSS `bottom` so that height expansion during loading or content changes grows cleanly upward from the button without layout jumps.
- Dynamically clamp `max-height` to available space on the chosen side.
- Update list container flex styles (`flex: 1; min-height: 0; overflow-y: auto;`) so that the script list smoothly scrolls within constrained heights.

**Non-Goals:**
- Introducing external floating UI / Popper libraries (keep the injected script lightweight and zero-dependency).
- Modifying backend server endpoints, WebSocket streams, or process execution mechanics.

## Decisions

### 1. Viewport Headroom Calculation and Upward Flip Threshold
- **Decision**: In `togglePopoverMenu`, compute:
  ```javascript
  const viewportHeight = window.innerHeight;
  const spaceBelow = viewportHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const shouldFlipUp = spaceBelow < 320 && spaceAbove > spaceBelow;
  ```
- **Rationale**: A popover with header and several scripts typically requires ~300–400px. If space below is less than 320px and space above is larger, flipping provides significantly better usability.
- **Alternatives Considered**: Always opening downward and simply squishing the popover into whatever space remains below. Rejected because having only 80–120px below produces an unusable cramped box showing at most 1 item.

### 2. Anchor Upward Flips with CSS `bottom`
- **Decision**: When flipping upward:
  ```javascript
  popover.style.top = 'auto';
  popover.style.bottom = `${viewportHeight - rect.top + 6}px`;
  popover.style.maxHeight = `${Math.min(480, spaceAbove)}px`;
  ```
  When opening downward:
  ```javascript
  popover.style.bottom = 'auto';
  popover.style.top = `${rect.bottom + 6}px`;
  popover.style.maxHeight = `${Math.min(480, spaceBelow)}px`;
  ```
- **Rationale**: The popover first renders in a loading state (`renderPopoverLoading`, ~100px height) before scripts are fetched and `renderPopoverContent` renders the full list (~400px). Anchoring `bottom` ensures the element naturally grows upward from the trigger button as content loads without requiring manual top-offset recalculation or causing visual jumps.
- **Alternatives Considered**: Calculating `top = rect.top - height - 6`. This requires knowing the element height ahead of time and recalculating after every DOM update or state transition.

### 3. Flex Container Sizing for `.agy-script-list`
- **Decision**: Adjust `.agy-script-list` styling:
  ```css
  .agy-script-list {
    padding: 6px 8px;
    overflow-y: auto;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  ```
  And remove hardcoded `max-height: 380px` from `.agy-script-list` so that the overall `#agy-scripts-popover` `maxHeight` governs the container while `.agy-script-list` flexes to fill available room and scrolls internally.
- **Rationale**: `#agy-scripts-popover` is a flex column. Setting `flex: 1; min-height: 0` allows the list to cleanly shrink to any clamped popover height and display its own scrollbar.

## Risks / Trade-offs

- **[Risk] Extremely small window heights (< 350px total)** → **Mitigation**: Ensure a minimum sensible height clamp (e.g. `Math.max(160, ...)`), so the header and at least 1-2 scrollable items remain accessible.
- **[Risk] Dynamic project switching or re-opening** → **Mitigation**: Reset `style.top`, `style.bottom`, and `style.maxHeight` every time `togglePopoverMenu` is called for any anchor button.
