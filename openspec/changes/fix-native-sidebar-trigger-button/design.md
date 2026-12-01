# Design

## Context

See [proposal.md](./proposal.md) for motivation and affected files. In Antigravity's live sidebar DOM, each workspace row is wrapped in `.relative.w-full.group/header` with two sibling branches:
1. `<div class="w-full"><button data-testid="project-header" ... class="... pr-16 ...">` (always `opacity: 1`).
2. `<div class="absolute right-1 top-0 flex h-full items-center gap-1 opacity-0 group-hover/header:opacity-100 group-focus-within/header:opacity-100">` containing `Project options` (`<button class="agy-button agy-button-icon ... h-6 w-6 ... hover:bg-sidebar-secondary" data-no-drag="" tabindex="0" ...>`) and `New Conversation in Project` (`<a class="agy-button agy-button-icon ... h-6 w-6 ... hover:bg-sidebar-secondary" data-tooltip-id="<uuid>">`).

Antigravity applies pill radius (`border-radius: var(--nux-radius-pill)`) and native icon-button tokens via `body[data-agy-theme][data-newux-theme] :is(..., .agy-button-icon, ...)`. In commit `9dada0b`, `apps/antigravity/src/injector/button-mount.ts` switched to querying `[data-tooltip-id="new-conversation-button"]`, fell back to appending `<button>` inside `header`, and replaced the native button classes and `16x16` SVG with custom `h-5 w-5` / `14x14` markup.

## Goals / Non-Goals

**Goals:**
- Mount `.agy-scripts-trigger-btn` exclusively inside `.absolute.right-1` as `firstChild` so idle hiding (`opacity-0`) and hover/focus-within reveal (`opacity-100`) match Antigravity's native action buttons identically.
- Mirror native `.agy-button.agy-button-icon` classes dynamically from the sibling action button in `.absolute.right-1` with a full fallback class list for synthetic/test DOMs.
- Keep DOM mutations idempotent (`paddingRight`, `className`, `title`, `aria-label`, `data-project`) so the scoped sidebar `MutationObserver` does not re-trigger needlessly.
- Cover `mountTriggerButtons` behavior with unit tests under `apps/antigravity/tests/`.

**Non-Goals:**
- Changing popover rendering (`menu-popover.ts`), project task indicator badges (`project-indicator.ts`), or the global command deck (`command-deck.ts`).
- Modifying Antigravity's native `Project options` or `New Conversation in Project` DOM nodes.

## Decisions

### 1. Mirror Sibling `.agy-button.agy-button-icon` Classes with Static Native Fallback
- **Decision**: Inside `actionContainer`, look up `const nativeSibling = actionContainer.querySelector('.agy-button.agy-button-icon')`. When found, derive the button's `className` from `nativeSibling.className` (normalizing whitespace and ensuring `agy-scripts-trigger-btn` is present). Otherwise fall back to:
  `agy-button agy-button-icon inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer justify-center disabled:opacity-50 bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:text-foreground focus-visible:bg-secondary h-6 w-6 shrink-0 flex items-center justify-center rounded-md hover:bg-sidebar-secondary agy-scripts-trigger-btn`.
  Always create a fresh `<button type="button" tabindex="0" data-no-drag="">` rather than `cloneNode(false)` on `Project options`.
- **Rationale**: Mirroring `className` guarantees pixel-accurate parity (`24x24`, pill radius under `data-newux-theme`, hover/focus-visible colors) and adapts automatically if Antigravity updates `.agy-button` utility classes, while building a fresh `<button>` prevents leaking React/Base UI attributes (`id="base-ui-..."`, `aria-haspopup="menu"`, `aria-expanded`, `data-tooltip-id`). The static fallback preserves behavior in synthetic test environments and [capture-screenshots.mts](../../../../scripts/capture-screenshots.mts).
- **Alternative considered**: Calling `nativeSibling.cloneNode(false)` and stripping attributes. Rejected as brittle if Antigravity adds new menu/tooltip attributes or renders an `<a>` as the first sibling.

### 2. Strict `.absolute.right-1` Mounting (No Fallback Inside `project-header`)
- **Decision**: Query `const root = header.closest('.group\\/header') || header.closest('[class*="group/header"]')` and `const actionContainer = root?.querySelector('.absolute.right-1') || root?.querySelector('[class*="absolute"][class*="right"]')`. Remove any duplicate or misplaced `.agy-scripts-trigger-btn` / `#agy-scripts-trigger-btn` nodes not directly inside `actionContainer`. If `actionContainer` is missing, skip mounting for that header row.
- **Rationale**: Appending a `<button>` inside `<button data-testid="project-header">` produces invalid nested interactive elements and directly causes the icon to remain permanently visible when idle. Antigravity's sidebar `MutationObserver` in `apps/antigravity/src/injector/index.ts` re-invokes `mountTriggerButtons()` on the next `requestAnimationFrame` once `.absolute.right-1` renders.
- **Alternative considered**: Falling back to `nameSpan.parentElement.appendChild(btn)` inside `header` like pre-TS7 `button-mount.js`. Rejected because that fallback still nests inside `project-header` and causes permanently visible icons whenever selectors fail.

### 3. Idempotent Placement, Class Sync, and `88px` Clearance
- **Decision**: When a properly placed single button already exists in `actionContainer`, verify and update only changed fields (`className`, `data-project`, `title`, `aria-label`, `actionContainer.firstChild === btn`, and `(header as HTMLElement).style.paddingRight = '88px'` only when !== `'88px'`), and still include `btn` in the returned `mountedButtons` array.
- **Rationale**: React reconciliations can re-render `header` inline styles or reorder `actionContainer` children without unmounting `.agy-scripts-trigger-btn`; checking before writing keeps DOM mutations idempotent while recovering from partial React updates. Also return existing valid buttons in `mountedButtons` so callers receive a complete list of mounted triggers.

### 4. Preserve Native `16x16` SVG and `styles.ts` Compatibility
- **Decision**: Use `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">` with the Material Symbol `terminal` path (`pointer-events: none` is optional or via CSS if needed, without shrinking to `14px`). Keep `.agy-scripts-trigger-btn` rules in `apps/antigravity/src/injector/styles.ts` minimal (`cursor: pointer; user-select: none; flex-shrink: 0; border: none;`) so they do not override `.agy-button.agy-button-icon` hover background or pill border-radius.
- **Rationale**: Native `Project options` and `New Conversation` icons are `16x16` SVGs with `fill="currentColor"`. Keeping `styles.ts` minimal preserves compatibility with both native Antigravity CSS and lightweight test harnesses.

## Risks / Trade-offs

- **[Risk] Antigravity removes `.absolute.right-1` or `.group/header` in a future IDE update** → Mitigation: Keep the `[class*="absolute"][class*="right"]` and `[class*="group/header"]` fallback selectors and skip mounting instead of corrupting `[data-testid="project-header"]`; a missing button is cleaner and easier to diagnose than a broken nested button.
- **[Risk] Sibling native button temporarily carries a transient state class (e.g., `bg-secondary`) during menu open** → Mitigation: Filter out transient open/active state tokens if present or rely on clean base `.agy-button` tokens (`Project options` only toggles `aria-expanded="true"` rather than mutating `className` in current Antigravity).
- **[Risk] Running Antigravity desktop instance loads staged `ui-bundle.js` from `~/.scriptdeck/versions/<ver>/`** → Mitigation: Document in `tasks.md` to run `pnpm run build` and verify live injection (or re-stage/restart) so the updated `ui-bundle.js` is tested in Antigravity itself.
