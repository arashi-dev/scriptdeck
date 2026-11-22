# Proposal

## Why

Favorited scripts currently rely on the renderer window's `window.localStorage`. Because the Antigravity desktop application serves its workbench over ephemeral loopback ports assigned dynamically on every IDE boot (`https://127.0.0.1:<port>`), Chromium's origin partitioning wipes `localStorage` across restarts. As a result, all favorited scripts are lost whenever Antigravity is restarted or updated. Migrating favorite persistence to the background daemon ensures favorites survive IDE restarts, window reloads, and port changes without modifying user project repositories.

## What Changes

- Introduce `FavoritesStore` in the background daemon (`src/favorites-store.js`) to persist favorite script names to disk under `~/.gemini/antigravity/sidecar_data/antigravity-script-menu/data/favorites.json` (falling back to `plugin_data`).
- Extend `GET /api/scripts` to include an `isFavorite: boolean` flag directly on each script object in the returned array.
- Add REST endpoint `POST /api/scripts/:name/favorite` (with optional `project` query/body parameter and `isFavorite` toggle override) to record favorite states in the daemon.
- Add REST endpoint `GET /api/favorites` to retrieve all favorited script names for a given project.
- Update `injector/ui-bundle.js` and `injector/menu-popover.js` to initialize favorites from daemon data and call the daemon favorite endpoint on toggle with optimistic UI updates.
- Keep in-memory/localStorage fallback in the client for resiliency when the daemon is restarting.

## Capabilities

### New Capabilities
- `script-favorites`: Provides persistent, daemon-backed starring and prioritization for package scripts, surviving IDE restarts and dynamic port changes with project-scoped isolation.

### Modified Capabilities

None.

## Impact

- **Backend Daemon (`src/server.js`, `src/favorites-store.js`)**: Adds `FavoritesStore` service and REST routes (`/api/scripts/:name/favorite`, `/api/favorites`, enriched `/api/scripts`).
- **UI Client (`injector/ui-bundle.js`, `injector/favorites.js`, `injector/menu-popover.js`)**: Connects favorite toggles to the daemon REST API with optimistic rendering and backward-compatible fallback.
- **Filesystem / Storage**: Creates persistent `favorites.json` in user profile sidecar/plugin data (`~/.gemini/antigravity/sidecar_data/...`), leaving user project repositories untouched.
- **Tests**: Adds unit and integration tests for `FavoritesStore` file persistence, daemon REST routes, and client-server sync.
