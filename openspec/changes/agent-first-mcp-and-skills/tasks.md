# Tasks

## 1. MCP Stdio Server & Tool Handlers in CLI

- [x] 1.1 Implement MCP JSON-RPC 2.0 stdio server loop in `apps/cli/src/mcp-server.js` and verify protocol initialization handshake over stdio
- [x] 1.2 Implement `scriptdeck_list_scripts` MCP tool returning compact script metadata and verify response format via unit test
- [x] 1.3 Implement `scriptdeck_run_script` MCP tool with explicit `detach: true | false` execution mode and safeguard timeout; verify via unit test
- [x] 1.4 Implement `scriptdeck_get_logs` MCP tool with ANSI stripping and `max_lines` token limits; verify via unit test
- [x] 1.5 Implement `scriptdeck_stop_script` and `scriptdeck_send_input` MCP tools and verify via unit test
- [x] 1.6 Wire `scriptdeck mcp` subcommand into `apps/cli/src/cli.js` and verify stdio invocation from the CLI

## 2. Universal Agent Skills

- [x] 2.1 Author `apps/antigravity/skills/scriptdeck/SKILL.md` with triggers, mental models, and copy-paste recipes for background services and build/test tasks
- [x] 2.2 Update `apps/antigravity/plugin.json` and `mcp_config.json` to register the MCP server and skills within Antigravity

## 3. Automated Single-Step Agent Installer

- [x] 3.1 Implement `scripts/setup-agent.js` to globally link `scriptdeck` CLI into system PATH (`npm link`)
- [x] 3.2 Implement Antigravity plugin, sidecar, global MCP (`~/.gemini/config/mcp_config.json`), and universal skill installation in `scripts/setup-agent.js`
- [x] 3.3 Implement non-destructive auto-discovery and MCP registration for Gemini CLI, Claude Desktop, Claude Code, Cursor IDE, and OpenAI Codex in `scripts/setup-agent.js`; verify with unit tests
- [x] 3.4 Add `pnpm run setup:agent` script to root `package.json` and verify single-step installer execution

## 4. End-to-End Integration & Documentation

- [x] 4.1 Run full monorepo test suite (`pnpm test`) across all packages and verify 100% test pass rate
- [x] 4.2 Update `README.md` with agent-first documentation, MCP tool specifications, and single-step setup guide
