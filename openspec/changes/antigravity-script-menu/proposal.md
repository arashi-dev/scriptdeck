# Proposal: Antigravity Package.json Script Menu & Concurrent Runner Plugin

## Why

Developers working inside Google Antigravity 2.0 frequently run package scripts (`npm run dev`, `pnpm build`, `test`, `lint`, etc.) while interacting with the agent and navigating their workspace. Currently, executing these scripts requires opening an external terminal or manual command prompts in chat, with no seamless visual status indicators, no concurrent background process management, and no ambient notifications when long tasks finish in the background.

This plugin bridges that gap by directly integrating an intuitive scripts menu into the Antigravity 2.0 sidebar next to the active project header, enabling concurrent execution, smart desktop completion notifications, and real-time streaming logs across both a quick slide-out drawer and the native auxiliary side panel.

## What Changes

- **Automatic Script & Package Manager Discovery**:
  - Automatically locates and parses `package.json` in the workspace root.
  - Watches `package.json` for live edits to update the menu in real time.
  - Auto-detects the preferred package manager using the `packageManager` field or workspace lockfiles (`pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`/`bun.lock`, `package-lock.json`), falling back to `npm`.

- **Antigravity 2.0 Sidebar Integration**:
  - Connects to the Antigravity desktop renderer via the Chrome DevTools Protocol (CDP) using `DevToolsActivePort`.
  - Injects a script launcher button directly next to the project's icon and label in the sidebar (`[data-testid="project-header"]`).
  - Displays a glassmorphic popover menu listing all available scripts with command previews, live status badges, run/stop controls, and a dedicated logs button.

- **Concurrent Script Execution Engine**:
  - Spawns and supervises multiple scripts concurrently in the background without blocking the UI or each other.
  - Manages full process trees on Windows (`taskkill /T /F`) and POSIX systems to prevent orphaned background processes.
  - Tracks live execution status (`idle`, `running`, `success`, `failed`), start timestamps, and elapsed durations.

- **Smart Background Notifications**:
  - Automatically notifies the user when a script finishes or fails IF the user is not actively viewing that script's logs (e.g. drawer is closed, a different script is selected, or the window is minimized/blurred).
  - Delivers notifications via native desktop toast alerts with status, duration, and click-to-focus behavior.

- **Dual-Surface Log Viewer**:
  - **Slide-out Quick Drawer**: Injected in-window drawer for instant zero-latency terminal log streaming, search, ANSI color parsing, auto-scroll toggle, and copy-all.
  - **Dedicated Auxiliary Pane Tab**: Built-in Antigravity side panel view registered through the plugin sidecar (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`), allowing users to dock and view script outputs side-by-side with conversation/artifacts.

## Capabilities

### New Capabilities
- `script-discovery`: Discovers workspace `package.json`, watches for changes, and resolves the preferred package manager from lockfiles or `packageManager` declaration.
- `script-runner-ui`: Injects the scripts action button next to the project header in the Antigravity 2.0 sidebar and renders the interactive scripts popover menu.
- `concurrent-execution`: Supervised concurrent child process execution, PID and process-tree lifecycle management, and ring-buffer stdout/stderr log capture.
- `log-viewer`: Dual-surface log viewing providing an in-window slide-out drawer and an Auxiliary Pane sidecar web UI with ANSI terminal rendering.
- `task-notifications`: Smart background completion notifications triggered when scripts complete outside active log view.

### Modified Capabilities
<!-- None. Greenfield plugin project with no prior specs. -->

## Impact

- **Affected Systems**:
  - Antigravity 2.0 Electron renderer (DOM injection via CDP).
  - Background daemon sidecar running under Node.js (`sidecars/runner/`).
  - Antigravity Auxiliary Pane (registered via `sidecar.json`).
- **Dependencies**:
  - Node.js runtime (v18+ / v22+).
  - WebSocket (native in Node.js 22+, or `ws` fallback for older runtimes).
- **Security & Sandboxing**:
  - Local IPC server bound exclusively to `127.0.0.1` on an ephemeral/internal port.
  - Scripts execute within the user's workspace directory under standard user permissions.
