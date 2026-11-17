# Design: Antigravity Package.json Script Menu & Concurrent Runner

## Context

See [proposal.md](proposal.md) for background motivation and problem statement.

Antigravity 2.0 is an Electron-based desktop IDE. The sidebar displays project information under `[data-testid="project-header"]`, while custom web UIs can be embedded via the Auxiliary Pane (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`). The desktop shell exposes its Chrome DevTools port at `%APPDATA%\Antigravity\DevToolsActivePort`. This design leverages these runtime primitives to mount a seamless in-app menu and dual-surface log viewers.

## Goals / Non-Goals

**Goals:**
- Detect package scripts from the workspace's root `package.json` with live filesystem watching.
- Automatically identify the package manager (`pnpm`, `yarn`, `bun`, `npm`) based on `packageManager` and lockfiles.
- Inject a script launcher button directly next to the project icon and label in the Antigravity sidebar (`[data-testid="project-header"]`).
- Enable multiple scripts to run concurrently without blocking the IDE.
- Provide clean process-tree termination for Windows and POSIX environments.
- Support dual-surface log viewing: an in-window slide-out quick drawer and an Auxiliary Pane tab.
- Deliver smart desktop completion notifications only when the user is not actively watching that script's logs.

**Non-Goals:**
- Implementing an interactive terminal emulator (PTY input/stdin interaction) in v1. v1 focuses on stdout/stderr streaming and task execution.
- Arbitrary script editing through the GUI (scripts are managed in `package.json`).
- Remote execution over SSH or container clusters (execution is local to the active workspace).

## Decisions

### 1. Chrome DevTools Protocol (CDP) for In-App DOM Injection
- **Decision**: Connect the background Node.js sidecar daemon to Antigravity's Electron renderer using WebSocket CDP via `%APPDATA%\Antigravity\DevToolsActivePort`.
- **Rationale**: Antigravity's renderer is an Electron webview. CDP allows reliable, non-intrusive DOM injection of the trigger button next to `[data-testid="project-header"]` and mounts the slide-out drawer without modifying the core IDE application bundle.
- **Alternatives Considered**:
  - *Aux Pane Only*: Restricting the UI solely to the Auxiliary Pane requires opening a side tab to see scripts. Placing the trigger button directly next to the project label delivers zero-friction 1-click access.
  - *Modifying app.asar*: High risk of breakage across Antigravity updates and clobbers code signing. CDP is non-destructive and survives updates.

### 2. Dual-Surface Log Viewer Architecture
- **Decision**: Provide both an in-window slide-out drawer (Surface 1) and a dedicated Auxiliary Pane web view (Surface 2).
- **Rationale**:
  - *Slide-out Drawer*: Ideal for fast, low-friction checks while remaining in chat or viewing code.
  - *Aux Pane View*: Ideal for persistent split-screen monitoring while working on long-running watch tasks (e.g. `npm run dev`).
- **Alternatives Considered**:
  - *Popup Modals*: Obstructs the workspace and interferes with user typing.
  - *External Terminal Windows*: Clutters the OS desktop with terminal windows.

### 3. Process Tree Management & Windows Termination
- **Decision**: Spawn child processes using Node `child_process.spawn` with `detached: false` (or process groups), and terminate using process-tree killing (`taskkill /pid <PID> /T /F` on Windows; `kill -TERM -- -<PGID>` on POSIX).
- **Rationale**: On Windows, spawning `npm.cmd` launches a cmd wrapper that spawns `node.exe`, which may spawn build tools (e.g. `esbuild.exe`). Calling `process.kill()` kills only the wrapper, leaving orphan child processes hogging ports and CPU.
- **Alternatives Considered**:
  - Standard `process.kill()`: Leaves orphan processes on Windows.

### 4. Local IPC Micro-Server (HTTP + WebSocket)
- **Decision**: Sidecar daemon exposes a lightweight local HTTP/WebSocket server bound strictly to `127.0.0.1` on an ephemeral port.
- **Rationale**: Both the injected drawer and the Auxiliary Pane iframe communicate over standard JSON-RPC / REST / WebSocket to query scripts, receive status changes, and stream terminal chunks.
- **Alternatives Considered**:
  - *CDP console message snooping*: Unidirectional, fragile, and noisy.
  - *File-based polling*: High latency and excessive disk I/O for streaming terminal output.

### 5. Package Manager Detection Precedence
- **Decision**: Check `package.json`'s `packageManager` string first. If absent, inspect workspace root for `pnpm-lock.yaml` -> `pnpm`, `yarn.lock` -> `yarn`, `bun.lockb`/`bun.lock` -> `bun`, `package-lock.json` -> `npm`. Fall back to `npm`.
- **Rationale**: Respects modern Corepack and monorepo standards (`packageManager`), followed by explicit lockfile signatures.

### 6. Active Viewing Detection & Smart Notification Logic
- **Decision**: Injected UI reports viewing state (`activeViewedScript: string | null`) to the sidecar server. When a process terminates:
  - If `activeViewedScript === script.name` and document has focus -> suppress notification.
  - Otherwise -> dispatch OS desktop notification with script name, exit status, and duration.
- **Rationale**: Prevents notification spam when the user is already looking at the terminal output, while guaranteeing alerts when working in another tab, file, or application.

## Component Architecture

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

## Risks / Trade-offs

- **[Risk]** Port conflict or collision with DevToolsActivePort.
  - *Mitigation*: Read `%APPDATA%\Antigravity\DevToolsActivePort` dynamically on startup and monitor for file changes / re-connection.
- **[Risk]** Large volume of streaming stdout filling RAM.
  - *Mitigation*: Cap in-memory log buffer to a fixed ring buffer (e.g. 10,000 lines per script) with FIFO eviction.
- **[Risk]** Windows PATH resolution for `pnpm` / `yarn` / `bun` / `npm`.
  - *Mitigation*: Use `shell: true` with `cross-spawn` semantics so Windows `.cmd` wrappers resolve seamlessly.
- **[Risk]** Antigravity window navigation or re-render removing the button.
  - *Mitigation*: `MutationObserver` on the sidebar navigation root re-attaches the trigger button if removed.
