# Design

## Context

See `proposal.md` for motivation.

The Antigravity plugin (`apps/antigravity`) is injected into the Antigravity 2.0 desktop renderer via CDP. Previously, log viewing was implemented as a custom DOM overlay (`#agy-sidepanel-logs-host`) with a custom ANSI parser and a virtual stdin input bar.

Through live runtime inspection, we confirmed that Antigravity 2.0 hosts a native integrated terminal service accessible via its internal React service tree:
- `commandsService.executeCommand("openNewTerminalTab")` creates a native terminal tab.
- `terminalService.processesById` manages active terminal processes, exposing `.input(data)` to pass input to the terminal shell.
- `terminalService.focus(terminalId)` focuses an existing terminal tab.

## Goals / Non-Goals

**Goals:**
- Replace custom log overlays with native integrated terminal tabs.
- Pass `scriptdeck attach <script>` for running scripts (interactive PTY).
- Pass `scriptdeck logs <script>` for stopped scripts (historical log scrollback).
- Track and re-use terminal sessions per script (Option B).
- Replace text buttons in the script list popover with compact SVG Play/Stop and Debug/Terminal icon buttons.
- Remove obsolete custom drawer, ANSI parser, and overlay DOM code.

**Non-Goals:**
- Implementing terminal emulation inside the webview (delegated to Antigravity's native terminal).
- Managing OS-level terminal windows outside Antigravity.
- Modifying backend daemon core logic.

## Decisions

### 1. Antigravity Terminal Service Discovery and Invocation
- **Approach**: Locate `commandsService` and `terminalService` by traversing the React fiber tree from the document root. Cache references on `window.__AGY_COMMANDS_SERVICE__` and `window.__AGY_TERMINAL_SERVICE__`.
- **Command Invocation**: Call `commandsService.executeCommand("openNewTerminalTab")` to create a new terminal tab.
- **PTY Input Dispatch**: Capture the newly created `terminalId` by comparing `terminalService.processesById` before and after tab creation (or attaching to `terminalService.createTerminalEvents`). Wait a brief initialization tick (~200ms) for the shell prompt to become ready, then invoke `proc.input(command + "\r\n")`.
- **Rationale**: Programmatic execution via internal command services is completely reliable, works regardless of OS keybinding differences, and does not interfere with the user's active keyboard state.
- **Alternatives Considered**: Emulating keyboard shortcut `Ctrl+T` or `Ctrl+Shift+\``. Rejected because keyboard event simulation can fail if window focus is not on the expected target element.

### 2. Option B Terminal Session Tracking and Re-use
- **Approach**: Maintain a session tracking map:
  ```javascript
  const scriptToTerminalMap = new Map(); // scriptKey -> terminalId
  ```
- When the user triggers terminal inspection for `<script>`:
  1. Check if `scriptToTerminalMap.has(scriptKey)`.
  2. If present and `terminalService.processesById.has(terminalId)`:
     - Call `terminalService.focus(terminalId)` to bring the existing tab to the foreground.
  3. If not present or already closed:
     - Open a new terminal tab, record the new `terminalId` in `scriptToTerminalMap`, and dispatch the appropriate command.
- **Rationale**: Prevents cluttering the tab strip with multiple duplicate terminal tabs for the same script while allowing users to keep interactive attached sessions open.

### 3. Context-Aware Command Dispatch
- **Running Script**: Dispatch `scriptdeck attach <script>`:
  - Connects to the daemon WebSocket stream.
  - Enables full interactive terminal features (ANSI color, interactive prompts, cursor navigation).
  - Users can detach anytime with `Ctrl+P, Ctrl+Q`.
- **Stopped / Idle / Exited Script**: Dispatch `scriptdeck logs <script>`:
  - Fetches and writes historical stdout/stderr logs directly into the terminal scrollback.
  - Leaves the shell prompt ready for subsequent user commands.
- **Global PATH Assumption**: Commands are issued directly as `scriptdeck ...`, assuming the `@scriptdeck/cli` binary has been linked or installed globally via package managers (`pnpm link --global` or `pnpm add -g @scriptdeck/cli`).

### 4. Icon-Only Action Buttons in Script Popover
- Replace `<button class="agy-btn-action">Run</button>` and `<button class="agy-btn-action">Logs</button>` with compact SVG icon buttons:
  - **Play Icon**: Rendered when script is idle/stopped. Triggers script run.
  - **Stop Icon**: Rendered when script is running. Triggers script termination.
  - **Debug / Terminal Icon**: Rendered on all rows. Triggers integrated terminal launch/attach.
- Buttons include accessible `title` tooltips ("Run script", "Stop script", "Open terminal logs").
- Existing scroll-position preservation logic (`projectScrollMap` and `prevScroll`) is retained and continues to maintain scroll offset when icon buttons are clicked.

### 5. Removal of Custom Log Overlays and Drawers
- Deprecate and remove `#agy-sidepanel-logs-host` DOM injection and `sidepanel-tabs.js`.
- Remove `#agy-log-drawer` and `log-drawer.js`.
- Remove `ansi.js` ANSI-to-HTML parser from the browser injector bundle.
- This substantially reduces the size of `dist/ui-bundle.js` and eliminates DOM overhead.

## Risks / Trade-offs

- **[Risk] Shell prompt initialization delay**: If the command string is sent to the terminal before the shell (PowerShell or Bash) has fully initialized its input stream, the input might be lost.
  - *Mitigation*: Introduce a 200ms delay between terminal creation and `proc.input()` dispatch, ensuring the shell PTY is listening.
- **[Risk] `scriptdeck` CLI not found in PATH**: If the user hasn't globally linked `@scriptdeck/cli`, the shell will print command not found.
  - *Mitigation*: The project documentation and setup scripts instruct installing/linking `@scriptdeck/cli` globally via pnpm.
- **[Risk] React Fiber obfuscation in future Antigravity builds**: Internal React property names (`__reactFiber$*`) or service keys could change in major IDE updates.
  - *Mitigation*: Use defensive property discovery looking for `commandsService` and `processesById` across fiber memoized props and context values.
