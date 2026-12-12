# CLI, TUI, Antigravity UI & MCP Reference

Complete reference for ScriptDeck's command-line interface, terminal UI, Antigravity IDE integration, and Model Context Protocol (MCP) tools.

## CLI Commands

Global flags (accepted anywhere before command arguments):

| Flag | Description |
| :--- | :--- |
| `--project <name\|path>` | Target a specific workspace project |
| `-p, --port <port>` | Explicit daemon port (defaults to auto-detected port or `54321`) |
| `--json` | Emit machine-readable JSON |
| `--no-color` | Strip ANSI color codes from output |
| `-d, --detach` | Run script in the background daemon and exit |
| `-v, --version` | Print installed ScriptDeck version |
| `-h, --help` | Print CLI help |

### Script Execution & Inspection

```bash
scriptdeck                                   # Open interactive TUI (TTY) or print help (non-TTY)
scriptdeck ls                                # List discovered scripts & policy status (alias: list)
scriptdeck run [-d] [--no-pty] <script> [args...]  # Run allowed script (attached by default)
scriptdeck <script> [args...]                # Implicit run shorthand
scriptdeck ps [-a|--all] [--json]            # List executed/running scripts (current project or all)
scriptdeck logs [-f] [--tail <n>] <script>   # Print or follow script logs
scriptdeck stop <script>                     # Stop a running script and its process tree
scriptdeck attach <script>                   # Attach interactively to a running PTY (Ctrl+P, Ctrl+Q detaches)
scriptdeck send <script> "<input>"           # Send stdin text to a running script
scriptdeck exec <script> <cmd...>            # Run a command in the script's project directory
```

### Policy, Config, Setup & Maintenance

```bash
scriptdeck allow <script> [--reset]          # Set scripts.<name>.allowed: true (or unset with --reset)
scriptdeck disallow <script> [--reset]       # Set scripts.<name>.allowed: false (or unset with --reset)
scriptdeck config show [--global]            # Show effective merged config (or ~/.scriptdeck/config.yaml)
scriptdeck config init                       # Create .scriptdeck.yaml with versioned $schema header
scriptdeck config set <key> <value>          # Set project (or --global) YAML config key
scriptdeck config unset <key>                # Remove project (or --global) YAML config key
scriptdeck config sync-schema                # Refresh ~/.scriptdeck/config.schema.json & $schema headers

scriptdeck setup [flags]                     # Interactive 3-step setup wizard (alias: setup-agent)
scriptdeck rules [enable|disable|status]     # Manage <!-- scriptdeck:start --> blocks in global rules
scriptdeck daemon [status|start|stop]        # Inspect, start, or stop the shared Core Daemon
scriptdeck mcp [-p <port>]                   # Start the stdio JSON-RPC MCP server
scriptdeck update [--check] [-f|--force]     # Check for updates or upgrade staged runtime (alias: upgrade)
scriptdeck uninstall [--purge]               # Remove plugin, sidecar, and staged runtime
```

#### `scriptdeck setup` Flags

- `--agents <list|all>` — Comma-separated client IDs (`antigravity`, `gemini`, `claude`, `claude-desktop`, `cursor`, `codex`, `opencode`, `windsurf`, `zed`) or `all`
- `--default-allowed` / `--no-default-allowed` — Set `defaults.allowed` in `~/.scriptdeck/config.yaml`
- `--global-rule` / `--no-global-rule` — Enable or skip global MCP-first instruction blocks
- `-y, --yes` — Accept defaults non-interactively without prompting

#### `scriptdeck rules` Flags

- `--target <list>` — Filter to specific client IDs or `all`
- `--dry-run` — Preview changes without writing files

---

## Interactive TUI

Run `scriptdeck` in a TTY terminal:

| Key | Action |
| :--- | :--- |
| `↑` / `↓`, `j` / `k` | Navigate discovered scripts |
| `Space` | Toggle `scripts.<name>.allowed` (`true` / `false`) in `.scriptdeck.yaml` |
| `u` | Unset explicit override (inherit `defaults.allowed`) |
| `r` / `Enter` | Run manually in foreground (works even when `allowed: false`) |
| `d` | Run manually detached in background |
| `x` | Stop running script |
| `l` | Attach to running PTY or view recent logs |
| `e` | Open `.scriptdeck.yaml` in `$VISUAL` / `$EDITOR` (`notepad` / `vi` fallback) |
| `/` | Filter scripts (`Esc` clears filter) |
| `q` / `Ctrl+C` | Quit TUI |

---

## Antigravity IDE Integration

When Antigravity is selected during setup, ScriptDeck installs the UI bundle (`~/.gemini/config/plugins/scriptdeck`) and background daemon sidecar (`~/.gemini/config/sidecars/scriptdeck`):

- **Workspace popover:** Live process counts, search filter, starred favorites (stored in sidecar data, never `.scriptdeck.yaml`), inline `[y/N]` and text `stdin` prompts, `disallowed` / `Disabled` policy badges, and manual run support.
- **Global Command Deck (`Ctrl+Shift+R` / `Cmd+Shift+R` / `Alt+Shift+S`):** Cross-project active/failed task triage, search, stop-all button, and update banner.
- **Integrated terminal launch & live attach:** Open running script logs or attach directly to interactive PTY sessions (`Ctrl+P, Ctrl+Q` to detach).

![Antigravity workspace sidebar popover with live scripts and inline stdin prompt](https://raw.githubusercontent.com/arashi-dev/scriptdeck/main/docs/screenshots/sidebar-popover.png)

![Live PTY terminal attach session showing Vite dev server output and interactive migration prompt](https://raw.githubusercontent.com/arashi-dev/scriptdeck/main/docs/screenshots/terminal-attach.png)

---

## AI Coding Clients & MCP Tools

`scriptdeck setup` detects and configures MCP server entries, global skills (`/scriptdeck`, `/scriptdeck-setup`), and global rule blocks where supported across 9 clients:

| Client | ID | MCP Config | Skills | Global Rule |
| :--- | :--- | :--- | :--- | :--- |
| Antigravity | `antigravity` (`agy`) | `~/.gemini/config/mcp_config.json` | `~/.gemini`, `~/.agents` | `~/.gemini/GEMINI.md` |
| Gemini CLI | `gemini` (`gemini-cli`) | `~/.gemini/settings.json` | `~/.gemini` | `~/.gemini/GEMINI.md` |
| Claude Code | `claude` (`claude-code`) | `~/.claude.json` | `~/.claude` | `~/.claude/CLAUDE.md` |
| Claude Desktop | `claude-desktop` | OS app config `claude_desktop_config.json` | — | — |
| Cursor | `cursor` | `~/.cursor/mcp.json` | `~/.cursor` | `~/.cursor/rules/scriptdeck.mdc` |
| OpenAI Codex | `codex` (`openai-codex`) | `~/.codex/config.toml` | `~/.codex` | `~/.codex/AGENTS.md` |
| OpenCode | `opencode` | `~/.config/opencode/opencode.json` | `~/.config/opencode` | `~/.config/opencode/AGENTS.md` |
| Windsurf | `windsurf` | `~/.codeium/windsurf/mcp_config.json` | `~/.codeium/windsurf` | `~/.codeium/windsurf/memories/global_rules.md` |
| Zed | `zed` | OS config `settings.json` (`context_servers`) | — | OS config `AGENTS.md` |

In the interactive step-1 multi-select prompt, press `s` to view undetected tools and the exact paths checked.

### MCP Tool Reference

AI agents interact with ScriptDeck through MCP tools (`scriptdeck mcp`):

| Tool | Purpose |
| :--- | :--- |
| `scriptdeck_list_scripts` | Discover scripts, effective `allowed` / `enabled` policy, defaults, and live status |
| `scriptdeck_run_script` | Run an allowed script with configured defaults and optional overridable args (`detach`, `timeout_seconds`, `pty`, `args`) |
| `scriptdeck_restart_script` | Atomically stop and restart an allowed script |
| `scriptdeck_get_logs` | Read recent output stripped of ANSI codes and `\r` spinner redraws (respects `lines` and `strip_ansi` defaults; max 200 lines) |
| `scriptdeck_stop_script` | Stop a running script and terminate its process tree |
| `scriptdeck_send_input` | Send interactive stdin (e.g., `"y\n"` or prompt text) to a running script |
| `scriptdeck_list_projects` | List known workspaces and active/tracked processes across projects |
| `scriptdeck_get_config` | Inspect effective merged config layers and `.scriptdeck.yaml` path |
| `scriptdeck_set_config` | Update `.scriptdeck.yaml` with schema validation (requires `user_approved: true`) |

### Bundled Global Skills

- **`/scriptdeck`** — Guides agents to call `scriptdeck_*` MCP tools for allowed project scripts and route `enabled: false` / `allowed: false` or ad-hoc commands directly to shell.
- **`/scriptdeck-setup`** — Audits project scripts via `scriptdeck_list_scripts`, classifies them by 1-at-a-time singleton fit, clarifies ambiguous scripts with you, and applies `.scriptdeck.yaml` only after explicit confirmation via `scriptdeck_set_config`.
