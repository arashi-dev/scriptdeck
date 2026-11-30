# Proposal

## Why

ScriptDeck currently treats all discovered scripts uniformly, blocks shell commands via fragile `PreToolUse`/`BeforeTool` hooks, mixes per-project `AGENTS.md` rule clutter with global installation, and forces bare `scriptdeck` to print help instead of letting developers curate scripts interactively. Users need a policy-driven per-project YAML configuration (with schema autocomplete and global inheritance), a zero-argument TUI to manage and run scripts directly, an MCP-only AI control plane (including `/scriptdeck-setup`), and a clean global-only installer with interactive agent selection.

## What Changes

- **Per-Project & Global YAML Config with Versioned Schema**:
  - Introduce `.scriptdeck.yaml` (read fallback `.scriptdeck.yml`) per project/sub-package and unify `~/.scriptdeck/config.json` into `~/.scriptdeck/config.yaml` with inheritance (`~/.scriptdeck/config.yaml` -> monorepo root `.scriptdeck.yaml` -> sub-package `.scriptdeck.yaml`).
  - Support `enabled` (disable ScriptDeck per project), `defaults.allowed` (inheritable boolean, default `true`), `defaults.*`, and per-script overrides under `scripts.<name>` (`allowed`, `description`, `detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`, `env`, `cwd`).
  - Keep safety/policy fields (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) non-overridable by AI MCP calls, while operational defaults (`detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`) act as defaults overridable per MCP call.
  - Keep GUI favorites strictly outside `.scriptdeck.yaml` in Antigravity's own storage (`favorites-store.js`).
  - Bundle a versioned `config.schema.json` and embed `# yaml-language-server: $schema=...` headers synced to the installed ScriptDeck version and automatically updated during `scriptdeck update`.
- **Interactive No-Arg TUI & CLI Policy Enforcement**:
  - **BREAKING**: Running `scriptdeck` with no subcommands in an interactive TTY opens a live TUI listing discovered scripts, `allowed` state, live daemon status, and defaults—supporting toggling `allowed` in `.scriptdeck.yaml`, resetting to inherited default, filtering, opening `$EDITOR`, and running/stopping scripts **even when disallowed**. (`scriptdeck help` / `-h` / `--help` and non-TTY invocations still print help/tables.)
  - **BREAKING**: `scriptdeck run <script>` (and implicit `scriptdeck <script>`) as well as `scriptdeck_run_script` (MCP) return an error when the project sets `enabled: false` or the script resolves to `allowed: false`.
  - Add CLI config management subcommands (`scriptdeck allow`, `scriptdeck disallow`, `scriptdeck config`) backed by a comment-preserving YAML engine.
- **Drop PreToolUse Hooks & Move AI Strictly to MCP + `/scriptdeck-setup`**:
  - **BREAKING**: Remove all `PreToolUse` / `BeforeTool` enforcement hooks (`apps/antigravity/hooks.json`, `apps/antigravity/hooks/pre-tool-use.mjs`, `apps/cli/src/hook.js`, `scriptdeck hook`, `scriptdeck enforce`). Direct shell commands (`pnpm x`, etc.) run freely.
  - Remove CLI fallback instructions from AI rules and skills; AI agents interact exclusively via MCP.
  - Expand MCP tools with effective config reporting, `scriptdeck_restart_script`, `scriptdeck_list_projects`, `scriptdeck_get_config`, and approval-gated `scriptdeck_set_config`.
  - Add user-triggered `/scriptdeck-setup` skill (`apps/antigravity/skills/scriptdeck-setup/SKILL.md`) that discovers scripts via MCP, asks the user about unclear/risky scripts and settings, waits for explicit approval, and applies `.scriptdeck.yaml` via `scriptdeck_set_config`.
- **Global-Only Installation, Unified Agent Catalog & Antigravity UI Updates**:
  - **BREAKING**: Remove per-project agent rule installation (`scriptdeck rules --project` writing `AGENTS.md`/`GEMINI.md`/`CLAUDE.md`); rules are installed globally only for chosen agents and disabled per project via `.scriptdeck.yaml` (`enabled: false`).
  - Unify all 9 supported AI clients (Antigravity, Gemini CLI, Claude Code, Claude Desktop, Cursor, OpenAI Codex, OpenCode, Windsurf, Zed) across MCP, skills, and global rules.
  - Update `scriptdeck setup` / installers to detect installed clients, prompt with an all-selected-by-default multi-select checklist, and prompt for global `defaults.allowed` (default `true`).
  - Update Antigravity IDE Popover and Command Deck to sort disallowed scripts last with a distinct muted style and `"disallowed"` badge while still permitting manual IDE clicks, and mark projects with `enabled: false` as disabled.

## Capabilities

### New Capabilities

- `project-config-policy`: Inheritable global (`~/.scriptdeck/config.yaml`) and per-project (`.scriptdeck.yaml`) YAML configuration with versioned JSON Schema auto-suggest, update-time schema sync, safety-locked vs. AI-overridable settings, and execution policy gating.
- `scriptdeck-tui`: Zero-argument interactive terminal UI (`scriptdeck`) for viewing discovered scripts, live daemon status, toggling/resetting `allowed` in `.scriptdeck.yaml`, editing config, and manually running scripts even when disallowed.
- `agent-mcp-control-plane`: MCP-only AI control plane (no CLI fallback), expanded MCP tools (`scriptdeck_restart_script`, `scriptdeck_list_projects`, `scriptdeck_get_config`, approval-gated `scriptdeck_set_config`), and the `/scriptdeck-setup` interactive setup skill.
- `global-agent-setup`: Global-only multi-agent installer (multi-select checklist defaulted to all detected clients, `defaults.allowed` prompt, unified 9-client MCP/skills/global-rules catalog) and removal of PreToolUse hooks and per-project rule files.

### Modified Capabilities

- `script-discovery`: Watch `.scriptdeck.yaml` / `.scriptdeck.yml` and global `~/.scriptdeck/config.yaml` alongside manifest files, and attach resolved policy/default metadata (`enabled`, `allowed`, `allowedSource`, `description`, `defaults`) to discovered scripts.
- `concurrent-execution`: Enforce project `enabled` and script `allowed` policies in `ProcessManager` / `ScriptRunnerServer` unless manual UI/TUI override is requested, and apply merged `env`, `cwd`, `pty`, and `args` defaults.
- `script-menu-ui`: Sort disallowed scripts to the bottom of Antigravity Popover and Command Deck lists with muted styling and a `"disallowed"` badge while allowing manual human execution, and surface project `enabled: false` state cleanly.

## Impact

- `packages/shared`: Schema version constants, versioned schema URL helper, config defaults/merging helpers, and new API/WS constants (`CONFIG_CHANGED`, `/api/config`).
- `apps/core`: Add YAML parser dependency (`yaml`), config resolver/watcher/schema validator + migrator, update `PackageWatcher`, `ProcessManager`, `ScriptRunnerServer` (`/api/scripts`, `/api/scripts/:name/run`, `/api/config`), and `updater.js` (sync schema & global config on update).
- `apps/cli`: Replace bare `scriptdeck` help behavior with interactive TUI (`src/tui.js`), add YAML config CLI subcommands, update `runCli` & `formatter.js`, delete `src/hook.js` (`hook`/`enforce` commands), update `src/agent-rules.js` (global-only + 9 clients, migrate `config.json` -> `config.yaml`), and expand `src/mcp-server.js`.
- `apps/antigravity`: Remove `hooks.json` and `hooks/pre-tool-use.mjs`, update `rules/AGENTS.md` and `skills/scriptdeck/SKILL.md` (MCP-only + `.scriptdeck.yaml` policy), add `skills/scriptdeck-setup/SKILL.md`, and update injector UI (`menu-popover.js`, `command-deck.js`, `styles.js`, `index.js`) for disallowed sorting/badge and `enabled: false` state.
- `scripts`: Update `setup-agent.js` (interactive agent multi-select + `defaults.allowed` prompt, unified 9-client sync, drop hooks), `uninstall-plugin.js` (clean up `config.yaml`/schemas, drop hook removal), `package-release.js` (bundle `yaml` + `config.schema.json`, drop hook checks), and installer/release/unit tests across all packages.
