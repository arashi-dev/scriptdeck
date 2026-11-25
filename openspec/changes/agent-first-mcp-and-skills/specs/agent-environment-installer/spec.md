# Spec Delta

## Purpose

Automates single-step global installation and multi-agent environment configuration (Antigravity, Claude, Cursor) with zero changes to target codebases.

## ADDED Requirements

### Requirement: Single-step agent environment setup
The system SHALL provide an automated installer script that configures the CLI, daemon, plugins, MCP servers, and skills in a single command.

#### Scenario: Running the automated installer
- **WHEN** the user executes the agent setup script
- **THEN** it links the CLI to PATH, configures Antigravity sidecar and plugin, registers MCP servers, and installs global skills

### Requirement: Global PATH registration
The installer SHALL ensure the `scriptdeck` CLI is globally accessible in the system environment PATH.

#### Scenario: Invoking scriptdeck from any directory
- **WHEN** the installer completes
- **THEN** running `scriptdeck --version` or `scriptdeck mcp` succeeds from any terminal directory

### Requirement: Automatic Antigravity and third-party agent MCP configuration
The installer SHALL inspect standard configuration paths for Antigravity (`~/.gemini/config/mcp_config.json`), Gemini CLI (`~/.gemini/settings.json`), Claude Code, Claude Desktop, Cursor, and OpenAI Codex, and register the ScriptDeck MCP server globally without overwriting existing servers.

#### Scenario: Configuring Antigravity and Gemini CLI
- **WHEN** the installer runs in an environment with Antigravity or Gemini CLI installed
- **THEN** it registers the `scriptdeck` MCP server in `~/.gemini/config/mcp_config.json` and `~/.gemini/settings.json`

#### Scenario: Detecting and configuring Claude Desktop
- **WHEN** the installer detects an existing Claude Desktop configuration file
- **THEN** it adds or updates the `scriptdeck` MCP entry while preserving other configured servers

#### Scenario: Detecting and configuring Claude Code
- **WHEN** the installer runs on a machine with Claude Code installed
- **THEN** it registers the `scriptdeck` MCP server in Claude's global configuration

#### Scenario: Detecting and configuring Cursor
- **WHEN** the installer runs on a machine with Cursor IDE installed
- **THEN** it registers the `scriptdeck` MCP server in Cursor's global MCP settings

#### Scenario: Detecting and configuring OpenAI Codex
- **WHEN** the installer runs on a machine with OpenAI Codex installed
- **THEN** it adds or updates `[mcp_servers.scriptdeck]` in `~/.codex/config.toml` idempotently

### Requirement: Zero target repository pollution
The installer and MCP tools SHALL operate entirely from user and system level configuration paths without creating or modifying repository files such as `AGENTS.md` or local `.mcp.json` files.

#### Scenario: Working in a clean user project
- **WHEN** an agent interacts with a project using ScriptDeck MCP
- **THEN** the target project's git working tree remains completely clean with zero added config files
