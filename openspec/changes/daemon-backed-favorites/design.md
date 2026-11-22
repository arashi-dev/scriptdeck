# Design

## Context

The Antigravity Script Menu previously relied on the renderer's `window.localStorage` to store favorite script selections. Because the Antigravity desktop workbench is served by an internal Language Server binding to dynamic ephemeral loopback ports (`https://127.0.0.1:<port>`), Chromium's origin partitioning wipes `localStorage` across IDE launches. See `proposal.md` for motivation.

## Goals / Non-Goals

**Goals:**
- Provide durable disk-backed favorite script persistence in the daemon that survives IDE restarts, port changes, and window reloads.
- Keep user project repositories 100% clean (no `.gemini` or `.favorites` files committed or added to user worktrees).
- Seamlessly enrich `GET /api/scripts` with an `isFavorite: boolean` flag so the UI popover requires zero additional roundtrips during initial render.
- Expose clear REST endpoints for favorite querying and toggling (`POST /api/scripts/:name/favorite`, `GET /api/favorites`).
- Implement optimistic UI updates in the popover while preserving scroll position (`scrollTop`).
- Automatically migrate any legacy `window.localStorage` favorites to the daemon on initial connect.

**Non-Goals:**
- Cloud synchronization across multiple physical devices.
- Custom manual drag-and-drop ordering (sorting remains: favorites first, then alphanumerically).

## Decisions

### Decision 1: Dedicated `FavoritesStore` in Daemon
- **Choice**: Implement `FavoritesStore` in `src/favorites-store.js` instantiated by `ScriptRunnerServer`.
- **Storage Location**:
  - Primary: `~/.gemini/antigravity/sidecar_data/antigravity-script-menu/data/favorites.json`.
  - Fallback: `~/.gemini/antigravity/plugin_data/antigravity-script-menu/favorites.json`.
  - Directory is created recursively on startup if missing.
- **Atomic Persistence**:
  - Serializes JSON and writes to a temporary sibling file (`favorites.json.tmp`) before renaming to `favorites.json` to prevent corruption during sudden power loss or process termination.
- **Keying Scheme**:
  - Keyed primarily by normalized absolute project root directory (`normalizeDiskPath(dir)`) with label alias indexing to support both path-based and label-based lookups from `ProjectResolver`.

### Decision 2: REST API Contracts
- **Enriched `GET /api/scripts?project=...`**:
  ```json
  {
    "project": "antigravity-script-menu",
    "dir": "e:\\arash\\dev\\projects\\antigravity-script-menu",
    "packageManager": { "name": "npm" },
    "scripts": [
      {
        "name": "build",
        "command": "node -e ...",
        "status": "idle",
        "durationMs": null,
        "exitCode": null,
        "pid": null,
        "isFavorite": true
      }
    ]
  }
  ```
- **Toggle Endpoint `POST /api/scripts/:name/favorite`**:
  - Query parameter: `?project=<project>`
  - Optional JSON Body: `{ "isFavorite": boolean }` (if omitted, toggles current state).
  - Response (200): `{ "ok": true, "script": "build", "project": "...", "isFavorite": true, "favorites": ["build", "test"] }`
- **Query Endpoint `GET /api/favorites?project=...`**:
  - Response (200): `{ "project": "...", "favorites": ["build", "test"] }`

### Decision 3: Optimistic UI & Scroll Retention
- **Choice**:
  - When star icon is clicked, the UI updates its in-memory favorite set immediately and executes `renderPopoverContent()`, preserving `currentListEl.scrollTop`.
  - An asynchronous `fetch` is dispatched to `POST /api/scripts/${name}/favorite`.
  - If the request fails, the UI rolls back the favorite state and displays a non-blocking toast/log warning.

### Decision 4: Legacy LocalStorage Migration
- **Choice**:
  - On bundle injection, `ui-bundle.js` inspects `window.localStorage` for legacy keys (`agy_favorite_scripts_*`).
  - If legacy favorites are detected, they are forwarded to `POST /api/scripts/:name/favorite` and the legacy `localStorage` keys are cleaned up.

## Risks / Trade-offs

- **[Risk] Daemon process not running when user clicks star**
  → **Mitigation**: Client maintains in-memory session cache and triggers on-demand daemon startup (`resolveOrStartDaemon()`) if offline.
- **[Risk] Multiple workspaces accessing favorites file simultaneously**
  → **Mitigation**: Atomic file writes (`writeFile` + `rename`) prevent concurrent partial-write corruption.
- **[Risk] Project directory renamed by user**
  → **Mitigation**: `FavoritesStore` indexes by both normalized directory path and project folder base name.
