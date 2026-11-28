# Spec Delta

## Purpose

Provides always-on Antigravity plugin rules and deterministic, manifest-aware `PreToolUse` / `BeforeTool` runtime enforcement across AI coding harnesses so agents route discoverable project scripts and dev servers through ScriptDeck without disrupting non-manifest ecosystems or ad-hoc commands.

## ADDED Requirements

### Requirement: Always-on Antigravity plugin rules and subagent guardrails
The ScriptDeck Antigravity plugin SHALL bundle an always-on rules file that applies automatically across every workspace while the plugin is enabled, and ScriptDeck's managed agent rule block SHALL explicitly prevent delegating discoverable scripts or dev servers to shell-only subagents that bypass ScriptDeck.

#### Scenario: Plugin rules active across any workspace without per-repo files
- **WHEN** the ScriptDeck plugin is installed and enabled in Antigravity and an agent starts a session in any repository without a local `AGENTS.md` or `GEMINI.md`
- **THEN** Antigravity SHALL include ScriptDeck's plugin rules directing the agent to prefer ScriptDeck MCP tools for dev servers and matching package scripts

#### Scenario: Subagent delegation guardrail
- **WHEN** a workspace rule directs background server work to a delegation subagent (such as `infra-runner`)
- **THEN** ScriptDeck's rule guidance SHALL instruct the agent to execute discoverable scripts and dev servers through `scriptdeck` MCP tools directly (or via `scriptdeck` CLI inside subagents lacking MCP access) rather than spawning raw shell daemons

### Requirement: Manifest-aware command gating hook
ScriptDeck SHALL expose a runtime hook evaluator (`scriptdeck hook <client>`) supporting Antigravity (`PreToolUse`), Gemini CLI (`BeforeTool`), and Claude Code (`PreToolUse`) payload formats that intercepts shell tool invocations and blocks commands matching ScriptDeck-discoverable scripts.

#### Scenario: Blocking a matching root or sub-package dev server
- **WHEN** an agent invokes a shell tool (`run_command`, `run_shell_command`, or `Bash`) to run a background or foreground script defined in `package.json`, `Cargo.toml`, or Python project manifests (including monorepo `--filter <pkg>`, `-C <dir>`, or `--cwd <dir>` sub-package targets)
- **THEN** the hook SHALL return a hard denial instructing the agent to call `scriptdeck_run_script` with the resolved `script`, `project` directory path, and `detach` setting (and include the equivalent `scriptdeck run` CLI fallback for MCP-less subagents)

#### Scenario: Blocking compound shell chains containing discoverable scripts
- **WHEN** an agent submits a compound shell command joined by separators (`&&`, `;`, `||`, `&`, or newlines) where any segment invokes a ScriptDeck-discoverable script
- **THEN** the hook SHALL deny the entire shell invocation and identify the script segment(s) to run via `scriptdeck_run_script` separately from any remaining ad-hoc segments

#### Scenario: Allowing ad-hoc commands, file-scoped runs, and unsupported project ecosystems
- **WHEN** an agent runs `scriptdeck` CLI commands, VCS or file operations, file-scoped tool invocations (such as `pnpm exec`, `npx`, or single-file test/lint calls), ad-hoc background processes not defined in a supported manifest, or commands in repositories without Node/Rust/Python script manifests
- **THEN** the hook SHALL allow the tool invocation to proceed untouched

#### Scenario: Fail-open safety on malformed input or internal failure
- **WHEN** the hook receives malformed stdin JSON, an unparseable target path, or encounters an unexpected internal error
- **THEN** the hook SHALL fail open by allowing the shell invocation without writing non-JSON text to stdout

### Requirement: Reversible enforcement controls and kill-switch
Users SHALL be able to enable, disable, or inspect strict hook enforcement globally without uninstalling ScriptDeck or disabling the Antigravity plugin, and override enforcement per environment.

#### Scenario: Toggling hook enforcement via CLI and config
- **WHEN** a user runs `scriptdeck enforce disable`, `scriptdeck enforce enable`, or `scriptdeck enforce status`
- **THEN** ScriptDeck SHALL persist `hookEnforcement` (`true` or `false`) in `~/.scriptdeck/config.json` without clobbering `globalRulesEnabled` or other keys, and `scriptdeck hook` SHALL immediately allow all shell commands whenever `hookEnforcement` is `false`

#### Scenario: Environment variable bypass
- **WHEN** `SCRIPTDECK_ENFORCE=0` is set in the hook execution environment
- **THEN** the hook SHALL immediately allow the shell invocation regardless of manifest matches or persisted config

### Requirement: Cross-harness hook installation, packaging, and cleanup
ScriptDeck's setup, release packaging, and uninstall workflows SHALL install, preserve, and cleanly remove Antigravity plugin rules/hooks and Gemini CLI / Claude Code hook entries non-destructively.

#### Scenario: Setup installs plugin enforcement files and wires CLI hooks
- **WHEN** `setup-agent` (or `scriptdeck setup`) runs on a machine with Antigravity, Gemini CLI, or Claude Code installed
- **THEN** it SHALL copy `rules/AGENTS.md`, `hooks.json`, and `hooks/` into the Antigravity plugin directory and non-destructively register idempotent ScriptDeck `BeforeTool` / `PreToolUse` hook entries in existing `~/.gemini/settings.json` and `~/.claude/settings.json` files without clobbering unrelated hooks

#### Scenario: Release archives bundle Antigravity enforcement files
- **WHEN** a standalone release archive is built
- **THEN** the staged `apps/antigravity` directory SHALL contain `rules/AGENTS.md`, `hooks.json`, and `hooks/` so staged installations match source checkout installations

#### Scenario: Uninstall cleans up ScriptDeck hooks non-destructively
- **WHEN** the user uninstalls ScriptDeck (including `--purge` or full cleanup)
- **THEN** ScriptDeck SHALL remove only ScriptDeck-managed hook entries from `~/.gemini/settings.json` and `~/.claude/settings.json` while leaving all other user hooks (such as `rtk` or `codebase-memory-mcp`) intact
