# Tasks

## 1. Plugin Scaffolding and Manifests

- [x] 1.1 Initialize the plugin directory structure, `plugin.json`, `package.json`, and assets logo, verifying valid JSON formatting.
- [x] 1.2 Create `sidecars/runner/sidecar.json` declaring the Node.js background runner and Auxiliary Pane view configuration (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`), verifying sidecar schema fields.

## 2. Package and Package Manager Discovery Engine

- [x] 2.1 Implement `src/pm-detector.js` to detect `packageManager` declaration and lockfiles (`pnpm`, `yarn`, `bun`, `npm`), verifying unit tests pass for each lockfile variant.
- [x] 2.2 Implement `src/package-watcher.js` to locate workspace `package.json`, parse scripts, and watch for filesystem changes, verifying dynamic re-parsing when scripts change.

## 3. Concurrent Process Execution and Ring Buffer

- [x] 3.1 Implement `src/process-manager.js` to spawn scripts concurrently, manage process IDs, calculate elapsed durations, and track statuses (`idle`, `running`, `success`, `failed`).
- [x] 3.2 Implement process-tree termination for Windows (`taskkill /T /F`) and POSIX (`SIGTERM` process groups) in `process-manager.js`, verifying child process tree cleanup.
- [x] 3.3 Implement in-memory circular ring buffer for stdout/stderr capturing up to 10,000 lines per script, verifying FIFO eviction and ANSI escape code preservation.

## 4. Local IPC Server and Smart Notifications

- [x] 4.1 Implement `src/server.js` providing REST endpoints (`/api/scripts`, `/api/scripts/:name/run`, `/api/scripts/:name/stop`, `/api/scripts/:name/logs`) and WebSocket live event streaming on `127.0.0.1`.
- [x] 4.2 Implement `src/notification-service.js` to evaluate active viewing state and dispatch OS desktop toast notifications when background scripts finish.

## 5. CDP Bridge and In-App Sidebar Integration

- [x] 5.1 Implement `src/cdp-bridge.js` to read `%APPDATA%\Antigravity\DevToolsActivePort`, connect via WebSocket to the main window target, and inject the UI bundle.
- [x] 5.2 Implement `injector/button-mount.js` to observe `[data-testid="project-header"]` in the sidebar and inject the script launcher trigger button next to the project icon and label.
- [x] 5.3 Implement `injector/menu-popover.js` rendering the glassmorphic scripts popover with script name, run/stop button, status indicator badge, and logs launcher button.

## 6. Dual-Surface Log Viewer

- [x] 6.1 Implement `injector/log-drawer.js` rendering the in-window slide-out drawer with ANSI color parsing, auto-scroll toggle, search filter, clear, and active viewing tracking.
- [x] 6.2 Implement `web/aux-pane.html` providing a dedicated tabbed log viewer for Antigravity's Auxiliary Pane tab view.

## 7. Integration Verification and Installation

- [x] 7.1 Verify end-to-end execution of concurrent scripts with live log streaming and background notifications in the test environment.
- [x] 7.2 Provide install and setup script (`scripts/install-plugin.js`) linking or deploying the plugin to `~/.gemini/config/plugins/antigravity-script-menu/`.

## 8. Multi-Project Support across All Sidebar Projects

- [x] 8.1 Implement `src/project-resolver.js` to discover and map all workspace project paths from `C:\Users\Arash\.gemini\config\projects\*.json` and `projects.json`.
- [x] 8.2 Update `src/server.js`, `src/package-watcher.js`, and `src/process-manager.js` to support project-scoped script querying, running, stopping, and log streaming with `?project=<projectName>`.
- [x] 8.3 Update `injector/button-mount.js` and `injector/ui-bundle.js` to iterate over all project headers in the sidebar (`document.querySelectorAll('[data-testid="project-header"]')`), mount a `⚡ Scripts` button for each project card, and manage project-specific menu popover and log drawer state.
- [x] 8.4 Re-bundle and inject updated UI bundle into the live Antigravity window via CDP, verifying that `⚡ Scripts` appears on all project headers (`dahir-daily`, `dahir-cloud`, `dahir-core-panel-ui`, etc.) and executes scripts in their respective working directories.
- [x] 8.5 Update automated tests in `tests/` to verify multi-project resolution, script execution across different project directories, and run all test suites cleanly.
