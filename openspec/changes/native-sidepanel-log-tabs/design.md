# Design

## Context

Antigravity 2.0 features an auxiliary side panel with a top tab strip (`[data-side-panel-strip]`) and body container (`[data-side-panel-body]`). Currently, the script runner opens an injected floating drawer (`#agy-log-drawer`) that obscures editor content, supports only one script at a time, and lacks any mechanism for interactive user input (`stdio: ['ignore', 'pipe', 'pipe']`).

This design specifies how script logs are promoted into first-class tabs in the native auxiliary side panel, and how bidirectional interactive `stdin` streaming is implemented. (See `proposal.md` for background and user motivation).

## Goals / Non-Goals

**Goals:**
- Inject and manage script log tabs (`[⚡ <script-name> ✕]`) in the native side panel tab strip (`[data-side-panel-strip]`).
- Mount a non-destructive log host container (`#agy-sidepanel-logs-host`) in `[data-side-panel-body]` that toggles visibility without modifying native React DOM nodes.
- Maintain independent log buffers and status indicators for multiple concurrently open script tabs.
- Enable bidirectional terminal interaction by switching process spawning to `stdio: ['pipe', 'pipe', 'pipe']`, adding an interactive input bar with custom text input and quick `[y]`/`[n]` buttons, and echoing inputs to the log stream.
- Safely handle Antigravity UI state changes (collapsing/expanding side panel, switching between native tabs and script tabs, React re-renders).

**Non-Goals:**
- Full pseudoterminal (PTY) cursor emulation (e.g. `curses`, full-screen terminal editors like `vim`). Standard line-buffered piped stdin/stdout with ANSI color formatting covers the required interactive input and confirmation workflows without requiring native C++ binary addons (`node-pty`).
- Terminating background processes when closing a tab view. Closing a tab purely hides the UI view; the background process continues execution.

## Decisions

### 1. Side Panel Tab Strip Injection & Mutual Exclusivity
- **Approach**: Custom tabs are injected into the native flex container inside `[data-side-panel-strip]`. Each custom tab is assigned `.agy-aux-tab.agy-script-tab`, matching the native CSS classes (`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border-b-2 transition-colors`).
- **Tab State Coordination**:
  - When an `agy-script-tab` is active: Native tabs in the strip have active classes removed (`border-primary text-foreground` → `border-transparent text-secondary-foreground`), and the custom host `#agy-sidepanel-logs-host` is set to `display: flex`.
  - When a native tab is clicked: Custom tabs have active classes removed, and `#agy-sidepanel-logs-host` is set to `display: none`, revealing the native panel body intact.
- **Alternatives Considered**: Creating an entirely separate side panel container alongside Antigravity's. Rejected because it wastes horizontal screen real estate and fragments navigation.

### 2. Isolated Absolute Overlay Container for Log Bodies
- **Approach**: The container `#agy-sidepanel-logs-host` is injected once as a direct child of `[data-side-panel-body]` styled with `position: absolute; inset: 0; z-index: 20; display: none; flex-direction: column;`. Inside this host, per-script log views (`.agy-script-log-view[data-script="..."]`) are mounted.
- **Rationale**: React owns the children of `[data-side-panel-body]`. Removing or appending non-React DOM nodes directly in the flow can crash React during reconciliations. Using an absolute overlay child with CSS visibility toggling leaves React's virtual DOM reconciliation untouched.

### 3. DOM Resilience via MutationObserver
- **Approach**: Attach a `MutationObserver` to `[data-side-panel-strip]` and `[data-side-panel-body]`. If Antigravity unmounts or re-renders the tab strip or panel body (e.g. when opening/closing native tabs), the observer automatically re-injects the open script tabs and logs host.
- **Alternatives Considered**: Polling with `setInterval`. Rejected due to CPU churn and visible UI flickering.

### 4. Piped Stdin Pipeline
- **ProcessManager**:
  - Update `child_process.spawn` options from `stdio: ['ignore', 'pipe', 'pipe']` to `stdio: ['pipe', 'pipe', 'pipe']`.
  - Store `stdin` stream reference on the managed process record.
  - Implement `sendInput(scriptName, data, project)`:
    - Validates that the process is running and `stdin.writable` is true.
    - Appends a newline `\n` if not already present.
    - Writes data via `child.stdin.write(data, 'utf-8')`.
    - Emits an `input` event on the process manager so WebSocket subscribers receive an echo broadcast.
- **Server API**:
  - `POST /api/scripts/:name/input`: Parses `{ input, project }` and calls `processManager.sendInput(name, input, project)`.
  - WebSocket `/api/stream`: Listens for incoming client messages `{ type: 'input', scriptName, project, data }` and routes directly to `processManager.sendInput`.
- **Alternatives Considered**: Spawning a shell wrapped in `winpty` or `node-pty`. Rejected because native C++ addons break across Electron and Node ABI version differences and introduce complex dependency maintenance on Windows.

### 5. Interactive Docked Input Bar UI
- **Approach**: At the bottom of each script log view, render a docked input bar:
  - Text input field with placeholder `Type input or confirmation... (Press Enter to send)`.
  - Quick action buttons `[y]` and `[n]` for instant one-click confirmations.
  - Send button `[Send]`.
  - Echo sent commands into the log stream styled with a distinct prompt marker: `❯ <data>` in cyan / bold accent.
  - Automatically disabled with a muted state when the process exits.

## Risks / Trade-offs

- **[Side panel collapsed when user opens logs]** → **Mitigation**: When opening a script log tab, check `document.querySelector('button[data-testid="toggle-aux-sidebar"]')`. If `aria-expanded="false"`, dispatch a click to open the side panel automatically.
- **[React re-render wiping injected DOM nodes]** → **Mitigation**: `MutationObserver` on `[data-side-panel-strip]` tracks child mutations and re-mounts active custom tabs idempotently.
- **[Writing to ended or unstarted processes]** → **Mitigation**: `ProcessManager.sendInput()` explicitly verifies process existence and `stdin.writable`, throwing a clear descriptive error if the process is terminated. The UI disables the input bar once the `stopped` status event is received.
- **[Multiple tabs memory footprint]** → **Mitigation**: Cap per-tab log buffer at 2,000 lines (same as existing drawer limit), pruning oldest lines on overflow.
