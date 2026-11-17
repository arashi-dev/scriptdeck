# Antigravity Script Menu & Concurrent Runner Plugin

An Antigravity 2.0 plugin that automatically discovers scripts inside `package.json`, injects an interactive quick-launch menu directly next to the project header in the Antigravity sidebar, runs scripts concurrently, provides smart background desktop notifications, and streams logs to both a quick slide-out drawer and the native auxiliary side panel.

---

## Features

- ⚡ **Seamless In-App Sidebar Integration**: Injects a script launcher button directly next to the project icon and label (`[data-testid="project-header"]`).
- 📦 **Automatic Discovery & Live Reloading**: Watches `package.json` for changes and dynamically refreshes the menu.
- 🛠 **Package Manager Auto-Detection**: Detects `packageManager` or root lockfiles (`pnpm`, `yarn`, `bun`, `npm`).
- 🚀 **Concurrent Background Execution**: Run multiple scripts simultaneously without blocking the IDE or chat.
- 🔔 **Smart Desktop Notifications**: Triggers native toast notifications when background scripts finish (suppressed if you are actively viewing that script's logs).
- 🖥️ **Dual-Surface Log Viewer**:
  - **Slide-out Quick Drawer**: In-window terminal log viewer with ANSI color parsing, auto-scroll toggle, search filter, clear, and copy-all.
  - **Auxiliary Pane Tab**: Registered through Antigravity's sidecar web UI specification (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) to dock logs side-by-side with chat.
- 🛑 **Process-Tree Termination**: Cleanly stops process trees on Windows (`taskkill /T /F`) and POSIX systems to prevent orphaned background tasks.

---

## Installation

### 1. Install & Link Plugin
Run the installation script to link this repository to Antigravity's plugin directory:
```bash
node scripts/install-plugin.js
```
This creates a symlink / junction under `~/.gemini/config/plugins/antigravity-script-menu`.

### 2. Activate in Antigravity
Restart or reload Antigravity 2.0. The plugin daemon sidecar starts automatically and injects the script launcher button into the sidebar.

---

## Architecture Overview

```
+-----------------------------------------------------------------------------------------+
|                                    ANTIGRAVITY 2.0                                      |
|                                                                                         |
|  Sidebar                                        Chat / Main Canvas                      |
|  +------------------------------+               +-------------------------------------+ |
|  | [Icon] [Project] [⚡Scripts]  |               |                                     | |
|  |                        |     |               |                                     | |
|  |                        v     |               |                                     | |
|  |            +---------------+ |               |                                     | |
|  |            | Scripts Menu  | |               |                                     | |
|  |            |---------------| |               |                                     | |
|  |            | [>] dev [Log] | |               |                                     | |
|  |            | [X] bld [Log] | |               |                                     | |
|  |            +---------------+ |               |                                     | |
|  +------------------------------+               +-------------------------------------+ |
|                                                                      |                  |
|                                                                      v                  |
|                                                         +-----------------------------+ |
|                                                         | Slide-out Log Drawer (CDP)  | |
|                                                         | - ANSI parsed terminal      | |
|                                                         | - Active viewing reporter   | |
|                                                         +-----------------------------+ |
+-----------------------------------------------------------------------------------------+
                                 ^                                     ^
                                 | CDP Injection                       | WebSocket / REST
                                 v                                     v
+-----------------------------------------------------------------------------------------+
|                            BACKGROUND PLUGIN SIDECAR                                    |
|                                                                                         |
|  +---------------------+  +----------------------+  +---------------------------------+ |
|  | Package & PM Watch  |  | Process Pool Engine  |  | IPC Server & Event Streamer     | |
|  | - packageManager    |  | - Concurrent runner  |  | - REST: /api/scripts            | |
|  | - Lockfile detector |  | - Tree-kill manager  |  | - WS: /api/stream (logs/status) | |
|  | - chokidar / watch  |  | - Ring buffer memory |  | - Desktop Notification Dispatch | |
|  +---------------------+  +----------------------+  +---------------------------------+ |
+-----------------------------------------------------------------------------------------+
                                                                       |
                                                                       v
                                                          +-----------------------------+
                                                          | Auxiliary Pane Tab View     |
                                                          | (SIDECAR_UI_ENTRYPOINT_     |
                                                          |  AUX_PANE)                  |
                                                          +-----------------------------+
```

---

## Testing

Run the automated test suite:
```bash
npm test
```
All 9 unit and end-to-end integration tests run via Node's native test runner (`node --test`).

---

## License

MIT
