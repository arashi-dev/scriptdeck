# Tasks

## 1. Canonical Path Helper & Project Resolution

- [x] 1.1 Implement a shared `canonicalizeDiskPath` helper (using `url.fileURLToPath` for `file://` URIs, `fs.realpathSync.native` on `win32` for existing paths, and uppercased drive-letter fallback for non-existent Windows paths) and update `ProjectResolver.normalizeDiskPath`, `ProjectResolver.resolveProject`, and `ProjectResolver.listProjects` (case-insensitive `seenDirs` deduplication on Windows) in `apps/core/src/project-resolver.js`, then verify with `node --test apps/core/tests/project-resolver.test.js` covering `file://` URIs, lowercased Windows paths, and non-existent paths.
- [x] 1.2 Confirm `normalizeProjectKey` in `apps/core/src/favorites-store.js` remains lowercase for persisted favorites and verify `node --test apps/core/tests/favorites-store.test.js` passes without regressions.

## 2. Core Runtime Boundaries (`index.js`, `PackageWatcher`, `Server`, `ProcessManager`)

- [x] 2.1 Canonicalize `workspaceDir` in `apps/core/src/index.js` and `apps/core/src/package-watcher.js` (`this.workspaceDir` and `getPackageDataForDir`) so `WORKSPACE_ROOT`, inherited `cwd`, and `dirCache` keys use canonical OS paths; verify with `node --test apps/core/tests/package-watcher.test.js` (including lowercase path lookup test).
- [x] 2.2 Update `Server.resolveTargetContext` in `apps/core/src/server.js` to handle `file://` URIs and compare `normTarget` vs `normDefault` via `normalizeProjectKey`, and verify with `node --test apps/core/tests/server.test.js` covering lowercase Windows paths and `file://` URI queries.
- [x] 2.3 Canonicalize `workingDir` inside `ProcessManager.runScript` (`apps/core/src/process-manager.js`) before passing `cwd` to `pty.spawn` / `spawn` while keeping `state.projectDir` keyed via `normalizeProjectKey`, and verify with `node --test apps/core/tests/process-manager.test.js` asserting child `process.cwd()` uses canonical casing on Windows when passed a lowercase drive path.

## 3. Monorepo Verification & Live Daemon Validation

- [x] 3.1 Run the full monorepo test and lint suite (`pnpm test` and `pnpm lint`) and verify all workspace packages pass.
- [x] 3.2 Restart the background ScriptDeck daemon (`scriptdeck daemon stop`, then wake via `scriptdeck daemon start` or MCP), verify `scriptdeck_list_scripts` / `/api/scripts` resolves `E:\arash\dev\projects\bytic\scratch-ai-demo` with canonical uppercase `E:\`, and start `dev` via ScriptDeck (`scriptdeck_run_script` + `scriptdeck_get_logs`) to confirm `vite` and `eve` boot without `[UNRESOLVED_IMPORT]` errors (cleaning up the test server process afterward if appropriate).
