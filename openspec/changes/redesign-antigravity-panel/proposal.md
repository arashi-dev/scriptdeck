# Proposal

## Why

The current native ScriptDeck panel (`deck-shell.ts` / `deck-styles.ts`) looks and behaves like a utilitarian third-party plugin rather than a native Antigravity pane: it uses raw Unicode glyph buttons (`▶ ⏹ ↻ >_ ★ ☆ ×`), drops the old popover's inline prompt reply card and keyboard navigation, suffers disruptive full-`innerHTML` re-renders (losing stdin input focus, hover state, and log scroll position), wastes horizontal space with a scrolling workspace chip strip in narrow Aux Panes, and hides backend capabilities that already exist (`clear`, `reset`, exit codes, descriptions). Redesigning the panel around an ultra-focused Antigravity-native Aux Pane layout makes discovering, running, responding to, and inspecting scripts feel built directly into Antigravity.

## What Changes

- **Native Antigravity Design System & Seamless Theming**:
  - Replace hardcoded slate accents and raw Unicode glyphs with a unified inline stroke SVG icon system, header brand mark (`assets/logo.svg`), flat native Aux Pane chrome, 1px hairline dividers, compact 24–28px hover-wash controls, tabular numerals, and accessible focus-visible rings.
  - Bind `--sd-*` semantic tokens to the full SEP-1865 CSS variable set provided by Antigravity (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`), chaining fallbacks through `--agy-*` tokens and neutral light/dark defaults so custom Antigravity themes adapt live without visual mismatch.
  - Verify and honor any host CSS theme variables / signals delivered to the `sidecar-ui` (`plugin://`) Aux Pane frame during implementation.
- **Ultra-Focused Aux Pane Layout (`~360–480px`)**:
  - Consolidate workspace switching and script filtering into a single compact toolbar row featuring a **pinned workspace dropdown** (anchored current workspace first, live status counts, ecosystem labels, search once `>4` workspaces, subtle attention dot when another workspace needs attention) alongside the filter input.
  - Turn the header global status pill (`N running · M failed`) into an interactive **cross-workspace active tasks popover** for 1-click stop, restart, reset, log view, or workspace jump across repos.
  - Replace the fixed 46% log split with a **resizable stacked split drawer** featuring a pointer drag handle, 1-click Collapse / Maximize toggles, and full-height scripts when no log tab is open (persisting split ratio and wrap preference in `localStorage` where available, degrading cleanly to in-memory inside isolated MCP App iframes).
- **Zero-Jank Incremental Rendering & Optimistic Controls**:
  - Replace destructive full-container `innerHTML` re-renders with keyed/incremental DOM updates so the 1s duration timer updates only duration nodes, status updates never wipe `#sd-stdin-input` focus or draft text, and new log chunks append without resetting scroll.
  - Add in-flight pending/disabled spinner feedback on `run`, `stop`, `restart`, `clear`, and `reset` actions to prevent accidental double-triggers.
- **Inline Interactions, Log Console & Keyboard Navigation**:
  - Render an inline amber interaction card on `needs_interaction` script rows displaying `s.prompt`, automatic 1-click **Yes** / **No** quick-reply buttons when `[y/n]`, `[Y/n]`, `[y/N]`, or `(y/n)` prompts are detected (sending `y\n` / `n\n`), and an inline text input for free-form replies.
  - Show exit codes on non-zero/completed runs, render script `description` metadata alongside commands, and expose **Clear logs** (`POST /api/scripts/:name/clear`) and **Reset status** (`POST /api/scripts/:name/reset`) controls.
  - Upgrade the multi-tab log console with in-log text search/filter, line wrap toggle, copy-logs button, and `followScroll` auto-scroll pause with a **Jump to latest** button.
  - Add keyboard navigation (`/` or `Cmd/Ctrl+K` to focus script filter, `Up`/`Down` to select rows, `Enter` to run idle or open/toggle logs for running scripts, `Shift+Enter` to restart, `Esc` to close popovers, clear filters, or collapse active overlays).
  - Add matching app-only MCP tools (`scriptdeck_clear_logs`, `scriptdeck_reset_script`) and `DaemonClient` helpers so `mcp-app` keeps full parity with `sidecar-ui`.
  - Unify exposed URL opening across both surfaces: attempt native Antigravity `browserView` side-pane preview (`com.google.antigravity/toggle-aux-pane`) for HTTP/HTTPS URLs in `mcp-app` `aux_pane`, falling back to `app.openLink()`, and add `openUrl` on the `sidecar-ui` transport.
- **Out of Scope**:
  - Separate wide master-detail layout for the Global MCP App view (keep one focused vertical Aux Pane design).
  - `.scriptdeck.yaml` policy editing UI (`GET/POST /api/config` toggles stay out of v1; existing `disallowed` / `AI Disabled` badges remain informational).
  - Modifying or archiving existing unarchived OpenSpec changes (`migrate-antigravity-native-ui`, `pin-current-project-tab`).

## Capabilities

### New Capabilities
- `antigravity-panel-ui`: Defines the redesigned Antigravity Aux Pane ScriptDeck panel covering seamless native theming, compact pinned workspace dropdown and global status popover, zero-jank incremental rendering, inline `needs_interaction` quick-reply prompts, resizable/collapsible multi-tab log console with search/wrap/follow-lock, clear/reset actions, keyboard navigation, and `sidecar-ui` / `mcp-app` parity.

### Modified Capabilities
*(None — avoids conflicting with unarchived delta specs in `migrate-antigravity-native-ui` and `pin-current-project-tab`.)*

## Impact

- **Antigravity UI (`apps/antigravity`)**:
  - `src/shared/deck-styles.ts`: Full SEP-1865 + `--agy-*` token layer, flat native Antigravity styling, slim scrollbars, live dot pulse animation, dropdown/popover styles, split handle, inline prompt card, focus-visible rings.
  - `src/shared/icons.ts` *(new)*: Uniform inline stroke SVG icon helpers plus embedded brand mark matching `assets/logo.svg`.
  - `src/shared/prompt-utils.ts` *(new)*: Yes/No prompt detection (`[y/n]`, `[Y/n]`, `[y/N]`, `(y/n)`).
  - `src/shared/dom-patch.ts` *(new)*: Incremental script-row patching, duration tick updater, and append-only ANSI log viewport updater with `followScroll`.
  - `src/shared/state.ts`: Add drawer layout state (`splitRatio`, `drawerMode: 'split' | 'collapsed' | 'maximized'`), popover open states, selected row key, per-script pending action set, log search/wrap preferences, and cross-workspace active list helpers.
  - `src/shared/deck-shell.ts`: Refactor around the compact single-row toolbar (`workspace dropdown + filter`), global active-tasks popover, resizable log drawer, inline prompt cards, clear/reset controls, log search/wrap/copy/jump-to-latest, and keyboard navigation.
  - `src/sidecar-ui/main.ts`: Wire `clearLogs`, `resetScript`, and `openUrl`; preserve opt-in host-context diagnostics to verify injected `plugin://` theme variables/signals.
  - `src/mcp-app/main.ts`: Wire `scriptdeck_clear_logs`, `scriptdeck_reset_script`, and `com.google.antigravity/toggle-aux-pane` (`browserView`) with `openLink()` fallback.
  - `tests/shared-ui.test.ts`, `tests/sidecar-ui.test.ts`, `tests/mcp-app.test.ts`: Expand coverage for new rendering, patching, prompt detection, keyboard/popover state, and transport parity.
- **CLI & MCP (`apps/cli`)**:
  - `src/daemon-client.ts`: Add `clearLogs()` and `resetScript()` methods calling existing daemon REST endpoints `POST /api/scripts/:name/clear` and `POST /api/scripts/:name/reset`.
  - `src/mcp-server.ts`: Add app-only tools `scriptdeck_clear_logs` and `scriptdeck_reset_script` (`visibility: ['app']`).
  - `tests/mcp-server.test.ts`: Add tests covering both app-only tools.
- **Core (`apps/core`)**:
  - No new backend endpoints required (`clear`, `reset`, `input`, `logs`, `events`, `projects`, `ps`, `favorites`, `update` already exist in `apps/core/src/server.ts`).
- **Screenshots (`scripts/capture-screenshots.mts`)**:
  - Optionally update screenshot capture selectors/views in a follow-up step if needed (no blocking dependency).
