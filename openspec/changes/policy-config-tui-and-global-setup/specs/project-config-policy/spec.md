# Spec Delta

## Purpose

Defines inheritable global and per-project YAML configuration, versioned JSON Schema auto-suggest with update-time synchronization, safety-locked versus AI-overridable settings, and strict script allowance policy enforcement across CLI and MCP surfaces.

## ADDED Requirements

### Requirement: Unified global and per-project YAML configuration
The system SHALL store global user settings in `~/.scriptdeck/config.yaml` and per-project settings in `.scriptdeck.yaml` (with `.scriptdeck.yml` accepted on read), migrating legacy `~/.scriptdeck/config.json` preferences automatically without data loss.

#### Scenario: Creating project config on first write
- **WHEN** a user toggles a script allowance in the TUI or applies `/scriptdeck-setup` in a project without an existing config file
- **THEN** the system creates `.scriptdeck.yaml` at that project root with a versioned schema header and preserves comments on subsequent updates

#### Scenario: Migrating legacy global JSON preferences
- **WHEN** the system reads global configuration and `~/.scriptdeck/config.json` exists without `~/.scriptdeck/config.yaml`
- **THEN** the system migrates existing user preferences into `~/.scriptdeck/config.yaml` while preserving configured settings

### Requirement: Monorepo and global inheritance chain
The system SHALL resolve effective project and script settings by merging `~/.scriptdeck/config.yaml`, an enclosing workspace root `.scriptdeck.yaml` (when inside a monorepo), the target package `.scriptdeck.yaml`, and per-script overrides in `scripts.<name>`.

#### Scenario: Inheriting defaults.allowed across layers
- **WHEN** `~/.scriptdeck/config.yaml` sets `defaults.allowed: false`, a monorepo root omits it, and a sub-package `.scriptdeck.yaml` sets `scripts.dev.allowed: true`
- **THEN** `dev` resolves to allowed while unconfigured scripts in that sub-package inherit `allowed: false`

#### Scenario: Overriding defaults.allowed per project
- **WHEN** global `defaults.allowed` is `true` and a project `.scriptdeck.yaml` sets `defaults.allowed: false`
- **THEN** only scripts explicitly configured with `allowed: true` in that project resolve as allowed

### Requirement: Versioned JSON Schema and update-time synchronization
Every generated `~/.scriptdeck/config.yaml` and `.scriptdeck.yaml` SHALL embed a `# yaml-language-server: $schema=...` header pinned to the installed ScriptDeck version alongside a bundled local schema copy, and upgrades SHALL synchronize schemas to the newly installed version.

#### Scenario: Embedding version-matched schema header
- **WHEN** ScriptDeck v1.2.0 creates or updates `.scriptdeck.yaml` or `~/.scriptdeck/config.yaml`
- **THEN** the file begins with a `# yaml-language-server: $schema=...` directive referencing the v1.2.0 config schema URL and valid editor autocomplete definitions

#### Scenario: Syncing schema on self-update
- **WHEN** the user upgrades ScriptDeck to a new release version via `scriptdeck update` or the UI updater
- **THEN** the bundled local schema and `~/.scriptdeck/config.yaml` `$schema` header update to the target release version and apply any schema migrations automatically

### Requirement: Safety-locked policy fields versus AI-overridable defaults
The system SHALL enforce a strict boundary separating non-overridable policy fields (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) from operational defaults (`detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`) that AI MCP calls MAY override per invocation.

#### Scenario: AI overrides operational defaults
- **WHEN** `.scriptdeck.yaml` defines `scripts.test.timeout_seconds: 120` and `detach: false` and an MCP call passes `timeout_seconds: 30`
- **THEN** that invocation waits up to 30 seconds while keeping configured `env`, `cwd`, and `allowed` rules unchanged

#### Scenario: AI cannot override safety-locked fields
- **WHEN** an MCP execution call includes attempts to alter `env`, `cwd`, `enabled`, or `allowed`
- **THEN** the execution engine ignores or rejects the policy override and enforces the resolved configuration values

### Requirement: Project disable and script allowance enforcement
The system SHALL reject execution through MCP and standard `scriptdeck run` CLI invocations whenever the target project sets `enabled: false` or the script resolves to `allowed: false`, while leaving direct raw shell commands unblocked.

#### Scenario: Disallowed script fails on CLI and MCP run
- **WHEN** a script resolves to `allowed: false` and is invoked via `scriptdeck run <script>`, implicit `scriptdeck <script>`, or `scriptdeck_run_script`
- **THEN** ScriptDeck refuses execution and returns a clear error naming the disallowed script and policy reason

#### Scenario: Disabled project rejects ScriptDeck execution
- **WHEN** a project `.scriptdeck.yaml` sets `enabled: false`
- **THEN** MCP and `scriptdeck run` return a clear project-disabled response while raw shell commands (`pnpm dev`, `npm test`) continue working without interception

### Requirement: GUI favorites separation
The system SHALL keep user-starred favorites out of `.scriptdeck.yaml` and `~/.scriptdeck/config.yaml`, persisting favorites exclusively in Antigravity GUI storage.

#### Scenario: Toggling favorite does not modify YAML config
- **WHEN** a user stars or unstars a script in the Antigravity UI
- **THEN** `.scriptdeck.yaml` and `~/.scriptdeck/config.yaml` remain unmodified while the favorite state persists in GUI storage
