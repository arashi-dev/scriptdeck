# Design

## Context

See `proposal.md` for motivation. CI run `45826994757` surfaced six failures in `@scriptdeck/core` across `ubuntu-latest`, `macos-latest`, and `windows-latest` caused by:
1. A WebSocket listener timing race in `apps/core/tests/daemon-endpoints.test.js`.
2. Duplicated `normalizeProjectKey` logic in `apps/core/src/favorites-store.js` that diverged from `@scriptdeck/shared`'s `normalizeProjectKey`.
3. Windows-only `realpathSync.native` handling in `apps/core/src/project-resolver.js`, plus `ProjectResolver.refresh()` clearing manually added in-memory aliases.
4. macOS `os.tmpdir()` (`/var` -> `/private/var`) and FSEvents startup timing assumptions in `apps/core/tests/process-manager.test.js` and `apps/core/tests/package-watcher.test.js`.

## Goals / Non-Goals

**Goals:**
- Make all `@scriptdeck/core` unit and E2E tests deterministic and passing on `ubuntu-latest`, `macos-latest`, and `windows-latest`.
- Eliminate duplicated `normalizeProjectKey` logic in `apps/core` by reusing `@scriptdeck/shared`.
- Preserve backward compatibility with any pre-existing `favorites.json` containing Windows backslash keys.

**Non-Goals:**
- Do not modify `apps/core/src/daemon-lifecycle.js` (an unrelated local timeout adjustment already exists in the working tree).
- Do not change user-chosen symlinks on Linux to resolve to different mount targets when `canonicalizeDiskPath` is called.

## Decisions

### 1. Delegate `apps/core/src/favorites-store.js` `normalizeProjectKey` to `@scriptdeck/shared`
- **Choice**: Import and re-export `normalizeProjectKey` from `@scriptdeck/shared` inside `apps/core/src/favorites-store.js`, and fix `FavoritesStore.load()` line 68 so it reads `targetFile` (which already checks the legacy fallback path) rather than `this.filePath` twice, while normalizing loaded keys via `normalizeProjectKey(projKey)`.
- **Rationale**: `@scriptdeck/shared` (`packages/shared/src/browser.js`) already implements and tests cross-platform `\` -> `/` normalization and `file://` URI decoding. Re-exporting it keeps all imports in `apps/core/src/process-manager.js` and tests intact without duplicating code.
- **Alternative considered**: Patching `replace(/\\/g, '/')` in `favorites-store.js` separately. Rejected because duplicating `normalizeProjectKey` caused the drift in the first place.
- **Test update**: Update `apps/core/tests/favorites-store.test.js` to assert `'e:/arash/dev/project'` rather than `path.normalize('e:/arash/dev/project').toLowerCase()` (which produces backslashes on Windows and forward slashes on POSIX).

### 2. Canonicalize existing paths with `fs.realpathSync.native` on both `win32` and `darwin`
- **Choice**: In `canonicalizeDiskPath()` (`apps/core/src/project-resolver.js`), invoke `fs.realpathSync.native(clean)` when `fs.existsSync(clean)` on `win32` or `darwin`, while keeping `path.normalize(clean)` on `linux`.
- **Rationale**: Both Windows (NTFS) and macOS (APFS) are case-insensitive filesystems, and macOS maps `/var` -> `/private/var` (causing `os.tmpdir()` and child `process.cwd()` to disagree unless canonicalized). Linux is case-sensitive and users frequently open projects via intentional workspace symlinks; keeping Linux symlink-preserving avoids breaking `project-resolver.test.js` expectations and Linux developer workflows.
- **Alternative considered**: Running `realpathSync.native` on all platforms including Linux. Rejected because symlinked Linux project paths would silently rewrite user-configured workspace paths.
- **Test updates**:
  - In `apps/core/tests/process-manager.test.js` (`canonical cwd` test), compute `expectedCwd` using `fs.realpathSync.native(mixedDir)` on `win32` and `darwin` (matching `canonicalizeDiskPath` and child `process.cwd()`).
  - In `apps/core/tests/project-resolver.test.js` (`canonicalizeDiskPath` test), expect `fs.realpathSync.native(mixedDir)` on `darwin` and `path.normalize(mixedDir)` on `linux`.

### 3. Preserve manually registered aliases in `ProjectResolver`
- **Choice**:
  - In `ProjectResolver`, track manually registered aliases (`_manualAliases`) or retain existing `projectMap` / `dirLabelsMap` entries when `refresh()` rebuilds from `~/.gemini` files, and make `_dirDedupKey` case-insensitive on `darwin` as well as `win32`.
  - In `project-resolver.test.js` (`resolveProjectMeta`), use a case-altered query (`canonical.toLowerCase()`) on case-insensitive platforms (`win32`, `darwin`) and canonical path (plus label lookup) on case-sensitive `linux`, while keeping an explicit regression check that `refresh()` does not erase `_addProjectAlias` entries.
- **Rationale**: On Linux, a lowercased path does not exist on disk and falls through to `this.refresh()`, which cleared `this.projectMap` and `this.dirLabelsMap`. Preserving manual aliases prevents `refresh()` from destroying runtime-registered aliases on any OS.

### 4. Deterministic WS and `fs.watch` test synchronization
- **Choice**:
  - In `apps/core/tests/daemon-endpoints.test.js`, attach `ws.on('message', ...)` immediately after `new WebSocket(...)` (before awaiting `'open'`) and wait up to a bounded timeout (e.g., 1000ms) for `sync` rather than a fixed `setTimeout(50)`.
  - In `apps/core/tests/package-watcher.test.js`, filter the `watcher.on('change', ...)` listener in the multi-project test to resolve only when `path.basename(dir) === 'rust-app'`, and wait briefly after `watchProjects(...)` before modifying `Cargo.toml` so macOS FSEvents/kqueue creation events for `primaryDir` do not satisfy the promise prematurely.

## Risks / Trade-offs

- **Windows `favorites.json` key migration**: Existing Windows `favorites.json` files may contain `e:\\...` keys. -> **Mitigation**: `FavoritesStore.load()` passes every loaded key through `normalizeProjectKey(projKey)`, seamlessly normalizing legacy keys in memory and saving forward-slash keys on the next write.
- **macOS `realpathSync.native` on `/var`**: Callers passing `/var/folders/...` receive `/private/var/folders/...` on `darwin`. -> **Mitigation**: Matches `process.cwd()` in spawned Node processes and `canonicalizeDiskPath` contract; update macOS test assertions accordingly.
- **Local CI parity**: We do not have a local macOS/Linux runner in this Windows workspace, so final POSIX verification relies on GitHub Actions after applying the fix. -> **Mitigation**: All 6 failures were reproduced directly from the actual `ubuntu-latest`, `macos-latest`, and `windows-latest` CI logs (`45826994757`).
