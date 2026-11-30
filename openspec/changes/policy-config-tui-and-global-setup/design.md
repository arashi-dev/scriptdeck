# Design

## Context

ScriptDeck currently pairs a singleton Node core daemon (`apps/core`), a CLI/MCP bridge (`apps/cli`), an Antigravity renderer injector + plugin (`apps/antigravity`), and installer/packager scripts (`scripts/`). Global preferences live in `~/.scriptdeck/config.json`, favorites live in `~/.gemini/antigravity/sidecar_data/scriptdeck/data/favorites.json`, shell enforcement runs through `PreToolUse`/`BeforeTool` hooks (`apps/cli/src/hook.js`), and bare `scriptdeck` prints CLI help. See `proposal.md` for motivation and scope.

## Goals / Non-Goals

**Goals:**
- Provide a unified, comment-preserving YAML configuration model (`~/.scriptdeck/config.yaml` and per-project `.scriptdeck.yaml`) with monorepo root-to-package inheritance and version-locked JSON Schema auto-suggest.
- Enforce a clean separation between non-overridable safety/policy fields and AI-overridable operational defaults.
- Deliver a fast, zero-dependency raw-ANSI interactive TUI on bare `scriptdeck` synchronized live with the daemon.
- Eliminate `PreToolUse`/`BeforeTool` shell hooks and CLI fallback guidance so AI agents operate exclusively via MCP (including `/scriptdeck-setup`).
- Consolidate all 9 supported AI clients into a global-only interactive setup with multi-select agent selection and `defaults.allowed` onboarding.
- Keep desktop GUI favorites isolated in Antigravity GUI storage (`favorites-store.js`).

**Non-Goals:**
- Supporting `.scriptdeck/` project subdirectories or multiple per-project config files.
- Blocking raw shell tool invocations (`pnpm dev`, `npm test`) via agent command hooks.
- Installing or maintaining per-project `AGENTS.md` / `GEMINI.md` / `CLAUDE.md` rule files.
- Storing GUI favorites inside `.scriptdeck.yaml`.

## Decisions

### 1. Comment-Preserving YAML Engine & Versioned Schema Sync
- **Choice**: Add the pure-JS `yaml` npm package (used in `packages/shared` / `apps/core` / `apps/cli`) and bundle `packages/shared/schemas/config.schema.json`.
- **Rationale**: `yaml` exposes CST/Document AST editing (`parseDocument`), preserving user comments and formatting when the TUI or `scriptdeck_set_config` updates a single script entry. It has zero native bindings and bundles cleanly into `scripts/package-release.js`.
- **Alternatives considered**: `js-yaml` (drops comments/key ordering on `dump`) or a custom regex writer (brittle across nested `env`/`args` maps).
- **Schema Versioning & Update Sync**:
  - Generated YAML files start with:
    `# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v<installedVersion>/config.schema.json`
  - `scripts/package-release.js` and `.github/workflows/release.yml` ship `config.schema.json` both inside the staged archive (`~/.scriptdeck/config.schema.json` + `packages/shared/schemas/config.schema.json`) and as a top-level GitHub Release asset alongside `latest.json`.
  - When `updater.js` runs `refreshPluginAndIntegrations` after upgrading, it updates `~/.scriptdeck/config.schema.json`, migrates `~/.scriptdeck/config.yaml` (`schema_version`, legacy `config.json` import), and updates `~/.scriptdeck/config.yaml`'s `$schema` header to `v<targetVersion>`. Any subsequent TUI/CLI/MCP write to a project `.scriptdeck.yaml` automatically refreshes its `$schema` header and runs `migrateConfigDocument` to match the installed version.

### 2. Inheritance Chain & Policy Precedence
- **Resolution Order**:
  1. Built-in fallback defaults (`enabled: true`, `defaults.allowed: true`, `detach: false`, `timeout_seconds: 45`, `pty: true`, `lines: 50`, `strip_ansi: true`, `allow_args: true`).
  2. Global `~/.scriptdeck/config.yaml` (`defaults.*`).
  3. Enclosing monorepo root `.scriptdeck.yaml` (walking up until `pnpm-workspace.yaml`, root `package.json` with `workspaces`, or `.git` boundary, stopping if `targetDir` is the root itself).
  4. Target project `.scriptdeck.yaml` (`.scriptdeck.yml` read fallback): `enabled`, `defaults.*`, then `scripts.<name>.*`.
  5. Runtime caller parameters (applied **only** to overridable operational fields).
- **Locked vs. Overridable Boundary**:
  - **Non-overridable**: `enabled`, `allowed`, `env`, `cwd`, `allow_args`.
  - **AI-overridable defaults**: `detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args` (when `allow_args !== false`, config `args` are prepended before runtime `args`).
- **Enforcement**:
  - `ScriptRunnerServer` (`POST /api/scripts/:name/run` and `/restart`) evaluates resolved policy before invoking `ProcessManager.runScript`.
  - `enabled === false` returns HTTP `403` (`code: 'PROJECT_DISABLED'`).
  - `allowed === false` without `runOptions.forceManual === true` returns HTTP `403` (`code: 'SCRIPT_DISALLOWED'`).
  - Only the CLI TUI and Antigravity desktop UI pass `forceManual: true`. `scriptdeck run` CLI and `scriptdeck_run_script` MCP never pass `forceManual`.

### 3. Zero-Argument Raw-ANSI TUI (`apps/cli/src/tui.js`)
- **Choice**: Implement a dedicated zero-dependency raw-ANSI TUI controller over `process.stdin` / `process.stdout` and `DaemonClient` + WebSocket `/api/stream`, rather than adding React/`ink` or `blessed`.
- **Rationale**: `apps/cli` already handles raw-mode terminal resize/detach in `cli.js` (`attachInteractivePty`), and avoiding heavy UI frameworks preserves fast startup and simple release staging across Windows, macOS, and Linux.
- **Behavior**:
  - Bare `scriptdeck` (no subcommands; supports optional `--project <dir>` / `--port <p>`) launches the TUI when `process.stdin.isTTY && process.stdout.isTTY`; otherwise prints `printHelp()`.
  - Displays 3-state allowance: `yes` / `no` (explicit in target `.scriptdeck.yaml`) vs `yes (default)` / `no (default)` (inherited from `defaults.allowed`).
  - Keybindings: `Up`/`Down`/`j`/`k` navigate, `Space` toggles explicit `allowed`, `u` unsets explicit `allowed` back to default, `r`/`Enter` runs attached (`forceManual: true`), `d` runs detached (`forceManual: true`), `x` stops, `l` opens live logs/attach (returning to TUI on exit/detach), `e` opens `.scriptdeck.yaml` in `$EDITOR` (creating a starter file if absent), `/` filters rows incrementally, `q`/`Ctrl+C` exits and restores alternate screen buffer.

### 4. MCP-Only AI Plane & `/scriptdeck-setup`
- **Choice**: Remove `apps/cli/src/hook.js`, `apps/antigravity/hooks.json`, `apps/antigravity/hooks/pre-tool-use.mjs`, `scriptdeck hook`, and `scriptdeck enforce`. Strip all CLI fallback instructions from global rules and `SKILL.md`.
- **MCP Additions** (`apps/cli/src/mcp-server.js`):
  - Enrich `scriptdeck_list_scripts` with `{ enabled, hasConfigFile, configPath, defaults, scripts: [..., allowed, allowedSource, description, detach, timeout_seconds, pty, args] }`.
  - Apply resolved config defaults in `scriptdeck_run_script` and `scriptdeck_get_logs`, sanitize inputs so locked keys cannot be injected, and surface `PROJECT_DISABLED` / `SCRIPT_DISALLOWED` cleanly as `isError: true`.
  - Add `scriptdeck_restart_script`, `scriptdeck_list_projects` (projects + active `/api/ps` snapshot), `scriptdeck_get_config`, and `scriptdeck_set_config`.
  - Guard `scriptdeck_set_config` with an explicit `user_approved: true` parameter and strong schema/rule instructions prohibiting autonomous calls outside explicit user-approved setup flows like `/scriptdeck-setup`.
- **`/scriptdeck-setup` Skill**: Ship `apps/antigravity/skills/scriptdeck-setup/SKILL.md` instructing the agent to call `scriptdeck_list_scripts` and `scriptdeck_get_config`, ask the user about unclear or potentially destructive scripts (`deploy`, `reset`, `publish`, obscure names) and recommended defaults (`detach`, `timeout_seconds`, `description`), display the proposed changes, wait for explicit approval, and commit via `scriptdeck_set_config({ ..., user_approved: true })`.

### 5. Unified 9-Client Global Setup & Antigravity UI Updates
- **Unified Agent Registry** (`apps/cli/src/agent-catalog.js` shared by `setup-agent.js`, `agent-rules.js`, and `uninstall-plugin.js`):
  - Covers `antigravity`, `gemini`, `claude`, `claude-desktop`, `cursor`, `codex`, `opencode`, `windsurf`, `zed` with consistent detection, MCP config writers (JSON `mcpServers`, Codex TOML, OpenCode `opencode.json`, Zed `context_servers`), skill installation paths (installing both `scriptdeck` and `scriptdeck-setup`), and global rule targets (including Cursor `~/.cursor/rules/scriptdeck.mdc` with `alwaysApply: true` and Windsurf's 6,000-byte limit).
  - Interactive `scriptdeck setup` presents a terminal multi-select checklist (all detected clients selected by default) plus a `defaults.allowed` prompt (`[Y/n]`, default `true`), saving both to `~/.scriptdeck/config.yaml`. Non-TTY accepts `--agents <all|id1,id2>`, `--default-allowed` / `--no-default-allowed`, and `-y`/`--yes`.
  - Remove per-project rule operations (`--project`, `AGENTS.md`/`GEMINI.md`/`CLAUDE.md`) from `agent-rules.js` and `scriptdeck rules`; `scriptdeck rules` acts strictly globally.
  - Setup, update, and uninstall purge legacy ScriptDeck `BeforeTool`/`PreToolUse` hook entries from `~/.gemini/settings.json` and `~/.claude/settings.json`.
- **Antigravity UI** (`apps/antigravity/src/injector/`):
  - `menu-popover.js` and `command-deck.js` partition scripts into allowed (`allowed !== false`, favorites first) and disallowed (`allowed === false`, sorted at the bottom, muted `.disallowed` styling + `"disallowed"` badge). Both pass `forceManual: true` when clicked by the user.
  - Projects with `enabled === false` display a `Disabled` pill and short status hint in the popover/deck while preserving `favorites-store.js` strictly for GUI stars.

## Risks / Trade-offs

- **Offline / Unreleased Version Schema URL**: If a user runs a brand-new local dev version or is offline, the remote GitHub release URL in `$schema` may not exist yet -> *Mitigation*: Always bundle `config.schema.json` locally under `~/.scriptdeck/config.schema.json` (and inside `packages/shared/schemas/`) so IDEs/validators can resolve locally when offline, while writing the versioned release URL on release builds (`v<version>`) and updating it on `scriptdeck update`.
- **AI Calling `scriptdeck_set_config` Without Asking**: Having a config-write MCP tool creates a theoretical path for an over-eager agent to allow a blocked script -> *Mitigation*: Require `user_approved: true` on `scriptdeck_set_config`, enforce strict instructions in both the MCP tool description and global `SCRIPTDECK_RULE_BODY` ("never invoke unless the user explicitly requested or confirmed a config change"), and consider rejecting calls whose reason/context is missing.
- **TUI Alternate Screen & Child PTY Handoff on Windows**: Launching an interactive attached script from inside a raw-mode TUI can conflict on stdin listeners -> *Mitigation*: Cleanly suspend TUI raw mode and exit/pause alternate screen before delegating to `attachLogStream`/`attachInteractivePty`, then re-enter raw mode and redraw the TUI cleanly when returning.
- **Legacy User Migration (`config.json` & Hooks)**: Existing users have `~/.scriptdeck/config.json` and active hooks in `~/.gemini/settings.json` / `~/.claude/settings.json` -> *Mitigation*: Automatically migrate `globalRulesEnabled` from `config.json` into `~/.scriptdeck/config.yaml` on first read/setup/update (backing up or preserving unknown fields) and strip only ScriptDeck-managed hook entries on setup/update/uninstall.

## Migration Plan

1. Add `yaml` dependency and `packages/shared/schemas/config.schema.json`; implement config loader/writer/validator and `~/.scriptdeck/config.json` -> `config.yaml` auto-migration.
2. Wire policy resolution, file watching (`PackageWatcher`), and `forceManual` gating into `apps/core` (`server.js`, `process-manager.js`, `updater.js`).
3. Implement `apps/cli/src/tui.js`, `scriptdeck allow|disallow|config`, remove `src/hook.js` & `hook`/`enforce` commands, and expand `src/mcp-server.js`.
4. Update `apps/antigravity` (delete `hooks.json` & `hooks/pre-tool-use.mjs`, add `skills/scriptdeck-setup/SKILL.md`, update `SKILL.md`, `rules/AGENTS.md`, and Popover/Command Deck UI).
5. Update `scripts/setup-agent.js`, `apps/cli/src/agent-rules.js`, `scripts/uninstall-plugin.js`, `scripts/package-release.js`, `.github/workflows/release.yml`, and full test suites.
6. Rollback: users on staged installs can roll back via `current.json` to the prior version directory; legacy `config.json` remains readable during migration fallback.
