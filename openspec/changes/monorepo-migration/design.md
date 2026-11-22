# Design

## Context

See `proposal.md` for motivation. Currently, the project is a single flat package where Node.js daemon code (`src/`), browser-injected DOM code (`injector/`), webview HTML (`web/`), and test suites (`tests/`) are combined. The browser injector contains both modular source files (used in tests) and a manually duplicated 72KB bundle (`ui-bundle.js`). The workspace also contains dead files (`main.js`, `scratch/`) and 11 completed but unarchived OpenSpec changes.

## Goals / Non-Goals

**Goals:**
- Transition the repository to a pnpm workspace and Turborepo monorepo.
- Separate core runtime logic into `apps/core` (`core-script-menu`) and Antigravity-specific UI/manifest into `apps/antigravity` (`antigravity-plugin-script-menu`).
- Establish `packages/shared` (`@script-menu/shared`) for shared protocol definitions, default constants, and routes.
- Replace manual `ui-bundle.js` duplication with automated Bun bundling (`bun build`).
- Ensure all 46 existing unit and integration tests pass cleanly under `pnpm test` / `turbo test`.
- Clean up dead code (`main.js`), temporary files (`scratch/`), obsolete verification scripts, and archive completed OpenSpec changes.

**Non-Goals:**
- Implementing other GUI client plugins (e.g. `apps/claude`, `apps/codex`) in this change; the architecture prepares the foundation for them.
- Implementing the Model Context Protocol (MCP) server endpoints in this change; the decoupled daemon is structured to allow MCP integration as a straightforward follow-up.

## Decisions

### 1. Short Directory Names with Formal Package Names
- **Decision**: Use concise directory names on disk (`apps/core`, `apps/antigravity`, `packages/shared`) while using descriptive package identifiers in `package.json` (`core-script-menu`, `antigravity-plugin-script-menu`, `@script-menu/shared`).
- **Rationale**: Keeps terminal commands and IDE file trees concise while fulfilling standard publishing and naming conventions.
- **Alternatives Considered**: Verbose directory names like `apps/antigravity-plugin-script-menu` (rejected for path ergonomics).

### 2. Bundling the Injector with Bun
- **Decision**: Use `bun build` to compile `apps/antigravity/src/injector/index.js` into `apps/antigravity/dist/ui-bundle.js`.
- **Rationale**: Bun 1.4 is already installed and produces clean single-file browser bundles instantly without complex configuration or external bundler plugins.
- **Alternatives Considered**: esbuild, rollup, webpack, or continuing manual file duplication (rejected due to configuration overhead and drift risk).

### 3. Turborepo Orchestration
- **Decision**: Use Turborepo with tasks for `build`, `test`, `lint`, and `dev`.
- **Rationale**: Provides pipeline dependency tracking (e.g. `build` outputs `dist/ui-bundle.js` before packaging), task parallelization, and zero-config caching.

### 4. Antigravity Plugin Integration Structure
- **Decision**: `apps/antigravity` contains `plugin.json` and `sidecars/runner/sidecar.json`. The installation script (`scripts/install-plugin.js`) links `apps/antigravity` into `~/.gemini/config/plugins/antigravity-script-menu` and specifies the sidecar entrypoint in `apps/core`.
- **Rationale**: Preserves 100% backward compatibility with Antigravity 2.0's plugin loader without requiring changes to how Antigravity discovers sidecars.

## Risks / Trade-offs

- **[Risk] Path references broken by moving files into `apps/`**  
  *Mitigation*: Update all relative imports and file path resolvers (e.g. locating `ui-bundle.js` or `aux-pane.html`) to reference the new package locations or utilize `@script-menu/shared` constants.

- **[Risk] Windows symlink/junction permissions**  
  *Mitigation*: Keep existing logic in `install-plugin.js` that uses Windows directory junctions (`junction`), which do not require elevated administrator privileges.

- **[Risk] Test suite disruption across packages**  
  *Mitigation*: Place tests alongside their respective domains (`apps/core/tests` for daemon/process tests, `apps/antigravity/tests` for UI placement/popover tests) and run them via `turbo test`.

## Migration Plan

1. **Pre-migration Housekeeping**:
   - Archive the 11 completed OpenSpec changes.
   - Delete `main.js` and wipe `scratch/`.
   - Remove obsolete manual scripts in `scripts/`.
2. **Workspace Scaffolding**:
   - Initialize `pnpm-workspace.yaml` and `turbo.json`.
   - Create directories: `apps/core`, `apps/antigravity`, `packages/shared`.
3. **Core Daemon Migration**:
   - Move backend services (`process-manager.js`, `package-watcher.js`, `server.js`, `cdp-bridge.js`, `project-resolver.js`, `favorites-store.js`, `pm-detector.js`, `notification-service.js`, `index.js`) to `apps/core/src/`.
   - Move backend tests to `apps/core/tests/`.
4. **Antigravity Client Migration**:
   - Move `injector/` modular files to `apps/antigravity/src/injector/`.
   - Move `web/aux-pane.html` to `apps/antigravity/src/web/`.
   - Move UI tests to `apps/antigravity/tests/`.
   - Create `apps/antigravity/src/injector/index.js` entrypoint and configure `bun build`.
5. **Shared Package Setup**:
   - Extract common API routes and event types into `packages/shared/src/index.js`.
6. **Installation & Verification**:
   - Update `install-plugin.js` and `uninstall-plugin.js`.
   - Run `pnpm install`, `turbo run build`, and `turbo run test` to verify zero regressions.
