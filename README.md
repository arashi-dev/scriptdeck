# ScriptDeck

> Share one running instance and log buffer per project script across your terminal, Antigravity IDE, and AI coding agents — without duplicate dev servers or raw ANSI log dumps.

[![npm version](https://img.shields.io/npm/v/scriptdeck)](https://www.npmjs.com/package/scriptdeck)
[![Node.js >= 18](https://img.shields.io/node/v/scriptdeck)](https://nodejs.org/)
[![CI](https://github.com/arashi-dev/scriptdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/arashi-dev/scriptdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/arashi-dev/scriptdeck/blob/main/LICENSE)

ScriptDeck reads your existing `package.json`, `Cargo.toml`, `pyproject.toml`, `manage.py`, or `requirements.txt`, runs at most one active process per `(project, script)` in a shared background daemon, and exposes clean, line-bounded logs over CLI, an interactive terminal UI, an Antigravity IDE plugin, and a [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server. Discovery covers Node (`npm`/`pnpm`/`yarn`/`bun`), Rust (`Cargo.toml` targets and `.cargo/config.toml` aliases), and Python (`pyproject.toml` scripts, `manage.py`, or `pytest` via `uv`/`poetry`/`pipenv`/`python`).

**Status:** Beta (`v1.3.2`, released 2026-12-10; actively maintained). Core daemon, CLI, TUI, Antigravity UI, and MCP workflows run on Windows, macOS, and Linux (`x64`/`arm64`), while CLI flags and IDE UX are still evolving. Licensed under [MIT](https://github.com/arashi-dev/scriptdeck/blob/main/LICENSE).

## Quick look

List discovered scripts and their singleton-runner policy in any project:

```console
$ scriptdeck ls
SCRIPT       RUNNER  ALLOWED        SOURCE        COMMAND
build        pnpm    yes (default)  package.json  pnpm run build
test         pnpm    yes (default)  package.json  pnpm run test
typecheck    pnpm    yes (default)  package.json  pnpm run typecheck
lint         pnpm    yes (default)  package.json  pnpm run lint
dev          pnpm    yes (default)  package.json  pnpm run dev
setup:agent  pnpm    yes (default)  package.json  pnpm run setup:agent
release      pnpm    yes (default)  package.json  pnpm run release
```

Inside Antigravity IDE, the Global Command Deck (`Ctrl+Shift+R` / `Cmd+Shift+R` / `Alt+Shift+S`) shows active and failed scripts across workspaces alongside live status controls:

![ScriptDeck Command Deck showing active pnpm and uv tasks and a failed cargo check across workspaces](https://raw.githubusercontent.com/arashi-dev/scriptdeck/main/docs/screenshots/command-deck.png)

## Why ScriptDeck

- **Compared to raw `npm` / `pnpm` / `cargo` / `uv` or agent background shells:** Raw commands take zero setup and work well for one-off shell tasks, but a terminal and an AI agent can easily spawn conflicting dev servers on the same port and dump unfiltered ANSI progress spinners into context. ScriptDeck tracks 1 running instance per `(project, script)` across all clients; MCP log queries strip ANSI codes and `\r` spinner redraws (default 50 lines, max 200), and CLI `logs` accepts `--no-color` — without needing `PreToolUse` shell hooks.
- **Compared to task runners (`just`, `Make`, `Task`) and process managers (`pm2`, `concurrently`):** Those define custom recipe files or manage multi-worker production processes.

ScriptDeck deliberately does **not**:

- invent a new taskfile format (it discovers `package.json`, `Cargo.toml`, `pyproject.toml`, `manage.py`, and `requirements.txt`);
- run multiple concurrent copies of the same script (mark per-call utilities or random generators `allowed: false` in `.scriptdeck.yaml` so AI agents run them directly in shell);
- block manual shell commands (`pnpm dev` runs normally; `enabled` and `allowed` apply to `scriptdeck` CLI and MCP calls, while IDE/TUI clicks allow manual runs).

## Install

Requires **[Node.js](https://nodejs.org/) >= 18** on `PATH` for all install methods. Prebuilt runtime bundles (compiled JS plus native `node-pty` binaries) ship for `win32-x64`, `win32-arm64`, `darwin-arm64`, `darwin-x64`, `linux-x64`, and `linux-arm64`.

**Cross-platform (`npx`):**

```bash
npx -y scriptdeck
```

On a fresh machine, `npx -y scriptdeck` downloads the runtime into `~/.scriptdeck`, launches the 3-step `scriptdeck setup` wizard, and writes CLI shims to `~/.scriptdeck/bin` without editing your shell `PATH`. Add `~/.scriptdeck/bin` to `PATH` (or prefix commands with `npx scriptdeck`), and pass `npx -y scriptdeck setup` to reconfigure an existing install.

**macOS / Linux:**

```bash
curl -fsSL https://github.com/arashi-dev/scriptdeck/releases/latest/download/install.sh | sh
```

**Windows (PowerShell):**

```powershell
irm https://github.com/arashi-dev/scriptdeck/releases/latest/download/install.ps1 | iex
```

`install.sh` and `install.ps1` verify SHA-256 checksums, add `~/.scriptdeck/bin` to your `PATH`, and launch `scriptdeck setup`. The wizard installs the Antigravity IDE plugin and daemon sidecar (when Antigravity is detected), configures MCP servers and global `/scriptdeck` + `/scriptdeck-setup` skills across selected clients (Antigravity, Gemini CLI, Claude Code, Claude Desktop, Cursor, OpenAI Codex, OpenCode, Windsurf, and Zed), and optionally enables global MCP-first rules. Open a new shell tab after installing so `PATH` changes take effect. For non-interactive setup, run `scriptdeck setup --yes`.

Verify the installation:

```bash
scriptdeck --version
# scriptdeck v1.3.2
```

## Usage

Run `scriptdeck` in any terminal TTY to open the interactive TUI (`Space` toggles `allowed`, `Enter`/`r` runs manually, `d` detaches, `x` stops, `l` views logs or attaches, `/` filters, `q` quits), or use CLI subcommands directly:

```bash
scriptdeck ls                      # List discovered scripts and policy status
scriptdeck run -d dev              # Start 'dev' detached in the background daemon
scriptdeck ps -a                   # Check running and finished scripts across projects
scriptdeck logs -f dev             # Stream live output for 'dev'
scriptdeck attach dev              # Attach interactively to PTY (Ctrl+P, Ctrl+Q detaches)
scriptdeck send db:migrate "y"     # Send stdin to an interactive prompt
scriptdeck stop dev                # Stop 'dev' and its child process tree
```

AI coding clients connect over stdio via `scriptdeck mcp`, exposing 9 tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_restart_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`, `scriptdeck_send_input`, `scriptdeck_list_projects`, `scriptdeck_get_config`, `scriptdeck_set_config`) plus global `/scriptdeck` and `/scriptdeck-setup` skills.

See the [CLI, TUI, IDE & MCP Reference](https://github.com/arashi-dev/scriptdeck/blob/main/docs/CLI.md) for all flags, TUI keybindings, Antigravity UI details, and per-client MCP config paths.

## Configuration

ScriptDeck requires no per-repo config. When needed, settings merge in order from `~/.scriptdeck/config.yaml` (auto-migrating `config.json`), any enclosing workspace/git root `.scriptdeck.yaml`, and the package `.scriptdeck.yaml` (`.scriptdeck.yml` fallback):

```yaml
# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v1.3.2/config.schema.json
schema_version: 1
enabled: true

defaults:
  allowed: true
  detach: false
  timeout_seconds: 45

scripts:
  dev:
    detach: true
    description: Start local dev server
  gen:token:
    allowed: false
    description: Non-deterministic generator (run directly in shell)
```

Policy fields (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) are locked to human configuration (`.scriptdeck.yaml`, TUI, CLI, or user-approved `/scriptdeck-setup`); operational fields (`detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, and `args` when `allow_args: true`) can be overridden per MCP call.

See the [Configuration Reference](https://github.com/arashi-dev/scriptdeck/blob/main/docs/CONFIGURATION.md) and [JSON Schema](https://github.com/arashi-dev/scriptdeck/blob/main/packages/shared/schemas/config.schema.json) for all fields and defaults.

## Updates and uninstall

```bash
scriptdeck update --check          # Check GitHub Releases for a newer version
scriptdeck update                  # Upgrade runtime, sync integrations, and restart daemon
scriptdeck uninstall               # Remove plugin, sidecar, and staged runtime (keeps config.yaml)
scriptdeck uninstall --purge       # Also remove config, MCP registrations, skills, and global rules
```

Running `scriptdeck update` stops active scripts when restarting the daemon (pass `-f` to skip confirmation prompts). Reload open AI client sessions using ScriptDeck MCP after upgrading so tool schemas refresh. To remove every remaining file after `uninstall --purge`, delete `~/.scriptdeck`.

## Contributing and license

- Development layout, prerequisites (`pnpm`, `bun`), and test/lint/build commands: [CONTRIBUTING.md](https://github.com/arashi-dev/scriptdeck/blob/main/CONTRIBUTING.md)
- Release packaging and npm publishing: [docs/RELEASING.md](https://github.com/arashi-dev/scriptdeck/blob/main/docs/RELEASING.md)
- Release history: [CHANGELOG.md](https://github.com/arashi-dev/scriptdeck/blob/main/CHANGELOG.md)
- License: [MIT](https://github.com/arashi-dev/scriptdeck/blob/main/LICENSE)
