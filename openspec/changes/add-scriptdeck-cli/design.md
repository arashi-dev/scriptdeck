# Design

## Context

The repository is structured as a pnpm monorepo with `@scriptdeck/core` (background daemon and process manager), `apps/antigravity` (desktop UI plugin), and `@scriptdeck/shared` (protocol constants and types). See `proposal.md` for the motivation to add a standalone, agent-friendly `scriptdeck` CLI.

## Goals / Non-Goals

**Goals:**
- Provide a unified CLI executable (`scriptdeck`) in `apps/cli` communicating with the `@scriptdeck/core` daemon.
- Deliver true PTY interactive terminal attachment (`attach`) and detached background execution (`run -d`).
- Provide Docker/systemctl ergonomics with transparent argument forwarding (no `--` delimiter required).
- Format process tables (`ps`) and discovery lists (`ls`) in clean ASCII tables for humans and structured JSON (`--json`) for AI agents.
- Support multi-ecosystem script discovery across Node.js (`package.json`), Rust (`Cargo.toml`), and Python (`pyproject.toml`).
- Automatically start the daemon if stopped and keep it running until manual teardown.

**Non-Goals:**
- Remote network daemon management (the daemon strictly listens on localhost/IPC).
- Containerization or virtualization (scripts run directly on the host OS toolchain).
- Replacing system package managers or compiler toolchains.

## Decisions

### Decision 1: Architecture — Monorepo CLI Package (`apps/cli`)
- **Choice**: Create `apps/cli` as `@scriptdeck/cli` package publishing the `scriptdeck` executable.
- **Rationale**: Keeps CLI formatting, argument parsing, and interactive terminal handling decoupled from daemon process supervision. The CLI acts as a lightweight client connecting to `@scriptdeck/core` over HTTP/WebSocket.
- **Alternatives considered**:
  - Embedding CLI commands directly in `@scriptdeck/core`: Pollutes the daemon process with terminal I/O code and complicates cold-start CLI execution.

### Decision 2: Terminal Interactivity — Master PTY via `node-pty`
- **Choice**: Spawn processes inside master pseudo-terminals using `node-pty` in `@scriptdeck/core`.
- **Rationale**: Required for rich TUIs (Ink, curses, `@clack/prompts`, arrow keys) and proper terminal resize propagation. Standard Node.js `child_process.spawn` pipes do not support TTY escape codes or raw terminal mode.
- **Alternatives considered**:
  - Stdio pipes only: Unable to render full-screen TUIs, curses, or interactive arrow-key selectors.

### Decision 3: CLI Argument Parsing and Transparent Forwarding
- **Choice**: Custom command router distinguishing reserved verbs (`run`, `ps`, `ls`, `logs`, `stop`, `attach`, `exec`, `send`, `daemon`, `help`) from script names.
  - Options before the script name (e.g. `-d`) configure `scriptdeck`.
  - All arguments following the script name are forwarded verbatim to the underlying script without requiring `--` (e.g. `scriptdeck run test --watch` or `scriptdeck test --watch`).
- **Rationale**: Matches modern developer expectations from Docker and package managers (`pnpm`, `cargo`).
- **Alternatives considered**:
  - Requiring `--` for forwarded args: Cumbersome and violates the user's explicit preference.

### Decision 4: Daemon Auto-Start and Lifespan
- **Choice**: The CLI checks daemon health (`GET /api/scripts` or health ping). If unreachable, it spawns `node apps/core/src/index.js` detached with `unref()` and waits for ready state. The daemon runs indefinitely until explicit `scriptdeck daemon stop` or machine reboot.
- **Rationale**: Eliminates manual startup friction while guaranteeing state persistence across CLI invocations and terminal tabs.

### Decision 5: Multi-Project Disambiguation in `ps`
- **Choice**: `scriptdeck ps` filters to `process.cwd()`. In `scriptdeck ps -a` (global view), the first column outputs the absolute directory path of the project.
- **Rationale**: Clear, unambiguous identification of which directory spawned which script when multiple projects share script names (e.g., `dev` or `test`).

### Decision 6: Discovery Engine — Provider Registry Pattern
- **Choice**: Refactor discovery into a provider registry (`NodeProvider`, `CargoProvider`, `PythonProvider`).
  - `NodeProvider`: parses `package.json`, resolves `npm`/`pnpm`/`yarn`/`bun`.
  - `CargoProvider`: parses `Cargo.toml`, discovers `cargo run`, `cargo test`, `cargo build`, `cargo check`, and `.cargo/config.toml` aliases.
  - `PythonProvider`: parses `pyproject.toml` (`[project.scripts]`, `[tool.poetry.scripts]`, `uv run`).
- **Rationale**: Extensible for future language ecosystems (Go, Makefile, Justfile) without changing core runner logic.

## Risks / Trade-offs

- **[Risk] `node-pty` native compilation on diverse OSes** → Mitigation: Use prebuilt binaries where possible and provide a graceful fallback to standard piped stdio if PTY allocation fails.
- **[Risk] Windows process tree orphans on `stop`** → Mitigation: Use recursive process-tree termination (`tree-kill` or `taskkill /F /T /PID`) to guarantee child processes spawned by shell scripts or package managers are fully cleaned up.
- **[Risk] Terminal escape character collision during `attach`** → Mitigation: Use Docker standard `Ctrl+P, Ctrl+Q` or configurable escape sequences to detach cleanly from raw mode.
