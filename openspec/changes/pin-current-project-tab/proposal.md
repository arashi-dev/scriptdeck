# Proposal

## Why

When opening ScriptDeck from Antigravity's top-right toolbar button (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) while working inside a project chat, `ScriptDeckShell` falls back to `getProjects()[0]` unless a `?project=` query parameter is explicitly present. With many workspaces, users have to hunt horizontally for the project they are already working in and repeatedly lose track of it when scrolling across other project tabs.

## What Changes

- Resolve the active project once when the ScriptDeck panel opens (Option B: never auto-switch or re-pin mid-session while the panel is already open) using a layered resolver:
  1. Explicit host or deep-link signal (query params, `GET /` request context, or initial `postMessage` payload — verified first via a diagnostic spike inside our own sidecar).
  2. Daemon-tracked `lastActiveProject` recorded from authoritative agent/MCP requests (`?project=<path>`) so the panel still defaults to the most recently active project when the host sends no UI context.
  3. Non-pinned fallback (first project with active/running tasks, else `getProjects()[0]`) when no reliable signal exists.
- Pin the confidently resolved current project as a **sticky first tab** at index 0 of `.sd-projects-strip` (`position: sticky; left: 0`) with an opaque backing and subtle divider so it remains visible even while scrolling horizontally across other workspace tabs.
- Preserve full manual tab switching: clicking any other project tab moves the active highlight (`is-active`) without unpinning or snapping away from the user's chosen tab.
- Expose `lastActiveProject` cleanly from the core daemon (`GET /api/projects` and `sync` event payload) so both the Sidecar Web UI and MCP App views share the same pinned-tab behavior through `ScriptDeckShell`.
- Update `apps/antigravity/skills/scriptdeck/SKILL.md` only if the spike confirms `sidecar://scriptdeck/?project=<absPath>` forwards query parameters cleanly.

## Capabilities

### New Capabilities

- `active-project-pinning`: Resolves the active chat's workspace on panel open (without mid-session hijacking) and pins it as a sticky first workspace tab across horizontal scrolling while allowing free manual tab switching.

### Modified Capabilities

*(None — avoids conflicting with unarchived `migrate-antigravity-native-ui` delta specs for `script-menu-ui`, `sidecar-web-ui`, and `mcp-app-ui`.)*

## Impact

- **Core daemon (`apps/core`)**:
  - `src/server.ts`: Track `lastActiveProject` (canonical dir + metadata) on authoritative project-scoped API requests; expose it on `GET /api/projects` and `_buildSyncPayload()`.
  - `src/bridge-server.ts`: Temporary/opt-in diagnostic logging for the host-signal spike on `GET /` (inspecting only our own sidecar's incoming `req.url` and headers).
- **Antigravity UI (`apps/antigravity`)**:
  - `src/shared/state.ts`: Add `pinnedProjectKey` / `pinnedProjectSource` (session-locked on initial open) and ingest optional `lastActiveProject` from sync payloads.
  - `src/shared/deck-shell.ts`: Implement once-per-mount layered project resolution (Option B), sort the pinned project to index 0 of `#sd-projects-strip`, render pin marker/tooltip, and keep manual `selectProject()` free of overrides.
  - `src/shared/deck-styles.ts`: Add sticky pinned-chip styling (`.sd-project-chip-wrap.is-pinned` with `position: sticky; left: 0`, opaque `background: var(--sd-bg)`, `z-index`, subtle right divider, and subtle pin indicator).
  - `src/sidecar-ui/main.ts`: Accept candidate host/deep-link query parameters and initial host `postMessage` context confirmed by the spike.
  - `src/mcp-app/main.ts`: Forward `activeProject` / `lastActiveProject` cleanly into the shared pinning state on initial open.
- **Tests**:
  - `apps/core/tests/`: Verify `lastActiveProject` tracking rules (updated on authoritative project calls, ignored on default/non-authoritative fallback calls, included in `/api/projects` and `sync`).
  - `apps/antigravity/tests/`: Verify layered resolution order, Option B session-lock (no mid-session re-pinning), manual tab switching preserving the pinned first tab, non-pinning fallback when no signal exists, and sticky CSS/HTML rendering.
