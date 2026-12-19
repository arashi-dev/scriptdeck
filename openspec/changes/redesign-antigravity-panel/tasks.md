# Tasks

## 1. Host Theme Probe & Transport Parity Foundation

- [ ] 1.1 Extend the opt-in diagnostic probe in `apps/antigravity/src/sidecar-ui/main.ts` (`?debugHostContext=1` / `__SCRIPTDECK_DEBUG_HOST_CONTEXT__`) to log computed CSS custom properties (`--color-*`, `--agy-*`, `--vscode-*`) and `documentElement` theme classes/attributes inside Antigravity's `plugin://` Aux Pane frame; record observed theme signals so fallback hues match the host surface accurately.
- [x] 1.2 Add `clearLogs(scriptName, project)` and `resetScript(scriptName, project)` methods to `apps/cli/src/daemon-client.ts` calling existing `POST /api/scripts/:name/clear` and `POST /api/scripts/:name/reset`, and verify `@scriptdeck/cli` builds and passes typecheck.
- [x] 1.3 Register app-only MCP tools `scriptdeck_clear_logs` and `scriptdeck_reset_script` (`_meta.ui.visibility: ['app']`) with handlers in `apps/cli/src/mcp-server.ts`, add unit tests in `apps/cli/tests/mcp-server.test.ts` covering both tools, and verify `bun test` passes for those cases.

## 2. Shared Icons, Prompt Detection, Storage, and Antigravity Design Tokens

- [x] 2.1 Create `apps/antigravity/src/shared/icons.ts` with uniform 14–16px inline stroke SVG icon helpers (play, stop, restart, logs, star/star-filled, reset, clear/trash, copy, check, search, chevron-down, pin, wrap, collapse, maximize, close, refresh, arrow-down) plus the ScriptDeck brand mark matching `apps/antigravity/assets/logo.svg`, and verify clean TypeScript compilation with no raw Unicode icon symbols left in shared UI helpers.
- [x] 2.2 Create `apps/antigravity/src/shared/prompt-utils.ts` implementing `detectBinaryPrompt()` for `[y/n]`, `[Y/n]`, `[y/N]`, `(y/n)`, `(Y/n)`, and `(y/N)` patterns (returning `isBinary` and `defaultChoice`) and `apps/antigravity/src/shared/storage.ts` providing safe `readPref`/`writePref` backed by `localStorage` with an in-memory fallback; add unit tests in `apps/antigravity/tests/shared-ui.test.ts` covering prompt variants and throwing/missing storage.
- [x] 2.3 Rewrite `apps/antigravity/src/shared/deck-styles.ts` to bind `--sd-*` to the full SEP-1865 CSS variable set (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`), chaining fallbacks through `--agy-*` and neutral light/dark defaults matching Antigravity's flat Aux Pane chrome (1px hairline dividers, compact 24–28px hover-wash icon buttons, subtle live status dot pulse, `:focus-visible` rings, slim scrollbars, dropdown/popover elevation, split handle, inline prompt card, and log wrap/no-wrap modes); verify stylesheet assertions in `apps/antigravity/tests/shared-ui.test.ts` pass.

## 3. State, Zero-Jank Patching, and Aux Pane Shell Redesign

- [x] 3.1 Extend `apps/antigravity/src/shared/state.ts` with `drawerMode` (`'split' | 'collapsed' | 'maximized'`), `splitRatio`, `logSearch`, `logWrap`, `workspaceMenuOpen`, `workspaceSearch`, `activeTasksMenuOpen`, `selectedScriptName`, `pendingActions` set, per-tab rendered-line tracking helpers, and a cross-workspace `getAttentionTasks()` / `getBackgroundAttentionSeverity()` helper; add unit tests in `apps/antigravity/tests/shared-ui.test.ts` covering state transitions and severity ordering (`failed` > `needs_interaction` > `running`).
- [x] 3.2 Create `apps/antigravity/src/shared/dom-patch.ts` implementing incremental keyed script-row patching (preserving unchanged prompt input focus/drafts and action buttons), duration-only tick updates (`[data-duration]` nodes), and append-only ANSI log line rendering with `DocumentFragment` + `requestAnimationFrame` coalescing (synchronous fallback in non-browser/test environments); add unit tests in `apps/antigravity/tests/shared-ui.test.ts` covering duration-only ticks, prompt-draft preservation, and append vs. filter re-render behavior.
- [x] 3.3 Refactor `apps/antigravity/src/shared/deck-shell.ts` for the redesigned Aux Pane layout:
  - Header with embedded brand mark, clickable `#sd-global-pill` toggling the cross-workspace **Active & Attention Popover** (Logs, Stop/Restart, Reset, Jump to workspace), Refresh, and conditional Stop All.
  - Single-row toolbar pairing the **pinned workspace dropdown** (pinned workspace at index 0, search input shown when `>4` workspaces, live counts, ecosystem tag, background attention dot on trigger) with the script filter input.
  - Script rows with SVG icons, runner badge, favorite star, command preview, optional `description` subtitle, `exit <code>` badge for completed/failed runs, clickable exposed URL pills, optimistic pending/disabled spinner state, Reset button for non-running statuses, and inline amber prompt card (`Yes`/`No` quick replies + inline stdin form).
  - Persistent multi-tab log drawer with 6px pointer drag handle (clamped ratio with min heights), Collapse/Maximize toggles, in-log search filter with match count, Wrap toggle, Copy logs button, Clear logs button, `followScroll` listener pausing auto-scroll on scroll-up with floating **Jump to latest** button, and persistent `#sd-stdin-form` that never resets on status ticks.
  - Keyboard navigation (`/`, `Ctrl/Cmd+K`, `ArrowUp`/`ArrowDown`, `Enter`, `Shift+Enter`, `Escape` unwinding popovers -> filters -> maximized mode) and subtle bottom key-hint bar.
  - Update `apps/antigravity/tests/sidecar-ui.test.ts` (and `shared-ui.test.ts`) to verify dropdown pinning/search/background dot, active-tasks popover, prompt card Yes/No vs. free-form behavior, clear/reset actions, pending double-submit guard, stdin draft preservation across status updates, follow-lock/jump-to-latest, split drawer modes, and keyboard shortcuts.

## 4. Entry Point Wiring (`sidecar-ui` & `mcp-app`)

- [x] 4.1 Wire `clearLogs`, `resetScript`, and `openUrl` (`window.open(url, '_blank', 'noopener,noreferrer')`) in `apps/antigravity/src/sidecar-ui/main.ts`, keeping `X-ScriptDeck-Source: ui-browse` strictly on passive reads (`getScripts`, `getLogs`) and not on user actions (`clear`, `reset`); update and verify `apps/antigravity/tests/sidecar-ui.test.ts`.
- [x] 4.2 Wire `clearLogs` (`scriptdeck_clear_logs`), `resetScript` (`scriptdeck_reset_script`), and native URL preview in `apps/antigravity/src/mcp-app/main.ts` (attempting `com.google.antigravity/toggle-aux-pane` with `{ tabType: 'browserView', uri: url }` when supported and falling back to `client.openLink({ url })`); update and verify `apps/antigravity/tests/mcp-app.test.ts`.

## 5. Integration Verification

- [x] 5.1 Run full build (`pnpm --filter @scriptdeck/antigravity build` and workspace build), `typecheck`, `lint`, and test suites across `@scriptdeck/antigravity` and `@scriptdeck/cli` to confirm both self-contained bundles (`sidecar-ui/index.html`, `mcp-app.html`) build cleanly with zero external CDN tags and all tests pass.
- [ ] 5.2 Manually verify both `sidecar-ui` and `mcp-app` inside Antigravity's Aux Pane across dark and light themes: confirm native theme blending (zero "separate plugin" feel), pinned workspace dropdown + search + background attention dot, clickable global status pill popover, inline `[y/N]` prompt card, resizable/collapsible/maximized log drawer, stdin focus preservation under live updates, clear/reset parity, `browserView` URL preview fallback, and keyboard shortcuts.

## Workflow follow-up

- Run `openspec validate redesign-antigravity-panel` after implementation is complete and before archiving.
- Archive the change with `openspec-archive-change` once verification passes.
