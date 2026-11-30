# Spec Delta

## Purpose

Defines user-triggered, two-phase staged self-updates that keep runtime binaries, daemon processes, configuration schemas, IDE plugins, MCP entries, skills, and global AI agent rules fully synchronized, with targeted confirmation, `-f`/`--force` override, non-silent sync reporting, and post-restart health verification.

## ADDED Requirements

### Requirement: Manual-only update application
ScriptDeck SHALL limit background update activity to periodic release checks and notifications, executing runtime upgrades only when explicitly triggered by the user through the CLI or Antigravity UI.

#### Scenario: New tag released while daemon runs idle
- **WHEN** a newer release becomes available in the release manifest while the background daemon is running
- **THEN** the daemon records update availability and notifies the UI and interactive CLI without automatically downloading or replacing the running installation

### Requirement: Two-phase staged update preview and clean cancellation
Before mutating active version pointers, user configurations, AI integrations, or the running daemon, `scriptdeck update` SHALL stage and SHA-256 verify the target release in an isolated version directory and evaluate pending changes in dry-run mode.

#### Scenario: User declines confirmation during interactive update
- **WHEN** `scriptdeck update` previews pending changes or active scripts and the user declines the confirmation prompt
- **THEN** the system removes the unused staging directory, leaves the active version, configurations, rules, and running daemon untouched, and exits cleanly without applying changes

#### Scenario: Non-interactive update without force when confirmation is required
- **WHEN** `scriptdeck update` runs in a non-interactive stream without `-f` or `--force` and detects running scripts or impactful user-facing rule or configuration changes
- **THEN** the CLI aborts before mutating live state and exits non-zero with guidance to re-run interactively or pass `-f`

### Requirement: Targeted confirmation gate and -f/--force override
`scriptdeck update` SHALL prompt once for confirmation when daemon restart will stop active scripts or when user-visible rule blocks or global config migrations will occur, and SHALL accept `-f` or `--force` to auto-confirm prompts and force re-synchronization even when already on the latest version.

#### Scenario: Active scripts running during update
- **WHEN** a user runs `scriptdeck update` while one or more scripts are running or awaiting input in the daemon
- **THEN** the CLI lists the active scripts that will be stopped during daemon restart and asks for confirmation before proceeding

#### Scenario: Force flag skips prompts and repairs current version
- **WHEN** a user runs `scriptdeck update -f` or `scriptdeck update --force` while active scripts are running or while already on the latest release version
- **THEN** the CLI skips interactive prompts, re-downloads and re-syncs the target release across all integrations, and restarts the daemon if it was running

#### Scenario: Machine-readable JSON update with force
- **WHEN** a user runs `scriptdeck update -f --json`
- **THEN** the CLI emits a valid JSON summary containing version status, synced integrations, warnings, and restart state without interactive prompts

### Requirement: Full-surface integration and global rule synchronization
Upgrading a staged installation SHALL delegate synchronization to the newly staged release to reconcile launchers, global YAML schema and config migration, Antigravity plugin and sidecar manifests, registered MCP servers, legacy hook removal, global skills, and enabled global AI agent rule blocks, surfacing any warnings or failures explicitly.

#### Scenario: Upgrading with global AI rules enabled
- **WHEN** `scriptdeck update` runs on an installation where global agent rules are opted in (including migrated legacy settings) and the new release updates rule instructions
- **THEN** the updater updates marker-delimited rule blocks across the user's selected detected AI clients while preserving custom surrounding content and omitting unselected clients

#### Scenario: Respecting opted-out global rules and unselected clients
- **WHEN** global agent rules are opted out or a newly detected AI client is not in the saved client selection
- **THEN** the updater does not enable global rules or modify unselected clients, and surfaces an informational hint for any newly detected unselected clients

#### Scenario: Integration sync failure or size-limit warning
- **WHEN** an integration target fails to update or exceeds a client rule size ceiling during an upgrade
- **THEN** the updater surfaces the specific warning or error in the update report rather than silently ignoring the failure

### Requirement: Post-upgrade daemon health verification and MCP reload notice
When `scriptdeck update` restarts a running daemon, the CLI SHALL wait for the restarted daemon to report healthy on the target version and remind users to reload active AI client sessions that hold open MCP connections.

#### Scenario: Daemon restarts onto target version cleanly
- **WHEN** `scriptdeck update` triggers a detached daemon restart onto the newly staged version
- **THEN** the CLI polls daemon health until the running daemon reports the target version and prints a completion summary including a reminder to reload open AI client MCP sessions

#### Scenario: Restarted daemon fails health verification timeout
- **WHEN** the restarted daemon does not report healthy on the target version within the verification timeout
- **THEN** the CLI reports a clear restart verification warning or error so the user can inspect `scriptdeck daemon status`

### Requirement: Preserved dev-checkout isolation
`scriptdeck update` SHALL refuse to self-update when running directly from a local source checkout, leaving repository files, links, and local daemon state unmodified.

#### Scenario: Running update from a local repository link
- **WHEN** a developer runs `scriptdeck update` in `dev` checkout mode
- **THEN** the CLI exits with guidance to pull and rebuild locally (or switch to a staged release installation) without altering `~/.scriptdeck` or checkout files
