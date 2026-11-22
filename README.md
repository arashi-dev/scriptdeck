# Script Menu & Concurrent Runner Platform

A Turborepo monorepo decoupling the background script runner daemon from client-specific GUI plugins (Antigravity 2.0, with future support for Claude, Codex, and MCP agent tools). It automatically discovers scripts inside `package.json`, injects an interactive quick-launch menu into the IDE sidebar, runs scripts concurrently, provides desktop notifications, and streams logs to in-app viewers.

---

## Monorepo Architecture

```
antigravity-script-menu/
+-- apps/
|   +-- core/                 # Standalone core daemon app ("core-script-menu")
|   |   +-- src/              # Process pool, package watcher, REST/WS server
|   |   +-- tests/            # Daemon & process manager unit tests
|   |
|   +-- antigravity/          # Antigravity GUI client ("antigravity-plugin-script-menu")
|   |   +-- plugin.json       # Antigravity plugin manifest
|   |   +-- sidecars/         # Sidecar configuration pointing to core daemon
|   |   +-- src/injector/     # Modular DOM components bundled with Bun
|   |   +-- src/web/          # Aux pane webview (log viewer)
|   |   +-- dist/             # Compiled browser bundle (ui-bundle.js)
|   |   +-- tests/            # Placement and UI unit tests
|   |
|   +-- [future: claude, codex]
|
+-- packages/
|   +-- shared/               # Common protocol constants & schemas ("@script-menu/shared")
|
+-- pnpm-workspace.yaml       # pnpm workspace definition
+-- turbo.json                # Turborepo task orchestrator
```

---

## Features

- ⚡ **Seamless In-App Sidebar Integration**: Injects a script launcher button directly next to project headers in the Antigravity sidebar.
- 📦 **Automatic Discovery & Live Reloading**: Watches `package.json` for changes and dynamically refreshes the menu.
- 🛠 **Package Manager Auto-Detection**: Detects `packageManager` or root lockfiles (`pnpm`, `yarn`, `bun`, `npm`).
- 🚀 **Concurrent Background Execution**: Run multiple scripts simultaneously without blocking the IDE or chat.
- 🔔 **Smart Desktop Notifications**: Triggers native toast notifications when background scripts finish (suppressed when viewing logs).
- 🖥️ **Dual-Surface Log Viewer**:
  - **Slide-out Quick Drawer**: In-window terminal log viewer with ANSI color parsing and search filter.
  - **Auxiliary Pane Tab**: Registered through Antigravity's sidecar web UI specification (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`).
- 🛑 **Process-Tree Termination**: Cleanly stops process trees on Windows (`taskkill /T /F`) and POSIX systems.
- 🤖 **Future MCP Ready**: Decoupled core daemon is structured to expose Model Context Protocol (MCP) endpoints for AI agents.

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
This builds `@script-menu/shared`, runs `bun build` to produce `apps/antigravity/dist/ui-bundle.js`, and verifies `apps/core`.

### 3. Run All Tests
```bash
pnpm test
```
Runs all 47 unit and integration tests across `@script-menu/shared`, `apps/core`, and `apps/antigravity`.

---

## Installation into Antigravity 2.0

### Link Plugin & Sidecar
```bash
node scripts/install-plugin.js
```
This creates a junction under `~/.gemini/config/plugins/antigravity-script-menu` pointing to `apps/antigravity` and configures the daemon sidecar to launch `apps/core`.

### Uninstall
```bash
node scripts/uninstall-plugin.js
```

---

## License

MIT
