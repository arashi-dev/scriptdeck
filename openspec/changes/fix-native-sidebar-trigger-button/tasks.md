# Tasks

## 1. Restore Native Hover Action Trigger & Unit Coverage

- [x] 1.1 Update `apps/antigravity/src/injector/button-mount.ts` to resolve `root` via `.group/header` (`[class*="group/header"]`) and `actionContainer` via `.absolute.right-1` (`[class*="absolute"][class*="right"]`), skip rows lacking `actionContainer` without falling back into `[data-testid="project-header"]`, remove duplicate or misplaced `.agy-scripts-trigger-btn` / `#agy-scripts-trigger-btn` elements outside `actionContainer`, insert the button as `actionContainer.firstChild`, and set `(header as HTMLElement).style.paddingRight = '88px'` idempotently; verify `pnpm --filter @scriptdeck/antigravity run lint` passes cleanly.
- [x] 1.2 Update trigger button construction in `apps/antigravity/src/injector/button-mount.ts` to mirror `className` from a native `.agy-button.agy-button-icon` sibling in `actionContainer` (with deterministic fallback to the full native `agy-button agy-button-icon ... h-6 w-6 ... hover:bg-sidebar-secondary` class string), append `agy-scripts-trigger-btn`, set `type="button"`, `tabindex="0"`, `data-no-drag=""`, `data-project`, `title`, and `aria-label` (`Run <project> scripts` / `Run package scripts`) without copying React/menu state attributes, render the `16x16` `fill="currentColor"` `terminal` SVG (`viewBox="0 -960 960 960"`), and keep updates idempotent while returning all mounted/reused buttons; verify `apps/antigravity/src/injector/styles.ts` preserves native `.agy-button.agy-button-icon` styling with zero overrides.
- [x] 1.3 Create `apps/antigravity/tests/button-mount.test.ts` testing: (a) insertion into `.absolute.right-1` before `Project options`, (b) sibling `.agy-button.agy-button-icon` class mirroring and fallback classes, (c) clean attributes (`data-no-drag`, `tabindex="0"`, excluded `id`/`aria-haspopup`/`aria-expanded`/`data-tooltip-id`) and `16x16` SVG, (d) idempotent `88px` right-padding and no-op re-mount behavior, (e) cleanup of duplicate/misplaced trigger buttons, and (f) skip behavior when `.absolute.right-1` is absent; verify `bun test apps/antigravity/tests/button-mount.test.ts` passes 100%.

## 2. Build, Suite & Live Antigravity Verification

- [x] 2.1 Run `pnpm run lint`, `pnpm test`, and `pnpm run build` to verify TypeScript 7 typechecking, `oxlint --type-aware`, all workspace test suites, and `dist/apps/antigravity/ui-bundle.js` bundle generation pass without errors.
- [x] 2.2 Verify live injection of the newly built `dist/apps/antigravity/ui-bundle.js` against Antigravity via `CdpBridge` (inspecting `[data-testid="project-header"]` rows) to confirm: `.agy-scripts-trigger-btn` sits as `firstChild` inside `.absolute.right-1` with computed `opacity: 0` when idle, `24px x 24px` sizing, `border-radius: 9999px` pill hover styling matching `Project options`, `paddingRight: 88px` on headers, and clicking opens `#agy-scripts-popover` without navigating the project row.

## Workflow follow-up

- Run `/openspec-verify-change` and `/openspec-archive-change` once implementation and live Antigravity verification pass.
