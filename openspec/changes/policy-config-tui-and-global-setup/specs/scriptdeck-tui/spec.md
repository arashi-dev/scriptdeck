# Spec Delta

## Purpose

Provides a zero-argument interactive terminal UI when invoking `scriptdeck` in a project directory so developers can inspect discovered scripts, view live status, edit `.scriptdeck.yaml` allowance policies, and run scripts manually regardless of policy.

## ADDED Requirements

### Requirement: Zero-argument TUI launch and non-TTY fallback
Running `scriptdeck` without subcommands in an interactive terminal SHALL open the interactive TUI for the target directory (or `--project`), whereas `scriptdeck help`, `-h`, `--help`, or non-TTY invocations SHALL print help or formatted output without entering raw terminal mode.

#### Scenario: Interactive terminal opens TUI on bare command
- **WHEN** a user executes `scriptdeck` with no subcommands inside a project directory in a TTY session
- **THEN** the CLI opens the full-screen interactive script management table showing discovered scripts, allowed state, status, and configured defaults

#### Scenario: Explicit help and non-TTY invocations stay non-interactive
- **WHEN** a user runs `scriptdeck --help`, `scriptdeck help`, or pipes `scriptdeck` in a non-TTY stream
- **THEN** the CLI prints help text and exits cleanly without attempting raw terminal input mode

### Requirement: Live script policy and status table
The TUI SHALL display discovered scripts with columns for runner/command, effective allowance (`yes`, `no`, `yes (default)`, `no (default)`), live execution status (`idle`, `running`, `failed`, `needs_interaction`), and default execution flags (`detach`, `timeout_seconds`), updating live on daemon events.

#### Scenario: Reflecting live status and config changes
- **WHEN** a script starts running, finishes, or `.scriptdeck.yaml` changes on disk while the TUI is open
- **THEN** the TUI updates the affected row's status and allowance columns automatically without restarting

#### Scenario: Directory with no discovered manifests
- **WHEN** the user runs `scriptdeck` in a folder without supported script manifests
- **THEN** the TUI renders a clean empty state explaining that no scripts were discovered and allowing exit (`q`)

### Requirement: Interactive allowance toggling and config editing
The TUI SHALL allow navigating rows, toggling a script's explicit `allowed` boolean in `.scriptdeck.yaml`, resetting an explicit override back to inherited `defaults.allowed`, filtering scripts, and opening `.scriptdeck.yaml` in `$EDITOR`.

#### Scenario: Toggling a script to disallowed writes .scriptdeck.yaml
- **WHEN** the user highlights `start` in the TUI and presses the toggle key (`Space`)
- **THEN** ScriptDeck creates or updates `.scriptdeck.yaml` with `scripts.start.allowed: false` (preserving `$schema` and comments) and updates the row to `no`

#### Scenario: Resetting an explicit override to inherited default
- **WHEN** the user highlights a script with an explicit `allowed` entry and presses `u`
- **THEN** ScriptDeck removes the explicit `allowed` key for that script in `.scriptdeck.yaml` and displays its inherited default (`yes (default)` or `no (default)`)

#### Scenario: Filtering and opening external editor
- **WHEN** the user presses `/` and types a query or presses `e`
- **THEN** `/` filters displayed rows incrementally by name or command, and `e` launches `$EDITOR` on `.scriptdeck.yaml` (creating a starter file if absent) and reloads on return

### Requirement: Manual script execution even when disallowed
The TUI SHALL let the human operator run any listed script attached or detached, stop active scripts, and inspect or attach to logs even when the script is marked `allowed: false`.

#### Scenario: Running a disallowed script from the TUI
- **WHEN** the user selects `build:staging` (`allowed: false`) in the TUI and presses `r` (attached) or `d` (detached)
- **THEN** the script executes through the daemon despite `allowed: false`, streaming output or updating live status in the TUI

#### Scenario: Stopping and inspecting logs from the TUI
- **WHEN** a script is running or finished and the user presses `x` (stop) or `l` (logs/attach)
- **THEN** the daemon stops the process tree or opens the live log/PTY view and returns cleanly to the TUI upon detach or exit
