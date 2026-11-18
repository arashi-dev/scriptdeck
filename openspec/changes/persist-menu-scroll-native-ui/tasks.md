# Tasks

## 1. Native Theming and Antigravity Design Tokens

- [x] 1.1 Update CSS styles in `injector/ui-bundle.js` to replace hardcoded dark colors with Antigravity native variables (`--agy-bg`, `--agy-border`, `--agy-specular`, `--agy-shadow`, `--agy-text-main`, `--agy-text-muted`, `--agy-toolbar-btn-hover`, `--font-sans`, `--font-mono`), verifying popover backdrop blur and border radius match Antigravity components.
- [x] 1.2 Update modular components `injector/menu-popover.js` and `injector/log-drawer.js` to use Antigravity native classes and design tokens, verifying consistent styling across the codebase.

## 2. Scroll State Management and Persistence

- [x] 2.1 Implement per-project scroll tracking (`projectScrollMap`) and attach a scroll listener to `.agy-script-list` in `injector/ui-bundle.js`, verifying scroll positions are captured per project.
- [x] 2.2 Update `renderPopoverContent()` in `injector/ui-bundle.js` to capture and restore `scrollTop` before and after list re-rendering, verifying manual refresh (`↻`), Run, Stop, and WebSocket status ticks maintain scroll position.
- [x] 2.3 Implement scroll restoration on popover reopen in `injector/ui-bundle.js`, verifying reopening a project's scripts menu restores its previous scroll offset.

## 3. Verification & Live Injection

- [x] 3.1 Run test suite via `npm test` and verify all existing unit and integration tests pass without regression.
- [x] 3.2 Verify live CDP injection and scroll persistence behavior across refreshes and project toggling using an automated CDP evaluation script.
