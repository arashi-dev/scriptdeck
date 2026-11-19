# Design

## Context

The Antigravity script menu popover (`#agy-scripts-popover`) is rendered directly inside the Antigravity window renderer via `injector/ui-bundle.js` (with a modular version in `injector/menu-popover.js`). Currently, scripts fetched from `/api/scripts` are rendered in the raw order returned by the daemon. A `projectScrollMap` persists scroll offsets across re-renders per project.

See `proposal.md` for motivation.

## Goals / Non-Goals

**Goals:**
- Render an interactive star button on the far left (Option A) of each script item row.
- Float all favorited scripts to the top of the popover menu without inserting extra header/divider DOM nodes (seamless top-sorting).
- Sort scripts alphanumerically (`localeCompare` with `{ numeric: true }`) within both the favorites subset and the non-favorites subset.
- Persist favorited script names in `localStorage` scoped per project (`activeProject || '__default__'`).
- Immediately re-render on star toggle while preserving list scroll position.
- Gracefully handle environments where `localStorage` is unavailable or throws errors.

**Non-Goals:**
- Manual drag-and-drop custom ordering of scripts.
- Categorization or section fold/collapse UI.
- Backend daemon endpoints or disk file changes for favorites.

## Decisions

### Decision 1: Leading Star Icon Button (Option A)
- **Choice**: Place the star button before `.agy-status-dot` and `.agy-script-name` on the left of each `.agy-script-item`.
- **Styling**:
  - Unfavorited: Subtle border/outline SVG with muted opacity (e.g. `opacity: 0.35`), brightening to `0.9` on item hover.
  - Favorited: Solid filled star with warm amber token (`#fbbf24`, border `#f59e0b`, `opacity: 1`).
- **Alternatives Considered**:
  - Trailing button in `.agy-script-actions`: Clutters the Run/Logs button cluster and reduces visibility of favorite status.
  - Inline between dot and title: Disrupts vertical alignment between the dot and text.

### Decision 2: Sorting Architecture
- **Choice**: Apply a two-tiered comparator prior to rendering:
  ```javascript
  const sortedScripts = [...scriptsList].sort((a, b) => {
    const isFavA = favoritesSet.has(a.name);
    const isFavB = favoritesSet.has(b.name);
    if (isFavA !== isFavB) {
      return isFavA ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
  ```
- **Rationale**: Completely deterministic, preserves alphanumeric ordering as requested, and handles edge cases (like zero favorites or all favorites) seamlessly.

### Decision 3: Project-Scoped LocalStorage Schema
- **Choice**:
  - Storage key: `agy_favorite_scripts_${projectKey}` where `projectKey = activeProject || '__default__'`.
  - Storage value: JSON stringified array of script names, e.g. `["dev", "test"]`.
  - Helpers:
    - `loadFavorites(projectKey)`: Returns `Set<string>`.
    - `saveFavorites(projectKey, favoritesSet)`: Serializes `Array.from(favoritesSet)`.
- **Rationale**: Keeps project workspaces and monorepos isolated; simple array serialization is lightweight and fast.

### Decision 4: Scroll-Preserving Immediate Toggle
- **Choice**: Toggling a star updates `localStorage` and immediately calls `renderPopoverContent()`.
- **Rationale**: Existing `projectScrollMap` reads and restores `currentListEl.scrollTop` before and after updating `popover.innerHTML`, ensuring the user remains at their current scroll position without jarring jumps.

## Risks / Trade-offs

- **[Risk] `localStorage` disabled or throws in restrictive context**
  → **Mitigation**: Wrap storage calls in `try/catch` and maintain an in-memory session `Map<string, Set<string>>` fallback.
- **[Risk] Script removed from `package.json` remains in favorites storage**
  → **Mitigation**: Rendering iterates over discovered `scriptsList`. Stored names that no longer exist in `package.json` are ignored and cause no UI corruption.
- **[Risk] Star click bubbling triggering row or parent events**
  → **Mitigation**: Call `e.stopPropagation()` on the star button's click event.
