# ScriptDeck

Universal workspace script runner, interactive PTY terminal, and AI agent MCP control plane. Discover project scripts across ecosystems, control processes from IDE UI, CLI, or AI assistants, and keep runtime updated with single click or command.

- **Zero repo clone.** Single install command fetches signed release binary bundle.
- **No build tools needed.** Node.js `>=18` only — no `pnpm`, `bun`, `turbo`, or C++ compiler required.
- **Auto-update ready.** Daemon checks releases in background; UI banner + CLI hint prompt 1-step upgrade.

## Showcase

### Workspace Sidebar & Popover
Sidebar workspace headers with live process counts, search, favorites, stdin prompts, and instant script controls:

![Workspace Sidebar & Popover](docs/screenshots/sidebar-popover.png)

### Global Command Deck & Update Banner
Cross-project dashboard (`Ctrl+Shift+R` / `Cmd+Shift+R` / `Alt+Shift+S`), sidebar Command Deck pill, and 1-click update banner:

![Global Command Deck & Update Banner](docs/screenshots/command-deck.png)

### CLI Tables & Self-Update
Color TTY workspace/process tables (`scriptdeck ls`, `scriptdeck ps`) and `scriptdeck update`:

![CLI Terminal Output](docs/screenshots/cli-terminal.png)

### Live PTY Attach & Log Stream
Interactive terminal attach (`scriptdeck attach`) with live output and `Ctrl+P, Ctrl+Q` detach:

![Live PTY Attach](docs/screenshots/terminal-attach.png)

## 1-Command Install

### Windows (PowerShell)
```powershell
irm https://github.com/arashi-dev/scriptdeck/releases/latest/download/install.ps1 | iex
```

### macOS / Linux
```bash
curl -fsSL https://github.com/arashi-dev/scriptdeck/releases/latest/download/install.sh | sh
```

### Cross-Platform (`npx`)
```bash
npx -y scriptdeck setup
```

Installer requirements & actions:
- Requires **Node.js `>=18`**.
- Downloads platform archive from GitHub Releases and verifies SHA-256 against `SHA256SUMS.txt` / `latest.json`.
- Stages versioned runtime in `~/.scriptdeck/versions/<version>/` and activates `~/.scriptdeck/current.json`.
- Installs `scriptdeck` CLI into `~/.scriptdeck/bin` and updates shell `PATH`.
- Integrates Antigravity UI plugin + always-on background sidecar (`~/.gemini/config/plugins/scriptdeck`).
- Registers `scriptdeck` MCP server across detected AI tools: Antigravity, Gemini CLI, Claude Code, Cursor, Codex, Windsurf, Zed, and OpenCode.
- Optional flags: pass `--global-rule` or `--no-global-rule` to control global AI rule setup (or manage later via `scriptdeck rules`).

## Core Features

- **Multi-Ecosystem Discovery:** Parses `package.json`, `Makefile`, `Taskfile.yml`, `justfile`, `Cargo.toml`, `pyproject.toml`, and `composer.json`.
- **IDE UI + Global Command Deck:** Native sidebar headers, live badges, favorites, pinned scripts, collapsible log drawer, and cross-workspace Command Deck (`Ctrl+Shift+R` / `Cmd+Shift+R` / `Alt+Shift+S`).
- **Full Interactive PTY:** Allocates real pseudo-terminals via `node-pty` so interactive dev servers, prompts, and ANSI UIs work cleanly.
- **Process-Tree Cleanup:** Stops script plus spawned child processes cleanly with no orphan dev servers left behind.
- **AI Agent MCP Bridge:** Exposes structured script discovery, execution, log inspection, stdin forwarding, and process termination over stdio MCP.
- **Always-Fresh Daemon:** Sidecar lifecycle stays persistent across projects with 6h background update checks.

## Updates & Self-Upgrade

ScriptDeck notifies when new release exists on GitHub Releases:

- **Antigravity UI:** Sidebar pill shows `↑ vX.Y.Z`; Popover and Command Deck show Update banner. Click **Update Now** to upgrade in background (if scripts active, confirmation guard warns before stopping daemon and restarting sidecar).
- **CLI:**
  ```bash
  scriptdeck update --check   # Check latest release without installing
  scriptdeck update           # Download, verify SHA-256, stage, swap runtime
  scriptdeck update --force   # Re-stage even if version matches current
  ```
- Interactive CLI prints quiet stderr hint when newer release cached (suppressed for `--json`, `mcp`, `update`, `uninstall`, `setup`, `--help`, `--version`).
- Local monorepo dev checkouts run in `dev` mode and block self-overwrite (`DEV_MODE` guard).

## CLI Usage

| Command | Action | Flags |
| --- | --- | --- |
| `scriptdeck ls` (`list`) | List workspace scripts | `--project <dir>`, `--json` |
| `scriptdeck ps` | List running processes | `-a` (all workspaces), `--json` |
| `scriptdeck run <script>` | Run workspace script | `-d` / `--detach`, `--project <dir>` |
| `scriptdeck logs <script>` | View or stream logs | `-f`, `--tail <N>`, `--no-color` |
| `scriptdeck stop <script>` | Stop running process tree | `-f` (force) |
| `scriptdeck attach <script>` | Attach interactive PTY | Detach: `Ctrl+P, Ctrl+Q` |
| `scriptdeck exec "<cmd>"` | Run shell command | `-d` / `--detach` |
| `scriptdeck send <script> "<text>"` | Send stdin input line | — |
| `scriptdeck daemon [status\|start\|stop]` | Manage background daemon | `-p` / `--port <port>` |
| `scriptdeck mcp` | Start stdio MCP server | — |
| `scriptdeck rules [enable\|disable\|status]` | Manage global AI rule | — |
| `scriptdeck setup` | Re-run agent/plugin setup | `--global-rule`, `--no-global-rule` |
| `scriptdeck update` | Self-update runtime | `--check`, `--force` |
| `scriptdeck uninstall` | Remove integration/runtime | `--purge` |
| `scriptdeck --version` (`-v`) | Print runtime version | — |

## MCP Tools (AI Agents)

| Tool | Purpose |
| --- | --- |
| `scriptdeck_list_scripts` | Discover scripts across configured ecosystems |
| `scriptdeck_run_script` | Run script (`detach: true` fast return for servers; `detach: false` waits for output) |
| `scriptdeck_get_logs` | Read captured stdout/stderr (`lines`, `strip_ansi: true`) |
| `scriptdeck_stop_script` | Stop running script and child process tree |
| `scriptdeck_send_input` | Send stdin / interactive answers to running process |

## Uninstall

Remove staged runtime, CLI wrapper, Antigravity plugin, and sidecar while keeping `~/.scriptdeck/config.json`:

```bash
scriptdeck uninstall
```

Remove everything including `~/.scriptdeck`, MCP registrations, skills, and global rules:

```bash
scriptdeck uninstall --purge
```

## Monorepo & Development

```text
apps/
  core/              Daemon, HTTP/WS API, PTY manager, self-updater
  cli/               CLI client + stdio MCP bridge
  antigravity/       IDE UI injector bundle, sidecar manifest, skills
packages/
  shared/            Shared constants, API routes, semver/manifest helpers
  scriptdeck-npm/    Thin `scriptdeck` npm bootstrapper
scripts/             Setup, OS installers, packager, release bumper, screenshots
```

Run local development workflow (requires Node.js `>=18`, `pnpm`, `bun`):

```bash
pnpm install
pnpm run build
pnpm run lint
pnpm test
pnpm run setup:agent
node scripts/capture-screenshots.mjs
```

### Releasing (Maintainers)

Tag-driven GitHub Actions pipeline builds platform archives, publishes `latest.json` + `SHA256SUMS.txt` + `CHANGELOG.md` notes, and publishes `scriptdeck` to npm:

```bash
pnpm release patch --dry-run
pnpm release patch
```

Full setup, `NPM_TOKEN` / Trusted Publishing config, `workflow_dispatch` fallback, and rollback runbook: [docs/RELEASING.md](docs/RELEASING.md).

## License

MIT
