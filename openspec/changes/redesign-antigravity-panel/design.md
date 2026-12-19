# Design

## Context

See `proposal.md - Why`. ScriptDeck currently renders the same monolithic `ScriptDeckShell` (`apps/antigravity/src/shared/deck-shell.ts`) and `getDeckStyles()` (`apps/antigravity/src/shared/deck-styles.ts`) inside both the Antigravity Sidecar Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`, served via `plugin://`) and the MCP App (`ui://scriptdeck/deck.html`, rendered in an isolated iframe). Both surfaces compile into self-contained single-file HTML bundles via `bun build` (`apps/antigravity/scripts/build-ui.ts`) with zero runtime UI framework dependencies.

Key constraints grounded in the codebase and Antigravity runtime:
- `apps/core/src/server.ts` already implements `POST /api/scripts/:name/clear` and `POST /api/scripts/:name/reset`; no daemon endpoint additions are required.
- `apps/cli/src/daemon-client.ts` and `apps/cli/src/mcp-server.ts` do not yet expose `clearLogs`/`resetScript` helpers or app-only MCP tools.
- Antigravity's MCP App host injects SEP-1865 CSS variables (`--color-background-{primary,secondary,tertiary,inverse,disabled,info,danger,success,warning}`, `--color-text-{primary,secondary,tertiary,inverse,info,danger,success,warning,disabled}`, `--color-border-{primary,secondary,inverse,info,danger,success,warning}`, `--color-ring-{primary,info,danger,success,warning}`, `--font-sans`) via `hostContext.styles.variables` and `onhostcontextchanged`, and blocks/discards `localStorage` in isolated frames.
- Antigravity's Sidecar Web UI (`plugin://`) does not automatically run `applyHostStyleVariables()`, so any CSS variables or theme signals provided by the host frame must be probed and honored gracefully alongside neutral `--agy-*` / system fallbacks.
- Existing unarchived OpenSpec changes (`migrate-antigravity-native-ui`, `pin-current-project-tab`) are intentionally left untouched.

## Goals / Non-Goals

**Goals:**
- Make the Aux Pane (`~360–480px`) feel native to Antigravity in light, dark, and custom themes across both `sidecar-ui` and `mcp-app`.
- Eliminate destructive `innerHTML` rebuilds for script rows, duration ticks, and streaming logs so focus, hover, draft stdin, and scroll position stay intact.
- Ship inline `needs_interaction` quick-reply prompts (`Yes`/`No` detection + text reply), resizable/collapsible multi-tab log drawer with search/wrap/copy/follow-lock, workspace dropdown, global active-tasks popover, clear/reset actions, and keyboard navigation.
- Maintain zero external runtime UI dependencies and keep `sidecar-ui` and `mcp-app` bundles self-contained.

**Non-Goals:**
- Introducing a frontend framework (React/Preact/Solid) or external icon CDN.
- Building a separate wide master-detail layout for the Global MCP App view.
- Adding `.scriptdeck.yaml` policy editing controls (`GET/POST /api/config` toggles).
- Modifying `apps/core` REST/SSE routes or touching existing unarchived OpenSpec changes.

## Decisions

### 1. Zero-Dependency Modular Vanilla TS with Incremental DOM Patching
- **Decision**: Keep zero runtime UI dependencies and decompose `apps/antigravity/src/shared/` into cohesive modules:
  - `icons.ts` — 14–16px inline stroke SVG icons (Play, Stop, Restart, Logs, Star, StarFilled, Reset, Trash/Clear, Copy, Check, Search, ChevronDown, Pin, Wrap, Collapse, Maximize, Close, Refresh, ArrowDown) plus embedded ScriptDeck logo mark matching `assets/logo.svg`.
  - `prompt-utils.ts` — pure helper `detectBinaryPrompt(promptText)` returning `{ isBinary: boolean; defaultChoice: 'yes' | 'no' | null }` matching `[y/n]`, `[Y/n]`, `[y/N]`, `(y/n)`, `(Y/n)`, `(y/N)`.
  - `dom-patch.ts` — keyed patchers for script rows (create/reorder/patch changed attributes and slots without wiping unchanged inputs or buttons), duration tick updater (patches only `[data-duration]` text nodes), and incremental log output renderer (appends new line nodes when only appending, full filtered re-render only on filter/tab switch/clear/wrap change).
  - `storage.ts` *(tiny helper)* — safe `readPref`/`writePref` wrapping `localStorage` in `try/catch` with an in-memory `Map` fallback for isolated MCP App iframes.
- **Rationale**: Keeps single-file HTML bundles tiny and instant, avoids pulling a framework dependency into `apps/antigravity`, and fixes every real jank bug directly (stdin focus loss, 1s timer flicker, log scroll snapping).
- **Alternative Considered**: Adding Preact (`~3–4 KB`). Rejected because existing tests use lightweight mock DOM objects (`sidecar-ui.test.ts`), the panel has modest component count, and targeted DOM patching solves focus/scroll stability with zero new packages or toolchain churn.

### 2. Full SEP-1865 + `--agy-*` Seamless Theme Token Layer
- **Decision**: Rewrite `deck-styles.ts` semantic tokens (`--sd-*`) to bind directly to every SEP-1865 variable (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`), falling back to `--agy-*` tokens (`--agy-bg`, `--agy-border`, `--agy-text-main`, `--agy-text-muted`) and finally neutral low-saturation light/dark hues matching Antigravity's native Aux Pane surface. Avoid saturated blue-tinted slate defaults, heavy drop shadows on main chrome, or card-inside-card clutter; use 1px hairline dividers (`--sd-border-subtle`), compact 24–28px transparent icon buttons with subtle hover wash, and `--color-ring-primary` `:focus-visible` outlines. Reserve soft floating shadow elevation strictly for dropdown/popover menus.
- **Sidecar `plugin://` theme probe**: During implementation, extend the existing opt-in diagnostic hook in `sidecar-ui/main.ts` (`?debugHostContext=1` / `__SCRIPTDECK_DEBUG_HOST_CONTEXT__`) to log computed CSS custom properties (`--color-*`, `--agy-*`, `--vscode-*`) and `data-theme`/class attributes present inside Antigravity's real `plugin://` frame, and wire any observed host theme signal cleanly without hardcoding assumptions.
- **Rationale**: Directly fulfills seamless integration ("users must not feel they opened a separate plugin") across both light/dark and custom user themes.

### 3. Single-Row Toolbar: Pinned Workspace Dropdown + Global Status Pill Popover
- **Decision**: Replace the horizontal `.sd-projects-strip` with a compact single-row toolbar (`flex: 1` filter input + `auto` workspace dropdown trigger button).
  - The trigger shows `[pin] <label> [v]` plus a tiny severity dot (`failed` > `needs_interaction`) when a *non-selected* workspace needs attention.
  - The dropdown menu uses `state.getOrderedProjects()` so the pinned workspace (from existing `pinnedProjectKey` / `pinnedProjectSource`) sits first at index 0 with a pin icon, followed by all other workspaces with ecosystem tag and live status badge counts. A filter input appears inside the dropdown once `projects.length > 4`.
  - Clicking the header `#sd-global-pill` toggles a cross-workspace **Active & Attention Popover** listing all `failed`, `needs_interaction`, and `running` tasks grouped by severity/workspace with direct Logs, Stop/Restart, Reset, and Jump-to-workspace buttons.
- **Rationale**: Saves ~36px of permanent vertical height in a ~380px Aux Pane, eliminates horizontal scrollbar clutter, scales from 1 to 50 workspaces, and makes the header status pill genuinely actionable.

### 4. Resizable Stacked Split Drawer with Safe Persistence
- **Decision**: Track `drawerMode: 'split' | 'collapsed' | 'maximized'` and `splitRatio` (default `0.44`, clamped to `[0.22, 0.78]`, respecting minimum heights of `110px` for scripts and `120px` for logs) in `ScriptDeckState`.
  - Use a 6px hit-target pointer drag handle (`pointerdown` / `pointermove` / `pointerup` with `setPointerCapture`) displaying a subtle 1px divider that highlights on hover/drag.
  - `collapsed` keeps the tab bar visible (single 30px strip docked at the bottom) so users can return to logs in 1 click without losing open tabs.
  - `maximized` hides the scripts list scroll area and gives logs 100% of `.sd-main`.
  - Closing the last log tab hides both the drawer and drag handle so scripts regain 100% height.
  - Store `splitRatio` and `logWrap` via the safe storage helper (`localStorage` in `sidecar-ui`, in-memory fallback in `mcp-app`).

### 5. Incremental Log Console with Search, Wrap, Copy, and Follow-Lock
- **Decision**: Keep separate persistent child containers inside `#sd-logs-pane` (tab strip, toolbar with search/wrap/copy/clear/collapse/max, scroll viewport, floating `Jump to latest` pill, and persistent stdin form) created once when the drawer mounts and updated selectively instead of replacing `pane.innerHTML` on every status tick.
  - Track `followScroll` per tab via a `scroll` listener (`scrollHeight - scrollTop - clientHeight <= 24`).
  - Maintain `renderedLineCount` per tab/filter signature: if lines only appended and no filter/tab/clear/wrap changed, append only the new `<span class="sd-log-line">` nodes via `DocumentFragment` so scroll position and text selection stay stable.
  - Keep ANSI rendering safe via existing `ansiToHtml()` escaping.
  - When `logSearch` is active, filter visible lines case-insensitively and show a compact match count; clearing search restores the full buffered tail (`MAX_LOG_LINES_PER_TAB = 1500`).

### 6. Inline `needs_interaction` Prompt Card & Keyboard Navigation
- **Decision**: When a script row has `status === 'needs_interaction'`, render an inline `.sd-prompt-card` inside that row showing `s.prompt` (or `"Waiting for input..."` fallback).
  - If `detectBinaryPrompt(s.prompt)` matches, render `Yes` (sending `y\n`) and `No` (sending `n\n`) buttons, visually emphasizing the default capitalized option (`[Y/n]` highlights `Yes`, `[y/N]` highlights `No`).
  - Always include a compact inline reply input (`<input data-prompt-input="...">`) + `Send` button inside the card; preserve its draft value and focus across duration/status ticks during incremental patching!
- **Keyboard shortcuts** (global `keydown` listener on `document` / `root`, ignoring text inputs except `Escape` and `Enter` in their own forms):
  - `/` or `Cmd/Ctrl+K`: focus `#sd-search-input` (and select text).
  - `ArrowDown` / `ArrowUp`: move `selectedScriptName` through visible filtered rows and `scrollIntoView({ block: 'nearest' })`.
  - `Enter`: run selected script if idle/stopped/failed/success; open or focus its log tab if running/`needs_interaction`.
  - `Shift+Enter`: restart selected script.
  - `Escape`: priority order -> close open dropdown/popover -> clear active script/log search -> exit `maximized` drawer mode.

### 7. Transport Parity & Native URL Preview
- **Decision**:
  - Extend `DeckTransport` with optional `clearLogs(name, project)` and `resetScript(name, project)`.
  - Wire both in `apps/antigravity/src/sidecar-ui/main.ts` to existing `POST /api/scripts/:name/clear` and `POST /api/scripts/:name/reset` (passing `X-ScriptDeck-Source: ui-browse`? No — `clear` and `reset` are user-initiated script actions, matching `run`/`stop`/`restart`).
  - Add `openUrl(url)` in `sidecar-ui/main.ts` using `window.open(url, '_blank', 'noopener,noreferrer')`.
  - Add `clearLogs()` and `resetScript()` to `apps/cli/src/daemon-client.ts`, and register app-only MCP tools `scriptdeck_clear_logs` and `scriptdeck_reset_script` (`_meta.ui.visibility: ['app']`) in `apps/cli/src/mcp-server.ts`.
  - In `apps/antigravity/src/mcp-app/main.ts`, wire `clearLogs`, `resetScript`, and upgrade `openUrl` to attempt `com.google.antigravity/toggle-aux-pane` with `{ tabType: 'browserView', uri: url }` (using the SDK's generic request method when supported) and fall back cleanly to `client.openLink({ url })` if `-32601` or `isError` is returned.

## Risks / Trade-offs

- **Sidecar `plugin://` may not expose any CSS variables to the iframe** → Mitigation: Run the live theme probe early in implementation; if none are injected, tune neutral light/dark defaults to Antigravity's actual Aux Pane background/border colors and document the finding.
- **Incremental DOM patching is easier to subtly desync than full re-render** → Mitigation: Keep pure HTML generators for initial/template snapshots alongside small keyed patch helpers with explicit unit tests verifying focus preservation, duration-only ticks, prompt-draft preservation, and log append + `followScroll`.
- **`mcp-app` mock SDK request signature for `com.google.antigravity/toggle-aux-pane`** → Mitigation: Guard with optional capability/method check (`typeof client.request === 'function'`), handle rejections and `{ isError: true }` cleanly, and always fall back to `openLink()`.
- **Existing `sidecar-ui.test.ts` mock DOM assumptions** → Mitigation: Keep `createMockDocument()` compatibility in mind and expand the mock helper cleanly (or use real lightweight DOM helpers) while preserving existing transport, pinning, scroll, and bundle checks.
- **High-frequency log bursts (>100 lines/sec)** → Mitigation: Buffer incoming log entries and flush DOM appends on `requestAnimationFrame` (with synchronous fallback in non-browser/test environments).

## Open Questions

- Exact CSS custom properties or `data-theme` attributes (if any) that Antigravity's `plugin://` host injects into the Sidecar Web UI iframe — to be verified via the opt-in diagnostic probe in Task 1.1 before finalizing the fallback palette values.
