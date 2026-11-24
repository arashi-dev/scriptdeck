# Proposal

## Why

The current log viewer in the Antigravity plugin relies on custom overlay DOM structures (`#agy-sidepanel-logs-host`), slide-out drawers, a custom ANSI-to-HTML parser, and a simulated stdin docking bar. This custom architecture adds bundle bloat, risks layout collisions with native Antigravity views, and cannot match the full-fidelity experience (interactive PTY, ANSI 24-bit truecolor, shell auto-completions, native keyboard shortcuts, resizing, and copy-paste) provided by Antigravity's native integrated terminal.

Replacing the custom log panel with Antigravity's native integrated terminal leverages the `@scriptdeck/cli` (`scriptdeck attach` and `scriptdeck logs`) to deliver a true interactive terminal session while greatly simplifying the plugin frontend.

## What Changes

- **Antigravity Integrated Terminal Integration**: When launching terminal/logs for a script, invoke Antigravity's native `commandsService.executeCommand("openNewTerminalTab")` and write to the PTY stream via `terminalService`.
- **Context-Aware Command Dispatching**:
  - If the script is running: automatically pass `scriptdeck attach <script>` to attach an interactive PTY session over WebSocket.
  - If the script is not running: automatically pass `scriptdeck logs <script>` to dump historical execution logs into the terminal scrollback.
- **Terminal Re-use & Focus (Option B)**: Track open terminal IDs per script (`scriptToTerminalMap`). If an attached terminal is already active for a script, focus that existing tab rather than spawning redundant terminal tabs.
- **Icon-Only Action Buttons**: Replace the text action buttons (`Run`, `Stop`, `Logs`) in the popover script list rows with compact, high-density SVG icon buttons:
  - Play (▶) / Stop (⏹) icon toggle
  - Debug / Terminal icon button with tooltip
- **Removal of Custom Log Overlays**: Remove `#agy-sidepanel-logs-host`, the slideout log drawer, virtual stdin docking bar (`agy-sidepanel-stdin-dock`), and custom ANSI parsing in the injector bundle.

## Capabilities

### Modified Capabilities
- `log-viewer`: Replaces custom DOM log overlay and drawer views with Antigravity integrated terminal execution, supporting `scriptdeck attach` for running scripts, `scriptdeck logs` for historical logs, and terminal session re-use.
- `script-menu-ui`: Replaces text-based action buttons in the script launcher popover with compact Play/Stop and Debug/Terminal icon buttons.

## Impact

- `apps/antigravity`:
  - `src/injector/index.js` and `menu-popover.js`: Replaced text action buttons with icon buttons; wired terminal launch helper to Antigravity `commandsService` and `terminalService`.
  - Deprecates and removes `sidepanel-tabs.js` DOM injection and `log-drawer.js`.
- `apps/cli`: Acts as the terminal-side client via globally available `scriptdeck` binary.
