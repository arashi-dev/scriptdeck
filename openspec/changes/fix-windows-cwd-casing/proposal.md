# Proposal

## Why

On Windows, ScriptDeck currently forces drive letters to lowercase (`e:\...`) in `ProjectResolver.normalizeDiskPath`, and Antigravity metadata files (`~/.gemini/projects.json` and `~/.gemini/config/projects/*.json`) also store lowercase drive letters and lowercased directory paths. When `@scriptdeck/core` spawns a script with a non-canonical `cwd`, frameworks and bundlers that compare `process.cwd()` against `fs.realpathSync.native` or `import.meta.url` (such as `eve` / Vite / Rolldown in `scratch-ai-demo`) detect a root mismatch (`"e:" !== "E:"`), generate broken relative imports (`./E:/...`), and fail on startup with `[UNRESOLVED_IMPORT]` and exit code `1`.

## What Changes

- Replace the lowercase-drive-letter normalization in `ProjectResolver` with OS-canonical disk path resolution: parse `file://` URIs using `url.fileURLToPath`, and on Windows resolve existing paths via `fs.realpathSync.native` (falling back to uppercasing `[a-z]:` for non-existent paths).
- Canonicalize `workspaceDir` and `workingDir` across `@scriptdeck/core` entrypoints (`index.js`, `PackageWatcher`, `ProjectResolver`, `Server`, and `ProcessManager.runScript`) so every spawned child or PTY process inherits the OS-canonical `cwd`.
- Preserve case-insensitive project lookup, deduplication, and persistence keys (`FavoritesStore.normalizeProjectKey`, `ProcessManager._matchesProject`, and `ProjectResolver.listProjects`) so stored favorites and cross-alias queries (`label`, lowercase path, uppercase path, `file://` URI) continue matching seamlessly.
- Fix `ProjectResolver.resolveProject` and `Server.resolveTargetContext` handling when a `file://` URI is passed directly as a `project` query parameter.

## Capabilities

### New Capabilities

<!-- None: existing capabilities cover script execution and workspace directory resolution. -->

### Modified Capabilities

- `concurrent-execution`: Ensure spawned script processes receive the OS-canonical working directory (`cwd`) on Windows regardless of caller or IDE configuration casing while keeping process state matching case-insensitive across project aliases.
- `script-discovery`: Ensure project and workspace directory resolution parses `file://` URIs cleanly and resolves/reports canonical filesystem paths on Windows without breaking case-insensitive lookup.

## Impact

- `apps/core/src/project-resolver.js`, `apps/core/src/process-manager.js`, `apps/core/src/package-watcher.js`, `apps/core/src/server.js`, `apps/core/src/index.js`
- `apps/core/tests/project-resolver.test.js`, `apps/core/tests/process-manager.test.js`, `apps/core/tests/server.test.js`
- No breaking changes to CLI, MCP, REST, or WebSocket contracts (`favorites.json` keys remain lowercase via `normalizeProjectKey`). Active ScriptDeck sidecar daemon instances must be restarted after implementation to load the updated core modules.
