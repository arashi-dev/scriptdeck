# Tasks

## 1. Cross-Platform Project Key Normalization

- [x] 1.1 Update `apps/core/src/favorites-store.js` to import and re-export `normalizeProjectKey` from `@scriptdeck/shared` (removing the duplicate implementation) and fix `FavoritesStore.load()` to read `targetFile`; verify `favorites-store.test.js` and `process-manager.test.js` pass with `pnpm --filter @scriptdeck/core test`
- [x] 1.2 Update `apps/core/tests/favorites-store.test.js` to assert canonical lowercase forward-slash keys (`'e:/arash/dev/project'`) across all platforms and add a legacy backslash-key migration test on `FavoritesStore.load()`; verify `node --test apps/core/tests/favorites-store.test.js` passes

## 2. Canonical Path & Alias Resolution

- [x] 2.1 Update `apps/core/src/project-resolver.js` so `canonicalizeDiskPath()` resolves existing paths via `fs.realpathSync.native` on both `win32` and `darwin`, `_dirDedupKey()` handles `darwin` case-insensitively, and `ProjectResolver` preserves manually registered aliases across `refresh()`; verify `node --test apps/core/tests/project-resolver.test.js` passes
- [x] 2.2 Update `apps/core/tests/project-resolver.test.js` and `apps/core/tests/process-manager.test.js` so POSIX assertions expect `realpathSync.native` on `darwin` and case-sensitive vs case-insensitive `resolveProjectMeta` lookups are tested accurately alongside a `refresh()` alias-preservation regression check; verify `node --test apps/core/tests/project-resolver.test.js apps/core/tests/process-manager.test.js` passes

## 3. Deterministic WebSocket & Watcher Tests

- [x] 3.1 Fix `apps/core/tests/daemon-endpoints.test.js` to attach `ws.on('message', ...)` before awaiting `'open'` and await the `sync` message deterministically; verify `node --test apps/core/tests/daemon-endpoints.test.js` passes repeatedly without timing flakes
- [x] 3.2 Fix `apps/core/tests/package-watcher.test.js` multi-project watcher test to filter `'change'` events for `'rust-app'` after settling `watchProjects(...)`; verify `node --test apps/core/tests/package-watcher.test.js` passes

## 4. Workspace Verification

- [x] 4.1 Fix `scripts/install.ps1` to use built-in .NET SHA-256 hashing and ZIP extraction instead of `Get-FileHash` / `Expand-Archive` so Windows PowerShell 5.1 succeeds when invoked from `pwsh` (`PSModulePath` isolation); verify `node --test scripts/tests/*.test.js` passes
- [x] 4.2 Run full monorepo build, lint, workspace tests (`pnpm run build && pnpm run lint && pnpm test`), and `node --test scripts/tests/*.test.js` locally, and verify all checks pass across `ubuntu-latest`, `macos-latest`, and `windows-latest` on GitHub Actions
