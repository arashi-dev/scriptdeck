# Spec Delta

## Purpose

Establishes global-only ScriptDeck installation across a unified AI client catalog with interactive multi-select agent selection, initial `defaults.allowed` configuration, global-only agent rules, and complete removal of PreToolUse shell hooks.

## ADDED Requirements

### Requirement: Unified AI client detection and global registration
The setup workflow SHALL detect installed AI clients across Antigravity, Gemini CLI, Claude Code, Claude Desktop, Cursor, OpenAI Codex, OpenCode, Windsurf, and Zed, and support registering ScriptDeck MCP, global skills (`/scriptdeck`, `/scriptdeck-setup`), Antigravity plugin/sidecar, and global marker-scoped rules for each selected client.

#### Scenario: Installing across multiple detected clients
- **WHEN** a user installs ScriptDeck on a machine with Antigravity, Cursor, OpenCode, and Windsurf directories present
- **THEN** setup configures MCP, skills, and global rule blocks only for the selected detected clients without creating config directories for uninstalled agents

### Requirement: Interactive agent checklist defaulted to all detected clients
Interactive installation and `scriptdeck setup` SHALL display detected AI clients as a multi-select checklist with all detected clients pre-selected by default, plus non-interactive `--agents` CLI flag support.

#### Scenario: User accepts default all-selected checklist
- **WHEN** `scriptdeck setup` runs interactively in a TTY and the user confirms the default selection
- **THEN** ScriptDeck installs integrations and global rules for all detected AI clients and records the selected client IDs in `~/.scriptdeck/config.yaml`

#### Scenario: Filtering agents explicitly via flag or checklist
- **WHEN** the user deselects a client interactively or passes `--agents gemini,claude`
- **THEN** ScriptDeck configures only the chosen clients and respects that preference on subsequent updates

### Requirement: Global defaults.allowed installer prompt
Interactive installation and `scriptdeck setup` SHALL ask the user for the global `defaults.allowed` value (defaulting to `true`) and persist it in `~/.scriptdeck/config.yaml`, with `--default-allowed` and `--no-default-allowed` flags for non-interactive setups.

#### Scenario: Setting strict global default during install
- **WHEN** the user chooses `false` for `defaults.allowed` during setup or passes `--no-default-allowed`
- **THEN** `~/.scriptdeck/config.yaml` stores `defaults.allowed: false`, causing unconfigured project scripts to require explicit `allowed: true`

### Requirement: Global-only rules without per-project files
ScriptDeck SHALL manage AI agent rules solely at the global user level and SHALL NOT require or install per-project rule files (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`), relying instead on `.scriptdeck.yaml` (`enabled: false`) to disable ScriptDeck per project.

#### Scenario: Managing global rules via CLI
- **WHEN** the user runs `scriptdeck rules enable`, `scriptdeck rules disable`, or `scriptdeck rules status`
- **THEN** ScriptDeck updates or inspects only the global user rule files for selected/detected AI clients without modifying repository files

### Requirement: Removal of shell PreToolUse and BeforeTool hooks
ScriptDeck SHALL NOT ship, register, or execute `PreToolUse` or `BeforeTool` command hooks (`scriptdeck hook`, `scriptdeck enforce`, `hooks.json`, `pre-tool-use.mjs`), and uninstall/upgrade flows SHALL clean up any legacy hook registrations non-destructively.

#### Scenario: Direct shell execution remains unblocked
- **WHEN** an AI agent executes `pnpm dev` or `npm test` via a shell tool
- **THEN** ScriptDeck does not intercept or block the shell invocation via command hooks

#### Scenario: Upgrading or uninstalling removes legacy hooks
- **WHEN** `scriptdeck setup`, `scriptdeck update`, or `scriptdeck uninstall` runs after an older hook-enabled installation
- **THEN** legacy ScriptDeck `BeforeTool`/`PreToolUse` entries are removed from `~/.gemini/settings.json` and `~/.claude/settings.json` while preserving unrelated user hooks
