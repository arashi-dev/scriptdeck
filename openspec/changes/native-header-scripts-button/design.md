# Design

## Context

In Antigravity 2.0, project headers in the sidebar are structured with an outer container marked `relative w-full group/header`. This container houses:
1. The project card button (`[data-testid="project-header"]`) with default padding `pr-16` (64px) and title text.
2. The action bar container (`.absolute.right-1.top-0.flex.h-full.items-center.gap-1`) with hover-visibility classes `opacity-0 group-hover/header:opacity-100 group-focus-within/header:opacity-100`. This currently holds two native buttons: `Project options` and `New Conversation in Project`.

Currently, the scripts menu button is mounted directly inside the title text span of the project header button as a pill badge with custom styles, which makes it permanently visible and causes clutter.

## Goals / Non-Goals

**Goals:**
- Move the scripts trigger button into the native action bar container (`.absolute.right-1`) so it automatically shares Antigravity's hover and focus-within visibility rules.
- Insert the button as the first item in the action bar (`[Scripts (Terminal)] [Project options] [New Conversation]`).
- Render the button using Antigravity's native icon button styling (`agy-button agy-button-icon h-6 w-6 ...`) and a 16x16 Google Material Symbol `terminal` (`>_`) icon.
- Adjust project header button right-padding to `88px` to guarantee clean text truncation with ellipsis without overlapping the 3 action buttons.
- Ensure the scripts popover menu positions cleanly below the new right-aligned trigger button coordinates.

**Non-Goals:**
- Altering the popover menu structure, search filter, runner actions, or slide-out log drawer.
- Modifying Antigravity's native `Project options` or `New Conversation` button behavior.

## Decisions

### 1. Mount Target and Insertion Strategy
- **Decision**: Target `header.closest('.group\\/header')?.querySelector('.absolute.right-1')`. Use `actionContainer.insertBefore(btn, actionContainer.firstChild)` to position the scripts trigger to the left of the `Project options` button.
- **Rationale**: Preserves standard desktop UI hierarchy where contextual options (`...`) and creation (`+`) remain on the far right, while domain-specific tools (scripts) sit immediately to their left.
- **Alternative considered**: Appending to the far right. Rejected because `+` (New Conversation) is the primary rightmost project shortcut in Antigravity.

### 2. Component Styling & Icon
- **Decision**: Adopt native utility classes:
  ```css
  agy-button agy-button-icon inline-flex items-center font-medium transition-colors 
  select-none outline-none cursor-pointer justify-center disabled:opacity-50 
  bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary 
  focus-visible:text-foreground focus-visible:bg-secondary h-6 w-6 shrink-0 
  rounded-md hover:bg-sidebar-secondary agy-scripts-trigger-btn
  ```
  Render the Google Material Symbol `terminal` path inside a 16x16 SVG (`viewBox="0 -960 960 960"` with `fill="currentColor"`).
- **Rationale**: Completely matches native sidebar icon buttons in dimensions, borders, hover background highlights, and icon color.

### 3. Header Text Truncation Clearance
- **Decision**: Set `header.style.paddingRight = '88px'` during button mounting.
- **Rationale**: Three 24px buttons with 4px gap and 4px right offset require 84px of width. Setting `88px` padding prevents project title spans from underlapping the terminal icon button when the row is hovered.

### 4. Popover Menu Alignment
- **Decision**: Anchor the popover menu dynamically relative to `btn.getBoundingClientRect()` with bounds clamping (`Math.max(10, Math.min(rect.right - 330, window.innerWidth - 340))`).
- **Rationale**: Since the button is now located on the right side of the sidebar, right-aligning the 330px popover to the button ensures the popover opens neatly within the screen and sidebar bounds without awkward overflow.

## Risks / Trade-offs

- **DOM Re-renders**: Antigravity re-renders project lists on workspace updates or branch switches.
  - *Mitigation*: The MutationObserver in `ui-bundle.js` checks for existing `.agy-scripts-trigger-btn` in `actionContainer` idempotently and reapplies mounting only when needed.
- **Race conditions during initial load**:
  - *Mitigation*: If `actionContainer` is not yet available when `[data-testid="project-header"]` is queried, the observer picks it up immediately once the full row structure is rendered.
