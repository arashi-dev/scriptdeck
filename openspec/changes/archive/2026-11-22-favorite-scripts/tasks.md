# Tasks

## 1. Storage & Sorting Core

- [x] 1.1 Implement `loadFavorites`, `saveFavorites`, and `toggleFavorite` helpers with `localStorage` and in-memory fallback, and verify with unit tests
- [x] 1.2 Implement `sortScriptsWithFavorites` two-tier comparator (favorites first, then alphanumeric by name), and verify with unit tests

## 2. Popover UI & Star Integration

- [x] 2.1 Add CSS rules for `.agy-star-btn`, `.agy-star-icon`, hover opacity states, and active amber colors in `injector/ui-bundle.js`
- [x] 2.2 Update popover rendering in `injector/ui-bundle.js` and `injector/menu-popover.js` to render the star button on the far left of each script row
- [x] 2.3 Wire star click handler to `toggleFavorite` on `window.__AGY_SCRIPTS__` and verify it re-renders immediately while preserving scroll offset via `projectScrollMap`

## 3. Verification & Regression Testing

- [x] 3.1 Add automated tests in `tests/favorite-scripts.test.js` validating storage isolation across projects, toggle state transitions, and sorting order
- [x] 3.2 Run the complete project test suite using `npm test` and verify all tests pass
