# ScriptDeck — Universal Script & Task Runner Platform

The command deck for your package scripts — discover, launch concurrently, and stream live logs directly across your terminal CLI, IDE workspace, and AI agents.

---

## Monorepo Architecture

```text
scriptdeck/
+-- apps/
|   +-- core/                 # Standalone core daemon app ("@scriptdeck/core")
|   |   +-- src/              # Process pool, package watcher, REST/WS server
|   |   +-- tests/            # Daemon & process manager unit tests
|   |
|   +-- antigravity/          # Antigravity IDE client ("@scriptdeck/antigravity")
|   |   +-- plugin.json       # ScriptDeck plugin manifest
|   |   +-- sidecars/         # Sidecar configuration pointing to core daemon
|   |   +-- src/injector/     # Modular DOM components bundled with Bun
|   |   +-- src/web/          # Aux pane webview (log viewer)
|   |   +-- dist/             # Compiled browser bundle (ui-bundle.js)
|   |   +-- tests/            # Placement and UI unit tests
|   |
|   +-- [future: cli, mcp]    # Standalone terminal CLI and Model Context Protocol server
|
+-- packages/
|   +-- shared/               # Common protocol constants & schemas ("@scriptdeck/shared")
|
+-- pnpm-workspace.yaml       # pnpm workspace definition
+-- turbo.json                # Turborepo task orchestrator
```

---

## Features

- ⚡ **Seamless In-App Workspace Integration**: Injects a script launcher button directly next to project headers in the IDE sidebar.
- 📦 **Automatic Discovery & Live Reloading**: Watches `package.json` for changes and dynamically refreshes scripts and package managers.
- 🛠 **Package Manager Auto-Detection**: Detects `packageManager` or root lockfiles (`pnpm`, `yarn`, `bun`, `npm`).
- 🚀 **Concurrent Background Execution**: Run multiple scripts simultaneously without blocking the IDE or chat.
- 🔔 **Smart Desktop Notifications**: Triggers native toast notifications when background scripts finish (suppressed when viewing logs).
- 🖥️ **Dual-Surface Log Viewer**:
  - **Slide-out Quick Drawer**: In-window terminal log viewer with ANSI color parsing and search filter.
  - **Auxiliary Pane Tab**: Registered through Antigravity's sidecar web UI specification (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`).
- 🛑 **Process-Tree Termination**: Cleanly stops process trees on Windows (`taskkill /T /F`) and POSIX systems.
- 🤖 **Universal Platform Ready**: Built with a decoupled core daemon designed to support terminal CLIs, IDE plugins, and Model Context Protocol (MCP) servers for AI assistants.

---

## Development & Build

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Build Monorepo (Turborepo + Bun)
```bash
pnpm run build
```
This builds `@scriptdeck/shared`, runs `bun build` to produce `apps/antigravity/dist/ui-bundle.js`, and verifies `@scriptdeck/core`.

### 3. Run All Tests
```bash
pnpm test
```
Runs all 47 unit and integration tests across `@scriptdeck/shared`, `@scriptdeck/core`, and `@scriptdeck/antigravity`.

---

## Installation into Antigravity 2.0

### Link Plugin & Sidecar
```bash
node scripts/install-plugin.js
```
This creates a link under `~/.gemini/config/plugins/scriptdeck` pointing to `apps/antigravity` and configures the daemon sidecar to launch `@scriptdeck/core`.

### Uninstall
```bash
node scripts/uninstall-plugin.js
```

---

## License

MIT
