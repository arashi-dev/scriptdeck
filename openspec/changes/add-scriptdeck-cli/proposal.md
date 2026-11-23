# Proposal

## Why

Developers and AI agents lack a unified, cross-OS, interactive command-line interface to discover, run, monitor, and interact with per-directory project scripts across multiple ecosystems. Providing a dedicated `scriptdeck` CLI backed by the existing Scriptdeck core daemon gives developers and AI agents a Docker/systemctl-like experience with true PTY interactive support and structured machine-readable state.

## What Changes

- Create a new `@scriptdeck/cli` package in `apps/cli` providing the global/local `scriptdeck` binary.
- Implement command routing and argument parsing:
  - `scriptdeck ls [--json]` for scanning project scripts across Node, Rust, and Python.
  - `scriptdeck run [-d] <script> [args...]` and shortcut `scriptdeck <script> [args...]` with transparent argument forwarding (no `--` required).
  - `scriptdeck ps [-a] [--json]` with ASCII table output and absolute directory paths displayed in multi-project mode.
  - `scriptdeck logs <script> [-f] [--tail N] [--no-color]` for buffered and streaming logs.
  - `scriptdeck stop <script> [-f]` for graceful SIGINT/SIGTERM and recursive process-tree termination.
  - `scriptdeck attach <script>` for re-attaching local terminal stdio to running master PTY sessions (detach via `Ctrl+P, Ctrl+Q`).
  - `scriptdeck exec <script> <command...>` to run one-off auxiliary commands inside the script's directory and environment.
  - `scriptdeck send <script> "<input>"` to pipe stdin directly to running processes (enabling AI agents to answer interactive prompts).
  - `scriptdeck daemon [status|start|stop]` for background daemon lifecycle control.
- Implement transparent daemon auto-starting in `@scriptdeck/cli` if the core daemon is not currently running.
- Integrate `node-pty` into `@scriptdeck/core` to allocate pseudo-terminals for full interactive TUI and arrow-key prompt support.
- Extend discovery providers in `@scriptdeck/core` to detect Rust (`Cargo.toml`) and Python (`pyproject.toml`) scripts in addition to Node (`package.json`).

## Capabilities

### New Capabilities
- `scriptdeck-cli`: Command-line interface and terminal multiplexer for managing, running, logging, and interacting with project scripts and the background daemon.

### Modified Capabilities
- `script-discovery`: Expands script discovery from workspace `package.json` to include Rust (`Cargo.toml`) and Python (`pyproject.toml`) project configurations.

## Impact

- **New package**: `apps/cli` added to the pnpm monorepo.
- **Daemon engine**: `@scriptdeck/core` updated with `node-pty` for PTY allocation, expanded multi-ecosystem script discovery providers, and process tree termination.
- **Shared protocol**: `@scriptdeck/shared` updated with any new IPC endpoints/event types needed for PTY streaming and daemon auto-launch handshakes.
- **Dependencies**: Adds `node-pty` to `@scriptdeck/core` and CLI argument parsing libraries/dependencies to `apps/cli`.
