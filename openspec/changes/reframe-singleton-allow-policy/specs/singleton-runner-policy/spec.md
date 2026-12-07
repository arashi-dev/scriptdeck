# Spec Delta

## Purpose

Defines ScriptDeck's singleton-fit (`1-at-a-time`) script classification model across `/scriptdeck-setup`, AI agent guidance, interactive setup prompts, configuration schema metadata, Antigravity UI tooltips, and documentation.

## ADDED Requirements

### Requirement: Singleton-fit script classification in /scriptdeck-setup
`/scriptdeck-setup` SHALL classify discovered scripts by whether running at most one shared instance per project makes sense, recommending `allowed: false` for non-deterministic or multi-instance utilities and `allowed: true` for singleton-friendly or serialized tasks while noting side effects in `description`.

#### Scenario: Non-deterministic generator scripts recommended for direct execution
- **WHEN** `/scriptdeck-setup` inspects scripts that produce fresh or non-deterministic output per run (such as random value, token, secret, certificate, key, or UUID generators)
- **THEN** it recommends `allowed: false` so each invocation runs directly outside ScriptDeck's shared single-instance log slot

#### Scenario: Concurrent per-invocation utility scripts excluded from singleton runner
- **WHEN** `/scriptdeck-setup` inspects ad-hoc or parameterized utility scripts meant to be called repeatedly or concurrently with varying arguments
- **THEN** it recommends `allowed: false` so concurrent runs do not coalesce into an already-running instance

#### Scenario: Serialized side-effecting scripts remain allowed with descriptive warning
- **WHEN** `/scriptdeck-setup` inspects repository-wide side-effecting or deployment scripts (such as `deploy`, `release`, `publish`, `db:migrate`, `db:reset`, or `clean:all`)
- **THEN** it recommends `allowed: true` so execution remains serialized one at a time and records any confirmation or side-effect warning in the script's `description`

#### Scenario: Clarifying ambiguous scripts around 1-at-a-time execution
- **WHEN** `/scriptdeck-setup` encounters a custom script whose execution behavior cannot be inferred from its command or repository context
- **THEN** it asks the user whether running only one shared instance at a time makes sense and captures `detach`, `timeout_seconds`, and `description` preferences before requesting approval

### Requirement: Agent runner-routing semantics for allowed and disallowed scripts
Global AI rules, `/scriptdeck`, and MCP tool metadata SHALL present `allowed: false` as exclusion from ScriptDeck's 1-at-a-time runner for direct shell execution and `allowed: true` as runner routing rather than authorization to bypass user confirmation.

#### Scenario: Running a disallowed utility script via direct shell
- **WHEN** an AI agent inspects a project and finds a harmless generator or utility script configured with `allowed: false`
- **THEN** agent guidance directs the agent to run it directly in the shell when needed without treating `allowed: false` as a user-approval security block and without mutating `.scriptdeck.yaml` autonomously

#### Scenario: Running an allowed side-effecting script still respects confirmation norms
- **WHEN** a script such as `deploy` or `db:reset` is configured with `allowed: true`
- **THEN** agent guidance clarifies that `allowed: true` selects ScriptDeck over raw shell execution and does not grant permission to run side-effecting commands without user confirmation

#### Scenario: Global rules preserve bounded rule size
- **WHEN** global rules are updated with singleton-routing wording
- **THEN** the managed rule block remains concise and under the 2,000-byte size budget required by client rule limits

### Requirement: Non-security policy copy across setup wizard, schema, UI tooltips, and docs
The setup wizard, configuration schema, Antigravity UI tooltips, and project documentation SHALL describe `allowed` as singleton runner routing rather than an AI security boundary, while preserving existing configuration keys, error codes, and the `"disallowed"` UI badge and sort order.

#### Scenario: Setup wizard Step 2 frames defaults.allowed around singleton routing
- **WHEN** the interactive setup wizard prompts for `defaults.allowed` in Step 2
- **THEN** the option cards present default 1-at-a-time ScriptDeck routing (Recommended) versus explicit opt-in per script (Opt-in), preserving existing CLI flags and `defaults.allowed` persistence

#### Scenario: Antigravity UI retains disallowed badge sorting with singleton-exclusion tooltips
- **WHEN** the Antigravity scripts popover or Command Deck renders scripts with `allowed: false`
- **THEN** disallowed rows continue sorting after allowed rows with muted styling and the `disallowed` badge, while badge and run-button tooltips describe exclusion from ScriptDeck's 1-at-a-time runner rather than an AI restriction

#### Scenario: Documentation and schema examples align with singleton exclusion
- **WHEN** a user inspects the JSON Schema descriptions or `README.md` policy section and `.scriptdeck.yaml` example
- **THEN** examples illustrate non-deterministic or multi-run utilities (such as token or certificate generation) for `allowed: false` and explain locked configuration fields without framing `allowed` as an AI security guard
