# ScriptDeck

> Discover, configure, and run project scripts across an interactive terminal TUI, Antigravity IDE, and AI coding agents via MCP.

---

## Showcase

### Workspace Sidebar & Popover
Sidebar workspace headers with live process counts, search, favorites, stdin prompts, policy indicators (`disallowed` scripts sorted last with manual run support, `Disabled` project badge), and instant script controls:

![Workspace Sidebar & Popover](docs/screenshots/sidebar-popover.png)

### Global Command Deck & Update Banner
Cross-project switcher (`Ctrl+Shift+R` / `Cmd+Shift+R` / `Alt+Shift+S`) with live active/failed triage and 1-click self-updates:

![Global Command Deck & Update Banner](docs/screenshots/command-deck.png)

### CLI Tables & Self-Update
Rich CLI inspection tables with runner & allowance columns, running process overview, and zero-downtime version upgrades:

![CLI Terminal Output](docs/screenshots/cli-terminal.png)

### Live PTY Attach & Log Stream
Attach interactively to running scripts (`stdin` pass-through + Ctrl+C signal forwarding) or inspect buffered output:

![Live PTY Attach](docs/screenshots/terminal-attach.png)

---

## 1-Command Global Install

ScriptDeck installs globally once — no per-project setup files or `PreToolUse` shell hooks are required.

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
npx scriptdeck
```

During interactive installation (`scriptdeck setup`, alias `scriptdeck setup-agent`), an inline 3-step terminal wizard walks you through:
1. **AI Coding Tools**: Pick which detected clients to configure using arrow keys and `Space` (or press `s` to inspect undetected tools and the paths checked) across **Antigravity**, **Gemini CLI**, **Claude Code**, **Claude Desktop**, **Cursor**, **OpenAI Codex**, **OpenCode**, **Windsurf**, and **Zed**.
2. **Singleton Runner Routing**: Choose whether discovered scripts route through ScriptDeck's 1-at-a-time runner by default (`defaults.allowed: true`) or require explicit opt-in in `.scriptdeck.yaml` (your own manual IDE/TUI runs always work).
3. **Global AI Rules**: Enable or skip managed `<!-- scriptdeck:start -->` MCP-first rules (`~/.gemini/GEMINI.md`, `~/.claude/CLAUDE.md`, `~/.cursor/rules/scriptdeck.mdc`, etc.), plus install `/scriptdeck` and `/scriptdeck-setup` skills globally.

Re-running `scriptdeck setup` interactively pre-fills your saved `~/.scriptdeck/config.yaml` selections so you can review or update them anytime. Non-interactive setup flags:
```bash
scriptdeck setup --agents antigravity,claude,cursor --default-allowed --global-rule
scriptdeck setup --yes                        # Accept defaults non-interactively
scriptdeck setup --yes --no-default-allowed   # Accept defaults except strict allowlist
```

---

## Interactive TUI

Run bare `scriptdeck` inside any project folder in a TTY to open the interactive terminal interface:

```bash
scriptdeck
```

| Key | Action |
| :--- | :--- |
| `↑` / `↓`, `j` / `k` | Navigate discovered scripts |
| `Space` | Toggle per-script `allowed` (`yes` / `no`) in `.scriptdeck.yaml` |
| `u` | Unset explicit script override (inherit `defaults.allowed`) |
| `r` / `Enter` | Run manually in foreground (works even if `allowed: false`) |
| `d` | Run manually detached in background |
| `x` | Stop running script |
| `l` | Attach to running script or view logs |
| `e` | Open `.scriptdeck.yaml` in `$EDITOR` |
| `/` | Filter scripts |
| `q` | Quit TUI |

Running `scriptdeck` in a non-TTY stream or passing `help` / `-h` / `--help` prints standard CLI usage help instead.

---

## Policy & YAML Configuration

ScriptDeck resolves configuration in order from global defaults, optional enclosing monorepo root, and the package directory:

1. Global: `~/.scriptdeck/config.yaml` (auto-migrates legacy `config.json`)
2. Monorepo root: `<monorepo-root>/.scriptdeck.yaml` (if in a pnpm/npm/yarn/bun workspace)
3. Package: `<project>/.scriptdeck.yaml` (`.scriptdeck.yml` read fallback)

Every generated YAML config includes a version-pinned schema directive for IDE autocomplete & validation:

```yaml
# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v1.0.1/config.schema.json
schema_version: 1
enabled: true

defaults:
  allowed: true
  detach: false
  timeout_seconds: 45
  pty: true
  lines: 50
  strip_ansi: true
  allow_args: true

scripts:
  dev:
    allowed: true
    detach: true
    description: Start local dev server
  db:migrate:
    allowed: true
    description: Run database migrations (confirm before running)
  gen:token:
    allowed: false
    description: Non-deterministic token generator (run directly per call)
```

### Policy & Runner Model
- **1-at-a-time singleton routing (`allowed`):** `allowed` is not a security gate — ScriptDeck tracks one active instance and one shared log buffer per script. Exclude scripts that do not make sense to run only 1 at a time (`allowed: false`, such as non-deterministic generators for random values, certs, or tokens, or concurrent per-invocation utilities) so agents run them directly in the shell. Serialized side-effecting tasks (`deploy`, `db:migrate`, `db:reset`) stay `allowed: true` with confirmation notes in `description`.
- **Locked policy fields** (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) can only be configured by humans (via `.scriptdeck.yaml`, TUI, CLI, or approval-gated `/scriptdeck-setup`); MCP runtime arguments for these fields are ignored.
- **Overridable defaults** (`detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, and `args` when `allow_args: true`) apply automatically when omitted and can be tuned per MCP call.
- **Enforcement without shell hooks:** Direct shell commands (`pnpm dev`) run freely without interception. ScriptDeck enforces `enabled` (`PROJECT_DISABLED`) and `allowed` (`SCRIPT_DISALLOWED`) on MCP and CLI runs, while human clicks in Antigravity UI and the TUI always allow manual execution (`forceManual: true`).
- **Favorites stay UI-only:** Script stars/favorites live strictly in Antigravity IDE/daemon storage (`favorites-store.js`), never inside `.scriptdeck.yaml`.

---

## Updates & Self-Upgrade

- **CLI:**
  ```bash
  scriptdeck update --check   # Check GitHub Releases for a newer version
  scriptdeck update           # Preview changes, confirm if needed, sync integrations, and restart daemon
  scriptdeck update -f        # Auto-confirm prompts and force re-sync even if already on latest
  ```
- **Antigravity UI:** Click the update banner inside the Popover or Command Deck.
- Every update refreshes `~/.scriptdeck/config.schema.json`, migrates `config.yaml`, updates the `$schema` URL to match the new version, re-syncs Antigravity plugin/sidecar, MCP configs, skills, and opted-in global AI agent rules (`global_rules_enabled: true`), and verifies the restarted daemon version. Reload open AI client sessions using ScriptDeck MCP after upgrading to pick up updated tools.

---

## CLI Usage

```bash
scriptdeck                                   # Open interactive TUI (in TTY)
scriptdeck ls                                # List discovered scripts & policy status
scriptdeck run <script> [--detach] [-- args] # Run script (enforces enabled/allowed)
scriptdeck <script> [args]                   # Implicit run shorthand
scriptdeck stop <script|all>                 # Stop a running script or all in project
scriptdeck restart <script>                  # Restart a script cleanly
scriptdeck logs <script> [-f]                # View logs or attach live
scriptdeck ps                                # List active scripts across workspaces

scriptdeck allow <script>                    # Set scripts.<name>.allowed: true
scriptdeck disallow <script>                 # Set scripts.<name>.allowed: false
scriptdeck config show                       # Inspect effective merged config & layers
scriptdeck config init                       # Create .scriptdeck.yaml with versioned schema
scriptdeck config set <key> <value>          # Update config key
scriptdeck config unset <key>                # Remove override key
scriptdeck config sync-schema                # Refresh local schema & YAML $schema headers

scriptdeck setup [flags]                     # Run interactive setup wizard (alias: setup-agent)
scriptdeck rules [status|enable|disable]     # Manage global AI agent rule blocks
scriptdeck daemon [start|stop|status]        # Control shared Core Daemon
scriptdeck mcp                               # Start stdio MCP server for AI agents
scriptdeck update [--check] [-f|--force]     # Self-update ScriptDeck
```

---

## MCP Tools & `/scriptdeck-setup` (AI Agents)

AI agents interact with ScriptDeck **strictly through MCP tools** (no CLI fallback is instructed in agent rules or skills):

| Tool | Purpose |
| :--- | :--- |
| `scriptdeck_list_scripts` | Discover scripts, effective `allowed` / `enabled` policy, defaults, and live statuses |
| `scriptdeck_run_script` | Run an allowed script with configured defaults and optional overridable args |
| `scriptdeck_stop_script` | Stop an active script in a project |
| `scriptdeck_restart_script` | Restart a running or failed script cleanly |
| `scriptdeck_get_logs` | Read buffered logs (respecting configured `lines` and `strip_ansi` defaults) |
| `scriptdeck_list_projects` | List known workspace projects and whether each is enabled |
| `scriptdeck_get_config` | Inspect effective config layers and `.scriptdeck.yaml` path |
| `scriptdeck_set_config` | Apply `.scriptdeck.yaml` changes (requires explicit `user_approved: true`) |

Agents also receive two global skills:
- **`/scriptdeck`** — Operate singleton-friendly dev servers, tests, builds, and logs via MCP tools while routing `enabled: false` / `allowed: false` scripts directly to shell.
- **`/scriptdeck-setup`** — Audit project scripts via `scriptdeck_list_scripts`, classify them by 1-at-a-time singleton fit, clarify ambiguous scripts with the user, present a proposed `.scriptdeck.yaml` policy table, wait for explicit approval, and apply via `scriptdeck_set_config`.

---

## Uninstall

```bash
node ~/.scriptdeck/current/scripts/uninstall-plugin.js
```

To remove the global runtime binary folder as well, delete `~/.scriptdeck` (`%USERPROFILE%\.scriptdeck` on Windows).

---

## Monorepo & Development

```text
apps/
  core/          # Background Core Daemon (HTTP/WS server, PTY runner, YAML watcher, updater)
  cli/           # `scriptdeck` CLI, raw-ANSI TUI, MCP stdio server, 9-client rules registry
  antigravity/   # Antigravity IDE injector UI bundle, skills (/scriptdeck, /scriptdeck-setup), rules
packages/
  shared/        # Workspace config/YAML engine, versioned JSON Schema, shared routes & helpers
  scriptdeck-npm/# Thin `npx scriptdeck` installer wrapper
scripts/         # setup-agent, install.ps1/.sh, package-release, generate-manifest, release
```

```bash
pnpm install
pnpm run lint      # TypeScript 7.0.2 (tsc --noEmit) + oxlint --type-aware
pnpm test          # Runs bun test directly on .ts source (zero compile step)
pnpm run build     # Emits all production artifacts into single root dist/
```

### Releasing (Maintainers)

```bash
pnpm release patch --dry-run
pnpm release minor
```

Publishing a `vX.Y.Z` tag triggers `.github/workflows/release.yml` to package self-contained runtime archives, generate `latest.json` + `SHA256SUMS.txt`, upload `config.schema.json` alongside installers to GitHub Releases, and publish the `scriptdeck` npm wrapper.

---

## License

MIT
