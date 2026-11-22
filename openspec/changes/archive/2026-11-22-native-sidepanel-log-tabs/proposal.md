# Proposal

## Why

Currently, viewing script output in Antigravity opens a custom slide-out floating drawer (`#agy-log-drawer`). This floating modal overlays the Antigravity window, blocks the user's workspace, can only inspect a single script at a time, and feels disconnected from Antigravity 2.0's native tabbed side panel architecture. Furthermore, any script that prompts for user input or confirmation (e.g. interactive CLI setups, test confirmation prompts `[y/N]`) hangs indefinitely because process `stdin` is currently ignored (`stdio: ['ignore', 'pipe', 'pipe']`).

Replacing the floating drawer with first-class tabs in the native Antigravity auxiliary side panel (`[data-side-panel-strip]`) enables developers to monitor multiple script logs concurrently in parallel with native terminals, files, and diffs. Adding piped `stdin` handling turns the log viewer into a full interactive terminal mirror, enabling inputs and confirmations directly from the UI.

## What Changes

- **Native Side Panel Tab Integration**: When clicking the "Logs" button for a script, inject or focus a dedicated tab in Antigravity's auxiliary side panel strip (`[data-side-panel-strip]`) with format `[⚡ <script-name> ✕]`, complete with live process status dots (running, stopped, error).
- **Multi-Tab Concurrency**: Support multiple script log tabs open simultaneously. Users can switch between script tabs and native panels seamlessly. Closing a tab (`✕`) closes only the UI view without terminating background execution.
- **Non-Destructive Panel Mounting**: Mount an isolated host container (`#agy-sidepanel-logs-host`) positioned over `[data-side-panel-body]` that activates when a script log tab is focused and hides cleanly when native tabs (terminals, diffs, files) are clicked, preserving native React state.
- **Deprecation of Floating Drawer**: Completely deprecate and remove the floating `#agy-log-drawer` overlay and backdrop.
- **Interactive Stdin Mirroring**:
  - Configure Node `child_process.spawn` with `stdio: ['pipe', 'pipe', 'pipe']` in `ProcessManager`.
  - Add `sendInput(scriptName, data, project)` in `ProcessManager`.
  - Add a docked input bar at the bottom of the log viewer featuring an interactive text input, immediate quick-action buttons (`[y]`, `[n]`), and Enter-key submission.
  - Echo submitted input lines into the log view (e.g. `❯ <input>`) with distinct visual styling for a faithful audit trail.
- **API & IPC Support**:
  - Add `POST /api/scripts/:name/input` REST endpoint for piping input.
  - Handle `{ type: 'input', scriptName, project, data }` in the WebSocket stream (`/api/stream`) for real-time bidirectional communication.

## Capabilities

### New Capabilities

- `log-viewer`: Native side panel log tab integration, concurrent multi-tab viewing, ANSI log streaming, and bidirectional stdin terminal interaction.

### Modified Capabilities

None.

## Impact

- **Backend (`src/process-manager.js`)**: Spawning changes from `stdio[0] = 'ignore'` to `'pipe'`. Add `sendInput` method handling `child.stdin.write(...)` with error checks.
- **Server API (`src/server.js`)**: Add `POST /api/scripts/:name/input` and handle incoming WebSocket input messages.
- **Frontend Injector (`injector/ui-bundle.js`)**: Replace `#agy-log-drawer` implementation with a native side panel tab manager, tab strip injector, body host overlay, and docked stdin input bar.
- **Dependencies**: No external dependencies added; uses native DOM APIs and existing WebSocket/REST infrastructure.
