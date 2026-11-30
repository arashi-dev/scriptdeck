# Spec Delta

## ADDED Requirements

### Requirement: Policy-gated script execution
The execution engine SHALL reject run and restart requests when the project sets `enabled: false` or the script resolves to `allowed: false`, unless an explicit manual operator override is supplied by the TUI or desktop IDE UI.

#### Scenario: Standard run rejected when script is disallowed
- **WHEN** a run or restart request arrives without an explicit manual operator override for a script resolving to `allowed: false`
- **THEN** the server rejects execution with a structured policy error (`SCRIPT_DISALLOWED`) without spawning a child process

#### Scenario: Manual override runs disallowed script
- **WHEN** the TUI or Antigravity desktop UI dispatches a manual operator run for a script marked `allowed: false`
- **THEN** the execution engine spawns and supervises the process normally

#### Scenario: Execution rejected when project is disabled
- **WHEN** a project's `.scriptdeck.yaml` sets `enabled: false` and a standard run request arrives
- **THEN** the server rejects execution with a structured policy error (`PROJECT_DISABLED`)

### Requirement: Config-driven execution defaults
When starting a script, the execution engine SHALL apply configured `env`, `cwd`, `pty`, and base `args` from resolved configuration, appending caller-supplied `args` unless `allow_args` is `false`.

#### Scenario: Applying configured env, cwd, and base arguments
- **WHEN** `.scriptdeck.yaml` configures `scripts.test.env`, `cwd`, and base `args`
- **THEN** the spawned process runs inside that `cwd` with merged environment variables and base arguments prepended before any allowed runtime arguments
