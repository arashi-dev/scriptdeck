# Design

## Context

See `proposal.md - Why`. Current relevant architecture:

- **Sidecar Web UI** (`apps/antigravity/src/sidecar-ui/main.ts`): Served by `SidecarBridgeServer` (`apps/core/src/bridge-server.ts`) at `GET /` behind Antigravity's `plugin://` proxy (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`, `"show_in_toolbar": true`). On mount, it only reads `?project=` from `window.location.search`.
- **MCP App UI** (`apps/antigravity/src/mcp-app/main.ts`): Shares `ScriptDeckShell` and receives optional `activeProject` from `scriptdeck_command_deck`.
- **Shared Shell & Tab Strip** (`apps/antigravity/src/shared/deck-shell.ts`, `deck-styles.ts`): `bootstrap()` falls back to `this.state.matcher.getProjects()[0]`, and `renderProjectsBar()` renders all chips inside `.sd-projects-strip` (`display: flex; overflow-x: auto;`) with no pinned ordering or sticky CSS.
- **Core Daemon** (`apps/core/src/server.ts`): Already resolves `projectParam` via `_resolveTargetContext(proj)` returning `{ targetDir, authoritativeDir }`, and `ProjectResolver` already indexes `folderUri`, disk paths, `name`, and `id` from `~/.gemini/config/projects/*.json`. However, the daemon discards the last authoritative project after each request.
- **Unverified Host Contract**: Antigravity's public `sidecars.md` documentation does not specify whether `SIDECAR_UI_ENTRYPOINT_AUX_PANE` receives the active chat's workspace/project via URL query params, `GET /` headers, `document.referrer`, or `postMessage`.

## Goals / Non-Goals

**Goals:**
- Verify what context (if any) Antigravity v2.41+ sends to our own sidecar on toolbar open and `sidecar://` link click.
- Reliably resolve and lock the active project **once on open** (Option B: never hijack tabs mid-session).
- Keep the confidently resolved project pinned as a sticky left-most tab during horizontal tab scrolling across both Sidecar Web UI and MCP App views.
- Allow unrestricted manual tab switching while keeping the pinned tab anchored at slot 0 for one-click return.

**Non-Goals:**
- Mid-session auto-switching when the user changes chats while ScriptDeck is already open (explicitly excluded by Option B).
- Probing undocumented Antigravity internal RPCs, reading `~/.gemini/config/config.json`, or re-introducing CDP injection.
- Persisting user-pinned tabs to disk across restarts (pinning reflects the active session's detected project).
- Reworking the overall header or replacing the horizontal workspace chip strip with a dropdown.

## Decisions

### 1. Bounded Diagnostic Spike Before Finalizing Host-Signal Parsing
- **Decision**: Start implementation by temporarily inspecting only **our own** sidecar's incoming `GET /` URL/header keys (in `bridge-server.ts`) and iframe environment (`window.location.search`, `window.location.hash`, `document.referrer`, and initial `window.addEventListener('message', ...)` payloads in `sidecar-ui/main.ts`) when opened from the toolbar button and from a `sidecar://scriptdeck/?project=<path>` pill. Remove or gate debug logging behind an env flag once confirmed.
- **Rationale**: Public docs don't specify host-injected context on sidecar aux panes. Confirming real payloads avoids speculative parsing or dead code while keeping inspection strictly within documented, sanctioned boundaries of our own process.
- **Alternative Considered**: Assume `?workspaceUri=` or `postMessage` schema from blog posts and ship blind. Rejected because undocumented guesses silently fail and complicate maintenance.

### 2. Reuse `_resolveTargetContext().authoritativeDir` for Daemon `lastActiveProject`
- **Decision**: Add `lastActiveProject: { dir: string; labels: string[]; updatedAt: number } | null` on `ScriptRunnerServer`. Update it inside a single helper when a project-scoped REST request resolves with `authoritativeDir === true` (e.g., `/api/scripts`, `/api/scripts/:name/run`, `/api/scripts/:name/restart`, `/api/scripts/:name/stop`, `/api/scripts/:name/logs`, `/api/config`, `/api/favorites`). Do **not** update it for global/unscoped requests (`/api/projects`, `/api/ps`, `/api/health`, `/api/events`, or requests without a project parameter falling back to `workspaceDir`) or for `/api/view-state` / polling background reads where a user is merely browsing another tab — specifically, prioritize explicit project-scoped script actions and MCP-originated calls, or track `source` / exclude passive background calls if needed during implementation.
- **Expose on**:
  - `GET /api/projects` response: `{ projects, lastActiveProject }`
  - `sync` SSE/WS payload in `_buildSyncPayload()`: `{ ..., lastActiveProject }`
- **Note on `DeckTransport`**: Extend `listProjects()` return handling (or add optional `getLastActiveProject()` / widen `listProjects` result via a backward-compatible helper method `getBootstrapContext()`) so existing transport mocks returning `ProjectMetaInput[]` stay compatible without breaking tests.
- **Rationale**: `lastActiveProject` gives accurate defaults even if Antigravity sends zero context to the sidecar iframe, because agents running in the current chat already invoke `scriptdeck_*` MCP tools with `project: "<absPath>"`.
- **Alternative Considered**: Scanning `~/.gemini/antigravity/brain/<id>` modification times on disk. Rejected because transcript mtime reflects background writes (subagents, cron jobs), not which chat tab the user has focused.

### 3. Single Once-Per-Mount Resolution & Session Lock (Option B)
- **Decision**: Add pinning state to `ScriptDeckState`:
  - `pinnedProjectKey: string | null = null`
  - `pinnedProjectSource: 'host' | 'daemon' | null = null`
  - `hasResolvedInitialProject = false`
  - `lastActiveProject: { dir: string; labels?: string[]; updatedAt?: number } | null = null`
- During `ScriptDeckShell.bootstrap()`, once projects and optional `lastActiveProject` are ingested, run `resolveInitialProjectOnce()` **only when `!this.state.hasResolvedInitialProject`**:
  1. If explicit host/deep-link context was captured before mount (`initialProjectRef`): resolve canonical key via `ProjectMatcher`, set `activeProject`, `activeProjectKey`, `pinnedProjectKey`, `pinnedProjectSource = 'host'`.
  2. Else if `lastActiveProject?.dir` is present (and matches a known or valid project entry): register metadata in `ProjectMatcher`, set `activeProject`, `activeProjectKey`, `pinnedProjectKey`, `pinnedProjectSource = 'daemon'`.
  3. Else (weak fallback): pick the first project with active tasks (`status === 'running' || status === 'needs_interaction'`), else `getProjects()[0]`. Set `activeProject` / `activeProjectKey`, leave `pinnedProjectKey = null` and `pinnedProjectSource = null` so no unrelated project is falsely badged as pinned.
  4. Mark `this.state.hasResolvedInitialProject = true`.
- Late-arriving `sync` / `projects_changed` events and manual `selectProject()` calls never mutate `pinnedProjectKey` or `hasResolvedInitialProject`.
- **Alternative Considered**: Re-pinning dynamically when `sync` delivers a newer `lastActiveProject` or when the host fires a chat-switch event. Rejected per user decision (Option B).

### 4. Sticky Left-Edge CSS Chip in Existing `.sd-projects-strip`
- **Decision**: In `renderProjectsBar()`, when `pinnedProjectKey` matches a project entry, move that entry to index `0` of the rendered array and apply `.is-pinned` to `.sd-project-chip-wrap`:
  ```text
  +-------------------------------------------------------------------------+
  | [pin current-proj (2)] | proj-a  proj-b  proj-c  proj-d  ... --->       |
  |  .is-pinned wrapper    ^ opaque --sd-bg + right border/shadow           |
  +-------------------------------------------------------------------------+
  ```
- Styling in `deck-styles.ts`:
  - `.sd-project-chip-wrap.is-pinned`: `position: sticky; left: 0; z-index: 2; background: var(--sd-bg); padding-right: 6px; margin-right: 2px; border-right: 1px solid var(--sd-border);`
  - Subtle pin glyph (e.g., compact inline SVG or `aria-hidden` pin icon) inside the chip, plus `title` and `aria-label` noting `"Current project (pinned)"` (and `"Active chat project"` / `"Last active project"` based on `pinnedProjectSource`).
- **Rationale**: Pure CSS `position: sticky; left: 0` inside the existing horizontal scroll container requires zero extra layout state, avoids JS scroll synchronization jitter, and renders identically across Sidecar Web UI and MCP App views.
- **Alternative Considered**: Splitting into two sibling flex containers (pinned slot outside scroll container). Also viable, though `position: sticky` inside `.sd-projects-strip` handles single-tab/no-overflow cases cleanly with a single `role="tablist"` container.

### 5. Manual Tab Switching & Opaque Backing Guarantee
- `.sd-project-chip.is-active` uses translucent `background: var(--sd-accent-soft)`. Because the opaque `background: var(--sd-bg)` sits on the outer `.sd-project-chip-wrap.is-pinned` wrapper, scrolled tabs never bleed underneath even when the pinned tab is active or inactive.
- `selectProject(projectRef)` continues to update only `activeProject` / `activeProjectKey` and scroll offsets; clicking any other tab leaves `pinnedProjectKey` anchored at index 0.

### 6. Host Signal Integration (Confirmed via Spike)
- **Confirmed Finding (Task 1.1):** On Antigravity v2.41.1, opening ScriptDeck from the toolbar button requests `GET /?token=...&conversationId=<uuid>` on the sidecar bridge, and clicking `sidecar://scriptdeck/?project=<path>` forwards `?project=` intact.
- **Resolution Wiring:** `SidecarBridgeServer` resolves `conversationId` server-side via the documented `ConversationService/GetConversation` API (`apps/core/src/host-context.ts`, cached per immutable `metadata.projectId`, 800ms timeout, loopback-only, preferring `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` with live-PID `hub_*.json` fallback) and injects `window.__SCRIPTDECK_HOST_PROJECT_ID__` into the served HTML whenever `?project=` is absent. No CSRF tokens or LS addresses ever reach the browser, and `ProjectMatcher` already maps `projectId` UUIDs via `ProjectResolver`.
- **Deep Link Documentation:** `apps/antigravity/skills/scriptdeck/SKILL.md` documents `sidecar://scriptdeck/?project=<workspace-absolute-path>` for explicit project-scoped chat pills.

## Risks / Trade-offs

- **Antigravity sends no workspace/conversation signal to toolbar-launched sidecars** → Mitigated by daemon-tracked `lastActiveProject` from authoritative MCP/REST requests and optional `sidecar://scriptdeck/?project=...` deep links.
- **Manual UI browsing updates `lastActiveProject` if REST calls from the Sidecar UI itself trigger it** → Mitigated by distinguishing agent/explicit actions or skipping `/api/scripts` reads if desired; in particular, `DeckTransport` sidecar requests can pass an optional header or query flag (e.g. `X-ScriptDeck-Source: ui-browse`) or simply restrict `lastActiveProject` updates to non-passive/explicit calls so switching tabs to peek at another repo doesn't poison the next panel open.
- **Multiple Antigravity windows open simultaneously** → `lastActiveProject` reflects whichever authoritative request ran most recently; acceptable best-effort fallback when the host sends no per-pane context, and always overridden by an explicit host/deep-link signal.
- **Long pinned project name eating horizontal space in a narrow aux pane** → Mitigated by existing `max-width: 220px` (or slightly tighter `max-width: 170px` on `.is-pinned .sd-project-chip` with ellipsis overflow) so adjacent scrollable tabs stay clickable.
- **Translucent chip tint letting scrolled tabs bleed behind sticky chip** → Mitigated by setting opaque `background: var(--sd-bg)` on `.sd-project-chip-wrap.is-pinned`.
