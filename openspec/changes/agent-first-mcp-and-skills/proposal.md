# Proposal

## Why

AI agents (such as Antigravity, Claude Code, Cursor, Windsurf, and Claude Desktop) frequently need to discover, execute, and monitor package scripts (e.g. running builds, executing tests, or starting background dev servers). Currently, agents default to unmonitored shell commands (`run_command`, raw bash), which causes long-running processes to hang turns, produces massive ANSI-polluted log output that exhausts token budgets, leaves dangling orphaned processes, and requires multi-turn polling loops.

ScriptDeck is already equipped with a robust background daemon, process manager, and PTY log stream. By introducing a token-optimized Model Context Protocol (MCP) server, comprehensive Agent Skills, and an automatic zero-touch installer, ScriptDeck becomes the universal execution layer for AI agents across every workspace with zero changes required in user repositories.

## What Changes

- Add `scriptdeck mcp` subcommand to `apps/cli` implementing the Model Context Protocol (MCP) JSON-RPC standard over stdio.
- Expose 5 token-optimized MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`, and `scriptdeck_send_input`).
- Provide explicit `detach: true | false` execution in `scriptdeck_run_script` for zero-latency background execution on dev servers and instant one-turn exit/tail returns on builds/tests.
- Implement ANSI stripping and token truncation safeguards (`max_lines`) in `scriptdeck_get_logs`.
- Create a dedicated universal Agent Skill (`SKILL.md`) providing decision trees and copy-paste recipes for AI agents to prefer ScriptDeck over raw shell commands.
- Implement an automated single-step setup script (`node scripts/setup-agent.js` / `pnpm run setup:agent`) that registers global CLI PATH, Antigravity plugin, sidecar, MCP servers, and agent skills across Antigravity, Claude Code, Claude Desktop, and Cursor without modifying target project repositories.

## Capabilities

### New Capabilities
- `mcp-server`: Model Context Protocol stdio server providing tool-based script discovery, execution, log inspection, and process management.
- `agent-skills`: Universal Agent Skill definition guiding AI agents to properly discover, launch, monitor, and troubleshoot workspace scripts.
- `agent-environment-installer`: Automated single-step setup script provisioning global PATH, Antigravity integration, third-party agent configs, and universal skills with zero repo pollution.

### Modified Capabilities
<!-- None: existing daemon and UI capabilities remain intact. -->

## Impact

- `apps/cli`: Add `mcp` subcommand and stdio JSON-RPC server with tool handlers connecting to `@scriptdeck/core` daemon via `DaemonClient`.
- `apps/antigravity`: Add `mcp_config.json` manifest and `skills/scriptdeck/SKILL.md`.
- `scripts/`: Add `setup-agent.js` orchestrating global CLI links, Antigravity plugin/sidecar/MCP config, and automatic discovery/updates of Gemini CLI, Claude, Cursor, and Codex global MCP configs.
- No breaking changes to existing CLI or daemon REST/WebSocket APIs.
