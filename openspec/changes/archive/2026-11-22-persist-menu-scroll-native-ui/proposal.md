# Proposal

## Why

When refreshing the scripts menu in Antigravity (manually via the refresh button, or automatically upon script execution, completion, or status changes), the entire popover DOM tree is replaced. This destroys the scrollable container and immediately resets the scroll position to `0`, disrupting the user experience when managing projects with many scripts.

Additionally, the injected UI overlay currently uses hardcoded dark colors (`#18181b`, `#090d16`) and fixed rgba borders. This causes visual dissonance with Antigravity 2.0's native design system and fails to adapt when the user switches to a light or custom theme.

Adopting Antigravity's native UI design tokens and a stable, non-destructive list update pattern ensures seamless theme adaptation and eliminates disruptive scroll resets.

## What Changes

- **Scroll Persistence Across Updates**: Ensure the script list's scroll position is preserved during manual refreshes, script runs/stops, and WebSocket status event updates by avoiding destructive container replacement and maintaining scroll state.
- **Per-Project Scroll Memory**: Retain the last scroll offset per project so reopening a project's scripts popover restores the user's viewing position.
- **Native Antigravity Theming**: Replace hardcoded background, border, and text colors in `#agy-scripts-popover`, `.agy-script-item`, and `#agy-log-drawer` with Antigravity's native CSS variables (`--agy-bg`, `--agy-border`, `--agy-specular`, `--agy-shadow`, `--agy-text-main`, `--agy-text-muted`, `--agy-toolbar-btn-hover`, etc.).
- **Native Visual Styling**: Apply Antigravity's native glassmorphic backdrop filter (`blur(28px) saturate(190%)`), native button typography, and Antigravity font stacks (`--font-sans`, `--font-mono`) to the scripts popover and log drawer.

## Capabilities

### New Capabilities

- `script-menu-ui`: Covers the Antigravity sidebar script launcher popover and log drawer, including native design system styling, dynamic theme adaptation, and scroll state persistence during refreshes and project toggling.

### Modified Capabilities

None. (No existing specs in the project).

## Impact

- `injector/ui-bundle.js`: Update styling definitions, popover DOM lifecycle, scroll listener, and re-rendering logic to update child elements without destroying the scroll container.
- `injector/menu-popover.js`: Update the modular component template and styling references to match the native design tokens and scroll preservation pattern.
- No breaking API changes to backend REST or WebSocket endpoints.
