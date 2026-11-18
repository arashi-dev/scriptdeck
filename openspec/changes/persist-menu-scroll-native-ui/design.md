# Design

## Context

See [proposal.md](proposal.md) for background and motivation.

The script menu UI is injected into the Antigravity desktop window via Chrome DevTools Protocol (`CdpBridge`). In the current implementation:
1. `renderPopoverContent()` wipes `#agy-scripts-popover.innerHTML`, destroying `.agy-script-list` and resetting `scrollTop` to 0 whenever scripts are refreshed or status updates arrive.
2. Styling in [injector/ui-bundle.js](file:///e:/arash/dev/projects/antigravity-script-menu/injector/ui-bundle.js) uses hardcoded dark colors (`#18181b`, `#090d16`), failing to adopt Antigravity's light/dark themes and frosted glass appearance.

## Goals / Non-Goals

**Goals:**
- **Scroll Preservation**: Preserve vertical scroll position during manual refreshes (`↻`), script start/stop actions, and WebSocket status ticks.
- **Per-Project Scroll Memory**: Maintain an in-memory dictionary of last-scrolled offsets per project so reopening a project's popover returns the user to where they left off.
- **Native Design System Integration**: Style the popover and slide-out log drawer using Antigravity 2.0's native CSS variables (`--agy-bg`, `--agy-border`, `--agy-specular`, `--agy-shadow`, `--agy-text-main`, `--agy-text-muted`, `--font-sans`, `--font-mono`), with full light/dark theme support.
- **Zero-Build Pipeline**: Retain zero-dependency, runtime-injected vanilla architecture without adding bundlers or external compiler steps.

**Non-Goals:**
- Introducing external component frameworks (React, Vue, Preact) into the injected script.
- Altering the backend REST endpoints or WebSocket protocol schemas in `src/server.js`.
- Modifying the Auxiliary Pane standalone webview (`web/aux-pane.html`).

## Decisions

### Decision 1: Scroll State Capture & In-Place Restoration
Instead of rebuilding the DOM hierarchy destructively without context, we will:
1. Capture `currentScroll = listEl.scrollTop` before any content refresh.
2. Maintain an in-memory map `projectScrollMap = new Map()` keyed by project identifier.
3. Attach a passive `scroll` listener to `.agy-script-list` to update `projectScrollMap.set(activeProject, listEl.scrollTop)`.
4. When `renderPopoverContent()` re-renders items, apply `newListEl.scrollTop = savedScroll` immediately after insertion.

*Alternatives considered:*
- *Virtual DOM / Preact*: Would require adding `esbuild` or another build toolchain to compile JSX/TSX into `ui-bundle.js`. Overkill for a single injected overlay.
- *Morphdom*: Adds external runtime dependency without significant benefit over direct scroll restoration.

### Decision 2: Antigravity Dynamic Theme Variables with Fallbacks
Use Antigravity's native `--agy-*` variables with resilient dark-mode fallbacks:
```css
#agy-scripts-popover {
  background: var(--agy-bg, rgba(13, 14, 18, 0.88));
  border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.08));
  backdrop-filter: blur(28px) saturate(190%);
  box-shadow: var(--agy-specular, inset 0 1px 1px 0 rgba(255, 255, 255, 0.12)),
              var(--agy-shadow, 0 24px 50px -10px rgba(0, 0, 0, 0.5));
  color: var(--agy-text-main, #f4f4f5);
  border-radius: 14px;
}
```
*Rationale:* When the user switches themes in Antigravity (`body.theme-dark`, `body.dark`, or light mode), the CSS variables dynamically evaluate, instantly adapting the popover without requiring JavaScript theme listeners.

### Decision 3: Native Antigravity Action Buttons and Hover States
Script items will use `var(--agy-toolbar-btn-hover)` and Antigravity's subtle card backgrounds (`var(--agy-card-bg)` or `var(--muted)`) to match native menu items like `.agy-menu-item`.

## Risks / Trade-offs

- **[Risk] Script list length changes between refreshes**: If a `package.json` edit removes scripts while scrolled to the bottom, the previous `scrollTop` could exceed the new `scrollHeight`.
  - *Mitigation*: The browser's native DOM automatically clamps `element.scrollTop` to `element.scrollHeight - element.clientHeight`.
- **[Risk] Multiple project headers mounting simultaneously**: Opening popover A then popover B.
  - *Mitigation*: Keying `projectScrollMap` by the project's unique identifier ensures clean separation between workspace projects.
