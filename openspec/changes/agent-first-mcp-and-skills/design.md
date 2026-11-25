# Design

## Context

See `proposal.md` for motivation.

ScriptDeck is structured as a pnpm monorepo consisting of `@scriptdeck/core` (daemon, PTY runner, package watcher, REST/WS server), `@scriptdeck/cli` (terminal CLI), and `@scriptdeck/antigravity` (IDE plugin, aux-pane UI, sidecar config). The CLI already utilizes `DaemonClient` to locate or auto-spawn the background daemon on demand.

To make ScriptDeck agent-first, we need a lightweight stdio JSON-RPC transport implementing the Model Context Protocol (MCP), a comprehensive Agent Skill specification, and a zero-touch global installer.

## Goals / Non-Goals

**Goals:**
- Provide `scriptdeck mcp` stdio JSON-RPC server within `apps/cli`.
- Expose 5 token-optimized MCP tools (`list_scripts`, `run_script`, `get_logs`, `stop_script`, `send_input`).
- Provide explicit `detach: true | false` execution with sub-500ms startup for background servers and synchronous exit/tail return for builds/tests.
- Implement ANSI code stripping and token-safe line truncation (`max_lines: 50`) in log retrieval.
- Author an Agent Skill (`SKILL.md`) providing clear decision trees and execution recipes.
- Implement an automated installer (`scripts/setup-agent.js`) configuring Antigravity, Claude, and Cursor globally without touching target project files.

**Non-Goals:**
- Modifying target repository codebases (zero `AGENTS.md` or repo-level `.mcp.json` files).
- Replacing the core daemon or rewriting PTY process management.
- Exposing raw terminal PTY streams directly over MCP (MCP tools should be discrete request-response actions).

## Decisions

### 1. Embed MCP server inside `apps/cli` (`scriptdeck mcp`)
- **Rationale**: Keeps distribution to a single binary. Once `scriptdeck` is linked or installed, both terminal CLI and agent MCP are immediately functional. Reuses existing `DaemonClient` for transparent daemon lifecycle management.
- **Alternatives considered**: A separate `apps/mcp` package in Turborepo. Rejected due to increased build/link overhead and binary fragmentation.

### 2. Lightweight stdio JSON-RPC 2.0 implementation
- **Rationale**: Implementing the core MCP methods (`initialize`, `tools/list`, `tools/call`) via standard stdio JSON-RPC keeps the CLI startup instant (<50ms) and minimizes external dependencies.
- **Protocol Guard**: All diagnostic logs in `scriptdeck mcp` MUST write to `stderr`. `stdout` is strictly dedicated to JSON-RPC protocol frames.

### 3. Explicit `detach` parameter in `scriptdeck_run_script`
- **Rationale**:
  - `detach: true`: For dev servers, watchers, and daemons. Spawns immediately and returns `{ status: "running", pid }` in <500ms without blocking turn execution.
  - `detach: false`: For builds, tests, and linter tasks. Waits for the process to exit and returns `{ exitCode, durationMs, outputTail }` in a single turn.
  - Safeguard: If `detach: false` runs past `timeout_seconds` (default: 45s), it detaches automatically and informs the agent to inspect logs with `scriptdeck_get_logs`.
- **Alternatives considered**: Automatic guessing or waiting 10s by default. Rejected because AI agents know whether a task is a server or build, and unnecessary wait times waste interactive latency.

### 4. Zero-Touch Multi-Agent Global Installer (`scripts/setup-agent.js`)
- **Rationale**: Developers and teams do not want AI configuration files committed to individual git repositories. The installer configures:
  1. Global CLI PATH (`npm link apps/cli`).
  2. Antigravity plugin copied as a real directory (`~/.gemini/config/plugins/scriptdeck`, avoiding Windows Junctions skipped by Antigravity's Go plugin loader) and standalone sidecar (`~/.gemini/config/sidecars/scriptdeck/sidecar.json`).
  3. Antigravity global MCP (`~/.gemini/config/mcp_config.json`, symlinked from `~/.gemini/antigravity/mcp_config.json`) using `process.execPath` + absolute `apps/cli/bin/scriptdeck.js` (`["mcp"]`), while keeping `apps/antigravity/mcp_config.json` in the source repo for standalone `agy plugin install` validation.
  4. Gemini CLI (`~/.gemini/settings.json` and `~/.gemini/skills/scriptdeck/SKILL.md`).
  5. Claude Desktop (`%APPDATA%/Claude/claude_desktop_config.json` or `~/Library/Application Support/Claude/...`).
  6. Claude Code (`~/.claude.json` and `~/.claude/skills/scriptdeck/SKILL.md`).
  7. Cursor IDE (`~/.cursor/mcp.json` and `~/.cursor/skills/scriptdeck/SKILL.md`).
  8. OpenAI Codex (`~/.codex/config.toml` and `~/.codex/skills/scriptdeck/SKILL.md`) and universal `~/.agents/skills/scriptdeck/SKILL.md`.
- **Safety**: Reads existing JSON configs, parses safely, merges the `scriptdeck` entry, and writes back without clobbering other tools or settings.

## Risks / Trade-offs

- **[Risk]**: Third-party agent configuration file path variations across operating systems.
  - **Mitigation**: Cross-platform path resolution covering Windows (`APPDATA`, `USERPROFILE`), macOS (`~/Library/...`), and Linux (`~/.config/...`).
- **[Risk]**: Verbose script logs exhausting LLM context windows.
  - **Mitigation**: Hard default limit of 50 lines (max 200) and automated stripping of ANSI escape sequences before returning log text.
- **[Risk]**: Stdio collision between daemon warnings and MCP protocol.
  - **Mitigation**: Redirect all console logs in MCP mode to `stderr`.
