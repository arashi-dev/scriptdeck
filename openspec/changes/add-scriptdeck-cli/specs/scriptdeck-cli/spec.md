# Spec Delta

## Purpose

Provides a cross-platform command-line interface for discovering, executing, monitoring, stopping, and interacting with project scripts via the Scriptdeck background daemon.

## ADDED Requirements

### Requirement: Script discovery listing (ls)
The CLI SHALL provide a `scriptdeck ls` command that scans the active working directory and outputs available project scripts discovered across supported ecosystems (Node.js, Rust, Python).

#### Scenario: Human-readable script listing
- **WHEN** user executes `scriptdeck ls` in a project directory
- **THEN** the CLI outputs an ASCII table listing script name, detected runner, source file, and target command

#### Scenario: Machine-readable JSON output
- **WHEN** user executes `scriptdeck ls --json`
- **THEN** the CLI outputs a structured JSON array containing script names, runners, source files, and commands without ANSI escape codes

### Requirement: Script execution (run) with argument forwarding
The CLI SHALL provide a `scriptdeck run [options] <script> [args...]` command, along with a direct `scriptdeck <script> [args...]` shortcut, to execute discovered scripts attached to the current terminal by default or in the background daemon when detached.

#### Scenario: Foreground attached execution
- **WHEN** user executes `scriptdeck run dev` or `scriptdeck dev`
- **THEN** the CLI attaches terminal standard input and output to the script process until the process exits or the user enters the detach sequence

#### Scenario: Detached background execution
- **WHEN** user executes `scriptdeck run -d dev`
- **THEN** the process starts in the background daemon and the CLI returns immediately with process ID and running status

#### Scenario: Transparent argument forwarding
- **WHEN** user executes `scriptdeck run test --watch` or `scriptdeck test --watch`
- **THEN** `--watch` is forwarded directly to the underlying runner invocation without requiring `--` delimiters

### Requirement: Process status table (ps)
The CLI SHALL provide a `scriptdeck ps` command that displays the execution status, PID, start time, exit time, and elapsed duration of scripts managed by the daemon.

#### Scenario: Directory-scoped process status
- **WHEN** user executes `scriptdeck ps`
- **THEN** the CLI displays an ASCII table of scripts executed within the current working directory, with colored status indicators (running, needs_interaction, finished, failed)

#### Scenario: Global process status with absolute paths
- **WHEN** user executes `scriptdeck ps -a` or `scriptdeck ps --all`
- **THEN** the CLI displays all managed processes across all workspaces and renders the absolute path to each project directory in the first column

#### Scenario: Agent-friendly JSON status
- **WHEN** user executes `scriptdeck ps --json`
- **THEN** the CLI outputs structured JSON containing process records, exit codes, and any active interactive prompt text

### Requirement: Script log viewing and tailing (logs)
The CLI SHALL provide a `scriptdeck logs <script>` command to inspect buffered logs and follow real-time script output.

#### Scenario: Reading buffered logs
- **WHEN** user executes `scriptdeck logs dev`
- **THEN** the CLI prints the script's recent log entries from the daemon memory ring buffer

#### Scenario: Following live logs
- **WHEN** user executes `scriptdeck logs -f dev` or `scriptdeck logs --follow dev`
- **THEN** the CLI streams real-time stdout and stderr chunks until interrupted

#### Scenario: Stripping colors for agents
- **WHEN** user executes `scriptdeck logs dev --no-color`
- **THEN** the CLI strips ANSI color escape codes from log output

### Requirement: Process termination (stop)
The CLI SHALL provide a `scriptdeck stop <script>` command to terminate running script processes.

#### Scenario: Graceful process stop
- **WHEN** user executes `scriptdeck stop dev`
- **THEN** the daemon sends SIGINT/SIGTERM to the script process tree and updates its status to stopped

#### Scenario: Forceful process kill
- **WHEN** user executes `scriptdeck stop dev -f` or `scriptdeck stop dev --force`
- **THEN** the daemon forcefully terminates the entire process tree

### Requirement: Interactive terminal attachment (attach)
The CLI SHALL provide a `scriptdeck attach <script>` command to reconnect the user's terminal to an active running pseudo-terminal (PTY) session.

#### Scenario: Re-attaching to interactive session
- **WHEN** user executes `scriptdeck attach dev` on a running script
- **THEN** terminal raw mode is enabled, passing keyboard input and terminal resize signals directly to the running PTY

#### Scenario: Detaching from session
- **WHEN** user presses `Ctrl+P, Ctrl+Q` while attached to a script
- **THEN** the CLI restores terminal raw mode, detaches from the PTY, and leaves the script running in the background daemon

### Requirement: Auxiliary command execution (exec)
The CLI SHALL provide a `scriptdeck exec <script> <command...>` command to run an arbitrary command inside the target script's project directory and environment.

#### Scenario: One-off command execution
- **WHEN** user executes `scriptdeck exec dev ls -la`
- **THEN** `ls -la` is executed within the project directory of script `dev`, its output is piped directly to the user's stdout/stderr, and the CLI exits with the command's exit code

### Requirement: Headless prompt input (send)
The CLI SHALL provide a `scriptdeck send <script> "<input>"` command allowing automated scripts and AI agents to write to a running process's standard input.

#### Scenario: Answering interactive prompt headlessly
- **WHEN** a script enters `needs_interaction` and an agent executes `scriptdeck send dev "y\n"`
- **THEN** the daemon writes `y\n` to the process stdin and transitions status back to running

### Requirement: Daemon lifecycle and auto-start
The CLI SHALL manage daemon connection and lifecycle transparently.

#### Scenario: Auto-starting daemon on demand
- **WHEN** any `scriptdeck` command is invoked while the daemon is not running
- **THEN** the CLI transparently spawns the `@scriptdeck/core` daemon in the background before executing the command

#### Scenario: Manual daemon stop
- **WHEN** user executes `scriptdeck daemon stop`
- **THEN** the CLI instructs the background daemon to terminate all child processes and shut down cleanly
