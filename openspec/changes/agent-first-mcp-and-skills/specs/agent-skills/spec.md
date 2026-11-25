# Spec Delta

## Purpose

Defines universal Agent Skills that instruct AI assistants on when, why, and how to use ScriptDeck tools instead of generic shell commands.

## ADDED Requirements

### Requirement: ScriptDeck skill documentation
The system SHALL provide an agent skill specification adhering to the Agent Skills standard with actionable triggers and execution recipes.

#### Scenario: Agent discovers ScriptDeck capabilities
- **WHEN** an AI agent loads the `scriptdeck` skill
- **THEN** it understands when to prefer ScriptDeck MCP tools over raw terminal commands for package scripts

### Requirement: Prescribed background service recipes
The skill SHALL document the explicit `detach: true` pattern for long-running processes (dev servers, watchers, daemons) preventing turn freezes.

#### Scenario: Agent launches dev server
- **WHEN** an agent is prompted to start a development server
- **THEN** it follows the skill recipe to call `scriptdeck_run_script` with `detach: true` and inspects initial output

### Requirement: Prescribed one-turn verification recipes
The skill SHALL document the explicit `detach: false` pattern for tests, builds, and linting to obtain exit codes and log output in a single turn.

#### Scenario: Agent executes verification
- **WHEN** an agent is prompted to run tests or a build
- **THEN** it follows the skill recipe to call `scriptdeck_run_script` with `detach: false` and inspects exitCode and outputTail
