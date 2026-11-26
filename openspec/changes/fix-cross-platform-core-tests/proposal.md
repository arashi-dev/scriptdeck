# Proposal

## Why

GitHub Actions CI (`45826994757`) is failing in `@scriptdeck/core` on all three target runners (`ubuntu-latest`, `macos-latest`, and `windows-latest`) due to a WebSocket `sync` listener race in a test and Windows-only path/filesystem assumptions in core project normalization, canonical path resolution, and macOS file-watcher tests. Fixing these runtime and test-suite portability gaps is required before the CI/CD pipeline can verify releases across Linux, macOS, and Windows.

## What Changes

- Unify `apps/core/src/favorites-store.js` `normalizeProjectKey` with `@scriptdeck/shared`'s cross-platform `normalizeProjectKey` (normalizing backslashes and `file://` URIs to lowercase forward-slash keys on all OSes, while normalizing loaded keys from disk on read for backward compatibility), and update `apps/core/tests/favorites-store.test.js` assertions accordingly.
- Ensure `apps/core/src/project-resolver.js` `canonicalizeDiskPath` resolves real disk casing and symlinks (such as `/var` -> `/private/var`) via `fs.realpathSync.native` on macOS (`darwin`) in addition to Windows (`win32`), and ensure `ProjectResolver.refresh()` preserves manually registered in-memory aliases instead of wiping them during fallback lookups on case-sensitive Linux filesystems.
- Update `apps/core/tests/project-resolver.test.js` and `apps/core/tests/process-manager.test.js` to validate canonical paths cleanly across `win32`, `darwin`, and `linux`.
- Fix the WebSocket listener registration order in `apps/core/tests/daemon-endpoints.test.js` so the `'message'` listener is attached before `'open'` completes and cannot miss the immediate `sync` snapshot.
- Update `apps/core/tests/package-watcher.test.js` so the multi-project watcher test filters `'change'` events for the target `'rust-app'` directory rather than resolving on an earlier macOS FSEvents/kqueue startup event from `'primary'`.

## Capabilities

### New Capabilities

### Modified Capabilities
- `concurrent-execution`: Clarify cross-platform canonical path resolution (Windows and macOS `realpathSync.native`), cross-platform project key matching (`\` and `/` equivalence in `ProcessManager`), and preservation of registered project aliases when `ProjectResolver.refresh()` runs.
- `script-favorites`: Standardize `FavoritesStore` project key normalization to cross-platform lowercase forward-slash keys matching `@scriptdeck/shared`, while normalizing legacy persisted keys on load.

## Impact

- `apps/core/src/favorites-store.js` (delegating `normalizeProjectKey` to `@scriptdeck/shared`)
- `apps/core/src/process-manager.js` (benefits via shared `normalizeProjectKey` import)
- `apps/core/src/project-resolver.js` (`canonicalizeDiskPath`, `ProjectResolver.refresh` / alias preservation)
- `apps/core/tests/daemon-endpoints.test.js`
- `apps/core/tests/favorites-store.test.js`
- `apps/core/tests/process-manager.test.js`
- `apps/core/tests/project-resolver.test.js`
- `apps/core/tests/package-watcher.test.js`
