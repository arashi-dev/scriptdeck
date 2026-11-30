# Spec Delta

## Purpose

Defines the MCP-only AI agent control plane—including config-aware execution, full CLI parity over MCP tools, and the interactive `/scriptdeck-setup` skill—with zero reliance on CLI fallback instructions.

## ADDED Requirements

### Requirement: Strict MCP-only agent guidance
ScriptDeck global agent rules and skills SHALL direct AI agents exclusively to ScriptDeck MCP tools without referencing `scriptdeck` CLI commands as a fallback, and SHALL instruct agents to respect project `enabled: false` and script `allowed: false` policies.

#### Scenario: Disabled project or disallowed script in agent workflow
- **WHEN** `scriptdeck_list_scripts` or `scriptdeck_get_config` indicates `enabled: false` or `allowed: false` for a script
- **THEN** agent guidance instructs the agent not to execute that target through ScriptDeck or mutate policy autonomously

### Requirement: Config-enriched script listing and process visibility
`scriptdeck_list_scripts` SHALL include project `enabled`, resolved `defaults`, and per-script `allowed`, `allowedSource`, `description`, `detach`, and `timeout_seconds`, and MCP SHALL expose `scriptdeck_list_projects` and `scriptdeck_restart_script` for full operational parity.

#### Scenario: Listing scripts returns effective configuration
- **WHEN** an AI agent invokes `scriptdeck_list_scripts` for a configured workspace
- **THEN** the response includes project `enabled` state and each script's `allowed` boolean, source (`explicit` or `default`), `description`, and effective execution defaults

#### Scenario: Restarting scripts and querying cross-project processes via MCP
- **WHEN** an AI agent calls `scriptdeck_restart_script` or `scriptdeck_list_projects`
- **THEN** MCP restarts the target script cleanly or returns known projects and active script summaries without requiring shell CLI calls

### Requirement: Config defaults and policy gating on MCP run and logs
`scriptdeck_run_script` and `scriptdeck_get_logs` SHALL apply merged global/project/per-script defaults for omitted overridable parameters, allow per-call overrides on overridable fields, and return an error if the project is disabled or the script is disallowed.

#### Scenario: Omitted MCP parameters inherit per-script config defaults
- **WHEN** `.scriptdeck.yaml` configures `scripts.dev.detach: true` and `scriptdeck_run_script` is called with `{ script: "dev" }` without `detach`
- **THEN** the tool launches `dev` in detached background mode using the configured default

#### Scenario: Disallowed script returns MCP tool error
- **WHEN** an AI agent calls `scriptdeck_run_script` for a script whose resolved `allowed` value is `false`
- **THEN** the MCP server returns `isError: true` stating the script is disallowed by configuration without spawning any process

### Requirement: Approval-gated configuration tools for AI setup
MCP SHALL expose `scriptdeck_get_config` and `scriptdeck_set_config` so `/scriptdeck-setup` can inspect and write `.scriptdeck.yaml` cleanly through the schema-validating YAML engine, with `scriptdeck_set_config` explicitly restricted to user-approved configuration flows.

#### Scenario: Reading resolved and raw project configuration
- **WHEN** an AI agent invokes `scriptdeck_get_config` for a project path
- **THEN** MCP returns whether `.scriptdeck.yaml` exists, its raw project settings, inherited global/root defaults, and current schema metadata

#### Scenario: Applying user-approved configuration via MCP
- **WHEN** `/scriptdeck-setup` calls `scriptdeck_set_config` after obtaining user approval
- **THEN** MCP validates against the current schema, writes `.scriptdeck.yaml` with the synced versioned `$schema` header, and returns the updated configuration

### Requirement: Interactive /scriptdeck-setup agent skill
ScriptDeck SHALL ship a globally installed `scriptdeck-setup` skill triggered via `/scriptdeck-setup` that discovers all scripts via MCP, investigates ambiguous or risky scripts with the user, presents a proposed config, waits for explicit approval, and applies it via `scriptdeck_set_config`.

#### Scenario: Clarifying ambiguous scripts before proposing config
- **WHEN** a user invokes `/scriptdeck-setup` in a project containing clear scripts (`dev`, `test`) and ambiguous or risky scripts (`nuke:db`, `custom:sync`)
- **THEN** the agent discovers all scripts via `scriptdeck_list_scripts`, asks the user to clarify purpose/policy/settings for unclear entries, presents the draft `.scriptdeck.yaml` proposal, and waits for confirmation before calling `scriptdeck_set_config`
