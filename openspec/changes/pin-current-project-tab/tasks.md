# Tasks

## 1. Host-Signal Diagnostic Spike

- [x] 1.1 Add opt-in diagnostic logging (gated behind `SCRIPTDECK_DEBUG_HOST_CONTEXT=1`) to `apps/core/src/bridge-server.ts` for incoming `GET /` URL/query/header keys and to `apps/antigravity/src/sidecar-ui/main.ts` for `window.location.search`, `window.location.hash`, `document.referrer`, and initial `window` `message` events; rebuild and record what Antigravity actually sends when clicking the toolbar button with a chat open and when clicking a `sidecar://scriptdeck/?project=<path>` link.

## 2. Core Daemon `lastActiveProject` Tracking

- [x] 2.1 Track `lastActiveProject` (`{ dir, labels, updatedAt } | null`) in `apps/core/src/server.ts` whenever an authoritative project-scoped REST call (`authoritativeDir === true`) completes, ignoring unscoped/default-workspace fallback calls and passive Sidecar UI browsing calls; expose `lastActiveProject` in `GET /api/projects` and `_buildSyncPayload()` (`sync` SSE/WS event).
- [x] 2.2 Add tests in `apps/core/tests/server.test.ts` (or a focused daemon test file) covering authoritative updates, non-authoritative fallback preservation, Sidecar UI browse suppression, and presence of `lastActiveProject` in both `GET /api/projects` and `sync` payloads; verify `@scriptdeck/core` tests pass.

## 3. Shared State, Once-Per-Mount Resolution, and Sticky Pinned Tab UI

- [x] 3.1 Extend `apps/antigravity/src/shared/state.ts` with `pinnedProjectKey`, `pinnedProjectSource` (`'host' | 'daemon' | null`), `hasResolvedInitialProject`, and `lastActiveProject` ingestion in `applySyncSnapshot()`, plus a helper returning the ordered workspace list with the pinned project moved to index 0 when resolved.
- [x] 3.2 Update `DeckTransport` and `ScriptDeckShell` in `apps/antigravity/src/shared/deck-shell.ts` to ingest optional `lastActiveProject`, execute once-per-mount layered resolution (host/deep-link signal → daemon `lastActiveProject` → non-pinned active/first fallback) locking `pinnedProjectKey` for the session (Option B), render the pin indicator/tooltip on `.sd-project-chip-wrap.is-pinned`, and keep manual `selectProject()` free to switch tabs without changing the pin.
- [x] 3.3 Add sticky pinned-chip CSS in `apps/antigravity/src/shared/deck-styles.ts` (`.sd-project-chip-wrap.is-pinned` with `position: sticky; left: 0; z-index: 2; background: var(--sd-bg);` plus right divider and compact max-width) ensuring scrolling chips never bleed underneath translucent active tints.
- [x] 3.4 Add unit tests in `apps/antigravity/tests/shared-ui.test.ts` and `apps/antigravity/tests/sidecar-ui.test.ts` verifying layered resolution priority, non-pinning fallback when no reliable signal exists, Option B session-lock against mid-session `sync` updates, manual tab switching keeping the pinned chip at index 0, and sticky CSS/HTML marker output; verify `@scriptdeck/antigravity` tests pass.

## 4. Entry Point Wiring & Skill Update

- [x] 4.1 Wire `apps/antigravity/src/sidecar-ui/main.ts` to pass any host/deep-link signal confirmed in Task 1.1 (plus existing `?project=`) as the initial host project ref before `shell.mount()`, pass optional `X-ScriptDeck-Source: ui-browse` on sidecar browse fetches so tab peeking does not overwrite `lastActiveProject`, and verify `apps/antigravity/tests/sidecar-ui.test.ts` passes.
- [x] 4.2 Wire `apps/antigravity/src/mcp-app/main.ts` to forward `activeProject` / `lastActiveProject` into the shared pinning state on initial open (without breaking `ontoolresult` after mount), and verify `apps/antigravity/tests/mcp-app.test.ts` passes.
- [x] 4.3 If Task 1.1 confirms `sidecar://scriptdeck/?project=<absPath>` preserves query params, document project-scoped deep links in `apps/antigravity/skills/scriptdeck/SKILL.md` and remove temporary un-gated spike logs (keeping only clean opt-in debug logging if helpful).

## 5. Integration Verification

- [x] 5.1 Rebuild the monorepo (`build` / UI bundle) and run `typecheck`, `lint`, and test suites across affected packages (`@scriptdeck/core`, `@scriptdeck/antigravity`, `@scriptdeck/cli`) to confirm zero regressions.
- [ ] 5.2 Manually verify inside Antigravity with multiple workspaces: open ScriptDeck from the toolbar button inside a project chat, confirm the current project opens pinned at slot 0, scroll horizontally across other tabs to confirm the pinned tab stays stuck at the left edge without bleed-through, click another tab to confirm switching works while the pinned tab stays anchored, and click the pinned tab to jump straight back.

## Workflow follow-up

- Run `openspec validate pin-current-project-tab` after implementation is complete and before archiving.
- Archive the change with `openspec-archive-change` once verification passes.
