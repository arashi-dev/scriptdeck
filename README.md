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
|   +-- cli/                  # Terminal CLI and MCP stdio server ("@scriptdeck/cli")
|   |   +-- src/mcp-server.js # Model Context Protocol JSON-RPC 2.0 stdio engine
|   |   +-- src/cli.js        # Terminal commands: ls, ps, run, logs, stop, mcp
|   |   +-- tests/            # CLI, formatter, MCP server, and installer unit tests
|   |
|   +-- antigravity/          # Antigravity IDE client ("@scriptdeck/antigravity")
|   |   +-- plugin.json       # ScriptDeck plugin manifest
|   |   +-- mcp_config.json   # Antigravity plugin MCP server declaration
|   |   +-- skills/           # Agent Skills (SKILL.md) for Antigravity & LLM assistants
|   |   +-- sidecars/         # Sidecar configuration pointing to core daemon
|   |   +-- src/injector/     # Modular DOM components bundled with Bun
|   |   +-- src/web/          # Aux pane webview (log viewer)
|   |   +-- dist/             # Compiled browser bundle (ui-bundle.js)
|   |   +-- tests/            # Placement and UI unit tests
|
+-- packages/
|   +-- shared/               # Common protocol constants & schemas ("@scriptdeck/shared")
|
+-- scripts/
|   +-- setup-agent.js        # Single-step universal installer across all AI agents
|   +-- install-plugin.js     # Antigravity plugin and sidecar linker
|   +-- uninstall-plugin.js   # Cleanup script
|
+-- pnpm-workspace.yaml       # pnpm workspace definition
+-- turbo.json                # Turborepo task orchestrator
```

---

## Features

- 🤖 **Agent-First Architecture**: Built-in Model Context Protocol (MCP) stdio server (`scriptdeck mcp`) allowing AI agents (Antigravity, Gemini CLI, Claude Code, Cursor, Claude Desktop, OpenAI Codex) to run and supervise package scripts without turn blocking or context token exhaustion.
- ⚡ **Zero Target Repository Pollution**: Operates entirely from user/environment level configs. Your project repositories require **zero** git changes (no `AGENTS.md` or repo-level `.mcp.json` required).
- 🧠 **Token-Optimized MCP Tool Suite**:
  - `scriptdeck_list_scripts`: Compact script inventory without noisy metadata.
  - `scriptdeck_run_script`: Explicit `detach: true` (<500ms background launch for dev servers) vs `detach: false` (waits for exit, returns exitCode and log tail in a single turn for builds/tests).
  - `scriptdeck_get_logs`: Automatic ANSI escape code stripping and line limiting (`max_lines: 50`) to conserve context tokens.
  - `scriptdeck_stop_script`: Clean process-tree termination.
  - `scriptdeck_send_input`: Interactive stdin for prompts.
- 🛠 **Single-Step Universal Setup**: `pnpm run setup:agent` configures global PATH, Antigravity plugin/sidecar/MCP, Gemini CLI, Claude Desktop, Claude Code, Cursor IDE, OpenAI Codex, and global skills automatically.
- ⚡ **Seamless In-App Workspace Integration**: Injects a script launcher button directly next to project headers in the IDE sidebar.
- 📦 **Automatic Discovery & Live Reloading**: Watches `package.json`, `Cargo.toml`, etc. for changes and dynamically refreshes scripts and package managers.
- 🛠 **Package Manager Auto-Detection**: Detects `packageManager` or root lockfiles (`pnpm`, `yarn`, `bun`, `npm`, `cargo`).
- 🚀 **Concurrent Background Execution**: Run multiple scripts simultaneously without blocking the IDE or chat.
- 🔔 **Smart Desktop Notifications**: Triggers native toast notifications when background scripts finish.
- 🖥️ **Dual-Surface Log Viewer**:
  - **Slide-out Quick Drawer**: In-window terminal log viewer with ANSI color parsing and search filter.
  - **Auxiliary Pane Tab**: Registered through Antigravity's sidecar web UI specification (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`).
- 🛑 **Process-Tree Termination**: Cleanly stops process trees on Windows (`taskkill /T /F`) and POSIX systems.

---

## Universal Agent-First Installation (Single Step)

Equip all AI agents, CLI, and Antigravity in one command:
```bash
pnpm run setup:agent
```
This automatically:
1. Links `scriptdeck` CLI globally into system PATH.
2. Installs the Antigravity plugin (with bundled `SKILL.md`) and configures the daemon sidecar.
3. Registers `scriptdeck` MCP in Antigravity (`~/.gemini/config/mcp_config.json`), Gemini CLI (`~/.gemini/settings.json`), Claude Desktop, Claude Code, Cursor IDE, and OpenAI Codex.
4. Installs the universal Agent Skill (`SKILL.md`) across detected agent skill directories (`~/.agents/skills/`, `~/.gemini/skills/`, `~/.claude/skills/`, `~/.cursor/skills/`, `~/.codex/skills/`).
5. Preserves all target codebases 100% clean (zero files added to repositories).

---

## Manual / Development Setup

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Build Monorepo (Turborepo + Bun)
```bash
pnpm run build
```

### 3. Run All Tests
```bash
pnpm test
```
Runs unit and integration tests across `@scriptdeck/shared`, `@scriptdeck/core`, `@scriptdeck/antigravity`, and `@scriptdeck/cli`.

---

## MCP Server Direct Invocation

To test or run the MCP server over stdio:
```bash
scriptdeck mcp
```
Or view options:
```bash
scriptdeck mcp --help
```

---

## License

MIT
