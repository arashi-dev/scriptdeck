# Proposal

## Why

In the TypeScript 7 rewrite (`9dada0b`), `apps/antigravity/src/injector/button-mount.ts` regressed from Antigravity's native sidebar action bar integration. It queries `[data-tooltip-id="new-conversation-button"]` (which does not exist in Antigravity, where the link uses a random UUID `data-tooltip-id`), falls back to mounting inside `<button data-testid="project-header">`, and renders a bespoke `20x20` `h-5 w-5` button instead of Antigravity's native `24x24` `.agy-button.agy-button-icon` component — leaving the scripts terminal icon permanently visible when project rows are idle and visually inconsistent with `Project options` and `New Conversation in Project`.

## What Changes

- Restore mounting the sidebar scripts trigger button inside each project row's native hover action container (`.absolute.right-1` within `.group/header`) as the first child immediately preceding `Project options`, inheriting `opacity-0 group-hover/header:opacity-100 group-focus-within/header:opacity-100`.
- Remove the fallback that appends `<button>` inside `[data-testid="project-header"]` when `.absolute.right-1` is missing; instead skip incomplete rows until the sidebar `MutationObserver` re-runs and remove any stale or misplaced trigger buttons outside `.absolute.right-1`.
- Mirror Antigravity's native `.agy-button.agy-button-icon` component classes directly from a sibling native action button inside `.absolute.right-1` (with deterministic fallback to the native `agy-button agy-button-icon ... h-6 w-6 ... hover:bg-sidebar-secondary` class string when absent, such as in test harnesses), plus `data-no-drag=""`, `tabindex="0"`, and a `16x16` Material Symbol `terminal` SVG without React/menu state attributes.
- Restore idempotent `88px` right padding on `[data-testid="project-header"]` to clear all three action buttons (`[Scripts] [Project options] [New Conversation]`).
- Add unit test coverage (`apps/antigravity/tests/button-mount.test.ts`) for mounting, class mirroring, padding clearance, misplaced-button cleanup, and missing-action-bar handling.

## Capabilities

### New Capabilities

### Modified Capabilities
- `sidebar-scripts-trigger`: Require mirroring sibling native `.agy-button.agy-button-icon` classes with safe fallback, prohibit fallback mounting inside `[data-testid="project-header"]`, enforce idempotent misplaced-button cleanup and `88px` header clearance, and align project-scoped tooltip/accessibility labels.

## Impact

- `apps/antigravity/src/injector/button-mount.ts`: Rewrites `mountTriggerButtons()` and SVG template to mount inside `.absolute.right-1`, mirror native `.agy-button.agy-button-icon` classes, maintain `88px` right padding idempotently, and clean up misplaced/duplicate buttons.
- `apps/antigravity/src/injector/styles.ts`: Keeps `.agy-scripts-trigger-btn` baseline rules aligned without overriding native `.agy-button.agy-button-icon` hover/radius tokens.
- `apps/antigravity/tests/button-mount.test.ts`: New `bun:test` suite verifying sidebar trigger mounting behavior and preventing regressions.
- Build/runtime: Rebuilding `@scriptdeck/antigravity` updates `dist/apps/antigravity/ui-bundle.js` (and staged installs receive the fix on rebuild/release).
