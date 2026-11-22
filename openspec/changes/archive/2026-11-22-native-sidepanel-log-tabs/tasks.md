# Tasks

## 1. Backend Process & Stdin Streaming

- [x] 1.1 Update `ProcessManager.run()` in `src/process-manager.js` to spawn child processes with `stdio: ['pipe', 'pipe', 'pipe']` and store `child.stdin` on the managed process record, verifying with unit tests that `stdin` is writable.
- [x] 1.2 Implement `ProcessManager.sendInput(scriptName, data, project)` with process status and writable stream validation, newline appending, stream writing, and emitting an `'input'` event for real-time audit echoing.
- [x] 1.3 Add unit tests in `test/process-manager.test.js` asserting successful input writing to child processes, emission of `'input'` events, and proper error handling when input is sent to unstarted or stopped processes.

## 2. Server API & WebSocket Input Routing

- [x] 2.1 Add `POST /api/scripts/:name/input` REST endpoint in `src/server.js` accepting `{ input, project }` and returning `{ success: true }`, verified by automated endpoint tests in `test/server.test.js`.
- [x] 2.2 Update WebSocket connection handler in `src/server.js` to handle client messages of `{ type: 'input', scriptName, project, data }` and broadcast stdin echo messages `{ type: 'input_echo', scriptName, project, data }` to stream subscribers.
- [x] 2.3 Add integration tests in `test/server.test.js` validating both REST input requests and WebSocket input transmissions, confirming process receipt and event emission.

## 3. Native Side Panel Tab & Host Mounting

- [x] 3.1 Implement `SidePanelTabManager` in the injector module to detect `[data-side-panel-strip]`, auto-expand the panel via `button[data-testid="toggle-aux-sidebar"]` when collapsed, and inject/activate `.agy-script-tab` items styled as `[⚡ <script-name> ✕]`.
- [x] 3.2 Implement `#agy-sidepanel-logs-host` overlay container mounted inside `[data-side-panel-body]` that toggles visibility cleanly without disturbing native React DOM tree elements or native tab states.
- [x] 3.3 Set up `MutationObserver` on `[data-side-panel-strip]` and `[data-side-panel-body]` ensuring custom script tabs and the log host container persist idempotently across React re-renders.

## 4. Interactive Stdin Terminal Bar & UI Modernization

- [x] 4.1 Build the docked stdin prompt bar at the bottom of the log viewer featuring a text input field, quick-action `[y]` and `[n]` buttons, and Enter/Send dispatch handlers routing to WebSocket/REST.
- [x] 4.2 Implement visually distinct stdin command echoing in the log stream (`❯ <input>` in cyan/accent color) and automatically disable prompt controls when the process exits.
- [x] 4.3 Deprecate and remove `#agy-log-drawer` floating overlay and backdrop, updating script menu item "Logs" action handlers to invoke `SidePanelTabManager.openTab(scriptName)`.

## 5. Multi-Tab Lifecycle & End-to-End Verification

- [x] 5.1 Implement multi-tab switching, independent per-script log buffers (capped at 2,000 lines), live status indicator dots (running/idle/stopped/error), and non-destructive tab closing (retaining background process execution).
- [x] 5.2 Build the injector bundle via `npm run build` and run test suite (`npm test`) to ensure all backend and frontend unit tests pass cleanly.
- [x] 5.3 Perform live verification in Antigravity IDE: open multiple concurrent script log tabs, send stdin inputs (`y`/`n` and custom strings) to an interactive script, switch between native panels and script tabs, and verify seamless tab close.

## Workflow follow-up

- Archive the change after verification and user review.
- Verify the archived spec in `openspec/specs/log-viewer/spec.md`.
