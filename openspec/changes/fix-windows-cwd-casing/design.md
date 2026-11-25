# Design

## Context

See `proposal.md` (Why) for the failure mechanism in `scratch-ai-demo`. Currently, path normalization in `@scriptdeck/core` conflates two distinct roles:

1. **Lookup / storage key normalization**: `normalizeProjectKey()` in `apps/core/src/favorites-store.js` lowercases paths and labels so `favorites.json` and `ProcessManager._matchesProject()` work case-insensitively across aliases.
2. **Filesystem `cwd` resolution**: `ProjectResolver.normalizeDiskPath()` in `apps/core/src/project-resolver.js` currently lowercases Windows drive letters (`clean[0].toLowerCase()`) and passes that non-canonical string to `Server`, `PackageWatcher`, and `ProcessManager.runScript()` (`cwd`).

In addition, `apps/core/src/index.js` reads `WORKSPACE_ROOT || process.cwd()` without Windows canonicalization, `PackageWatcher` compares `path.resolve(targetDir) === this.workspaceDir` strictly, and `normalizeDiskPath()` strips `file:///` with a regex (`/^file:\/\/\/?/`) that drops the leading `/` on POSIX paths and fails when `file://` URIs are passed directly to `resolveProject()`.

## Goals / Non-Goals

**Goals:**
- Produce OS-canonical filesystem paths on Windows (uppercase drive letter + real on-disk directory casing) for `workspaceDir`, `ProjectResolver` targets, `/api/scripts` `dir`, and `ProcessManager` spawn `cwd`.
- Parse `file://` URIs safely across Windows and POSIX everywhere a project path identifier is accepted.
- Keep `FavoritesStore` keys, `ProcessManager._matchesProject`, and `ProjectResolver` deduplication case-insensitive on Windows so no favorites or running-process lookups regress.

**Non-Goals:**
- Changing `normalizeProjectKey()` or migrating `favorites.json` keys away from lowercase.
- Modifying `eve` (`node_modules/eve`) or downstream application repositories.
- Calling `realpathSync.native` on POSIX/macOS, where `os.tmpdir()` (`/var` -> `/private/var`) would break path expectations in existing tests.

## Decisions

### 1. Canonicalize existing paths via `fs.realpathSync.native` on Windows only
- **Choice**: Implement a shared `canonicalizeDiskPath(uriOrPath)` helper (used by `ProjectResolver.normalizeDiskPath`, `index.js`, `PackageWatcher`, `ProcessManager`, and `Server`):
  1. Decode `file://` URIs via `url.fileURLToPath()` (with a fallback decoder preserving POSIX leading `/`).
  2. Call `path.resolve(clean)` (or `path.normalize(clean)` for non-absolute/synthetic paths).
  3. When `process.platform === 'win32'`:
     - If the path exists on disk, return `fs.realpathSync.native(clean)` (restores both uppercase drive letter `E:\` and real directory segment casing such as `C:\Users\Arash\...`).
     - Otherwise (non-existent path, e.g. synthetic test paths), uppercase a leading Windows drive letter (`/^[a-zA-Z]:[/\\]/`).
- **Alternatives considered**:
  - *Uppercase drive letter only (`clean[0].toUpperCase() + clean.slice(1)`)*: Insufficient because `~/.gemini/projects.json` stores fully lowercased directory segments (`c:\users\arash\appdata\...`), leaving segment casing non-canonical.
  - *Run `fs.realpathSync.native` on all platforms*: Rejected because on macOS `/var/folders/...` resolves to `/private/var/folders/...`, breaking tests comparing `process.cwd()` or `os.tmpdir()` paths directly.

### 2. Decouple canonical `cwd` from case-insensitive lookup keys
- **Choice**: Keep `FavoritesStore.normalizeProjectKey()` returning lowercase keys (`e:\...`). Update `ProjectResolver.listProjects()` (`seenDirs`) and `Server.resolveTargetContext()` (`normTarget !== normDefault`) to compare paths via `normalizeProjectKey()` (case-insensitive on Windows) rather than assuming `normalizeDiskPath()` is lowercase.
- **Alternatives considered**:
  - *Canonicalizing keys inside `favorites.json`*: Would break backwards compatibility with existing user `favorites.json` files and existing assertions in `favorites-store.test.js`.

### 3. Canonicalize `workspaceDir` and `workingDir` defensively at execution boundaries
- **Choice**: Canonicalize `workspaceDir` in `apps/core/src/index.js` and `PackageWatcher`, and canonicalize `workingDir` inside `ProcessManager.runScript()` right before passing `cwd` to `pty.spawn` / `child_process.spawn`.
- **Rationale**: Protects against non-canonical paths originating from `WORKSPACE_ROOT`, inherited shell `process.cwd()`, or direct callers of `ProcessManager` / `PackageWatcher` that bypass `ProjectResolver`.

### 4. Support `file://` URIs in `ProjectResolver.resolveProject()` and `Server.resolveTargetContext()`
- **Choice**: Check for `file://` URIs before calling `path.resolve(trimmed)` / `fs.existsSync`, converting them via the shared helper so explicit `file://` project arguments work cleanly over HTTP, CLI, and MCP.

## Risks / Trade-offs

- **Windows junctions / `subst` drives dereferenced by `realpathSync.native`** → Mitigation: Dereferencing aligns `cwd` with `fs.realpathSync.native` used internally by `eve`, Node ESM, and Vite, preventing root mismatches across junctions; fallback to uppercase drive preserves non-existent paths.
- **Stale daemon in memory after code edits** → Mitigation: Include daemon restart (`scriptdeck daemon stop` / sidecar restart) and live `dev` verification against `E:\arash\dev\projects\bytic\scratch-ai-demo` in the implementation task checklist.
- **Existing tests checking `normalizeDiskPath` output** → Mitigation: Verify and extend `project-resolver.test.js`, `process-manager.test.js`, and `server.test.js` alongside `favorites-store.test.js`.
