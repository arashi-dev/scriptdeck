# Tasks

## 1. Backend FavoritesStore & File Persistence

- [x] 1.1 Implement `FavoritesStore` in `src/favorites-store.js` supporting JSON persistence in sidecar/plugin profile data with atomic file writes and project path/alias normalization.
- [x] 1.2 Add unit tests in `tests/favorites-store.test.js` verifying persistent disk storage, project scoping, and recovery from corrupted/missing files.

## 2. Daemon REST Endpoints & Server Integration

- [x] 2.1 Instantiate `FavoritesStore` in `src/server.js` and enrich `GET /api/scripts` to include `isFavorite: boolean` for each returned script item.
- [x] 2.2 Implement `POST /api/scripts/:name/favorite` and `GET /api/favorites` REST endpoints in `src/server.js` to toggle and retrieve project favorites.
- [x] 2.3 Add tests in `tests/server.test.js` verifying the `/api/favorites` and `/api/scripts/:name/favorite` endpoints.

## 3. Client Popover UI & Migration

- [x] 3.1 Update `injector/favorites.js` and `injector/menu-popover.js` to consume daemon-provided `isFavorite` status and dispatch toggle requests to the daemon REST API.
- [x] 3.2 Update `injector/ui-bundle.js` with optimistic UI toggling, scroll position preservation, and one-time migration of legacy `window.localStorage` favorites.
- [x] 3.3 Update `tests/favorite-scripts.test.js` to test daemon-synced favorite workflows and optimistic UI state transitions.

## 4. Verification

- [x] 4.1 Run test suite with `npm test` and verify all tests pass.
- [x] 4.2 Run end-to-end verification via CDP against the Antigravity desktop window to confirm star toggling and persistent reloading across port/session simulations.
