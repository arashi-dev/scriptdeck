# Spec Delta

## Purpose

Provides zero-repository-clone, single-command installation and uninstallation of ScriptDeck across Windows, macOS, and Linux into an isolated, versioned user runtime directory with full Antigravity, CLI, MCP, and AI agent skill integration.

## ADDED Requirements

### Requirement: Single-command installation across platforms
The distribution system SHALL let users install ScriptDeck with a single command using native OS installers or the `scriptdeck` npm launcher without cloning the repository or installing build tools.

#### Scenario: Installing via OS one-line script
- **WHEN** a user runs the Windows PowerShell installer or the macOS/Linux shell installer on a machine with Node.js 18 or newer
- **THEN** the installer SHALL download the matching platform release archive, verify its SHA-256 checksum, stage the runtime under `~/.scriptdeck`, expose `scriptdeck` on the user PATH, and execute environment setup

#### Scenario: Installing via npx bootstrapper
- **WHEN** a user runs `npx -y scriptdeck setup`
- **THEN** the bootstrapper SHALL download and checksum-verify the platform release archive into `~/.scriptdeck` and run the same environment setup without pointing persistent configs into a temporary npx cache

#### Scenario: Missing or unsupported Node.js runtime
- **WHEN** an OS installer runs on a machine where Node.js is absent or older than major version 18
- **THEN** the installer SHALL abort before modifying configuration files and print an actionable error stating the minimum supported Node.js version

### Requirement: Versioned staged runtime and PATH shim
Installed production releases SHALL reside in version-isolated directories under `~/.scriptdeck/versions/<version>/` with a stable active launcher shim on the user PATH.

#### Scenario: Isolating runtime artifacts and native dependencies
- **WHEN** a release archive is extracted into `~/.scriptdeck/versions/<version>/`
- **THEN** the directory SHALL contain prebuilt UI assets, resolved workspace packages, production dependencies, and the platform-appropriate terminal binary without requiring `pnpm`, `bun`, `turbo`, or C++ compilation on the target machine

#### Scenario: Registering the stable CLI command on PATH
- **WHEN** installation completes
- **THEN** a platform-native `scriptdeck` executable shim in `~/.scriptdeck/bin` SHALL invoke the active staged CLI version and `~/.scriptdeck/bin` SHALL be added to the user's shell or Windows User PATH if not already present

### Requirement: Antigravity and multi-agent provisioning from staged runtime
The installer SHALL provision Antigravity plugins, sidecar definitions, MCP registrations, agent skills, and optional global rules pointing to the permanent staged runtime.

#### Scenario: Copying Antigravity plugin as real files
- **WHEN** the installer provisions `~/.gemini/config/plugins/scriptdeck`
- **THEN** it SHALL copy the plugin directory as regular files and folders (never symlinks or Windows junctions) so Antigravity's plugin loader recognizes the manifest and bundled skill

#### Scenario: Pointing sidecar and MCP configs to the active staged runtime
- **WHEN** setup writes `~/.gemini/config/sidecars/scriptdeck/sidecar.json` and agent MCP configurations
- **THEN** those configurations SHALL invoke the staged ScriptDeck runtime rather than temporary cache directories and SHALL notify any running Antigravity Language Server to enable the sidecar

#### Scenario: Forwarding setup options cleanly
- **WHEN** the user passes rule or automation flags such as `--global-rule`, `--no-global-rule`, `-y`, or `-n` during single-command installation
- **THEN** the installer SHALL forward those flags to environment setup and preserve non-TTY safe defaults

### Requirement: Preserving local monorepo developer setup
Developer installation from a cloned source repository SHALL continue linking against the local workspace without breaking contributors.

#### Scenario: Running setup from a git checkout
- **WHEN** a contributor runs `pnpm run setup:agent` inside the repository checkout
- **THEN** setup SHALL link the local CLI and configure Antigravity sidecar and MCP entries to run against the workspace source and built `dist/ui-bundle.js`

### Requirement: Clean uninstallation
The CLI and uninstall script SHALL cleanly remove ScriptDeck registrations and staged runtime files when requested.

#### Scenario: Running scriptdeck uninstall
- **WHEN** the user executes `scriptdeck uninstall`
- **THEN** ScriptDeck SHALL stop any running daemon, disable and remove Antigravity sidecar and plugin registrations, remove `~/.scriptdeck` staged runtime directories (preserving user preferences unless `--purge` is passed), and report remaining PATH cleanup instructions if needed
