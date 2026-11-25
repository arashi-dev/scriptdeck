# Proposal

## Why

AI coding agents frequently ignore ScriptDeck during real implementation and browser-verification sessions—even when ScriptDeck's MCP server and `SKILL.md` are already installed—because native shell tools (`run_command` with `IsDaemon: true`) sit eagerly in tool context while ScriptDeck has no `<user_rules>` guidance and its skill description only targets explicit `"run ..."` prompts. However, unconditionally writing `GEMINI.md` or `AGENTS.md` into project repositories or forcing a global rule on every user without consent violates user control, so ScriptDeck needs a configurable, reversible rule system spanning first-time setup, global multi-agent instructions, and explicit per-project opt-in via the CLI.

## What Changes

- **Agent Rule Engine & Canonical Guidance (`apps/cli/src/agent-rules.js`)**:
  - Define a concise, high-signal ScriptDeck rule block wrapped in `<!-- scriptdeck:start -->` / `<!-- scriptdeck:end -->` markers that directs agents to prefer ScriptDeck over `run_command(IsDaemon: true)` for dev servers and matching package scripts, clarifies when to keep using raw shell (git, file ops, file-scoped tools, ad-hoc commands), and documents monorepo sub-package targeting.
  - Implement idempotent marker-scoped upsert, removal, and status inspection modeled on `DeusData/codebase-memory-mcp` safety practices: only touch global client files whose installation directories already exist, preserve all surrounding user content, enforce per-client size caps (e.g., Windsurf's `6000`-byte `global_rules.md` limit), and delete a project file on removal only if no non-whitespace user content remains outside ScriptDeck's markers.
- **Configurable First-Setup Prompt & Preference Persistence (`scripts/setup-agent.js`)**:
  - Persist the user's global rule preference in `~/.scriptdeck/config.json` (`globalRulesEnabled`) so re-running `pnpm run setup:agent` respects earlier opt-in or opt-out decisions.
  - On first setup (when no preference is saved), ask interactively (`[Y/n]`) whether to install the global ScriptDeck rule across detected AI agents; support `-y`/`--yes`/`--global-rule` and `-n`/`--no`/`--no-global-rule` flags, and fail safe in non-TTY environments (skip global rule injection without hanging when no flag is supplied).
- **CLI Rule Management (`scriptdeck rules` in `apps/cli/src/cli.js`)**:
  - Add `scriptdeck rules <enable|disable|status>` (with `add`/`remove` aliases) supporting `--project` (default, managing `<cwd>/AGENTS.md`, plus optional `--target <agents|gemini|claude|all>`), `--global` / `-g` (managing all detected global agent files and updating `~/.scriptdeck/config.json`), `--target`, `--dry-run`, and `--json`.
- **Proactive Skill Activation Tuning (`apps/antigravity/skills/scriptdeck/SKILL.md`)**:
  - Refine `SKILL.md` frontmatter `description` and body recipes from passive `"when asked to run"` phrasing to proactive agent-initiated workflows (starting dev servers for visual/browser verification, running package tests/builds, and passing monorepo sub-package directories as `project` for scoped scripts or custom flags).

## Capabilities

### New Capabilities

- `agent-rules`: Configurable, reversible global and project-level AI agent rule management (`scriptdeck rules` CLI, persisted first-setup preference in `~/.scriptdeck/config.json`, marker-scoped multi-agent file updates, and proactive skill trigger alignment).

### Modified Capabilities

<!-- None: none of the existing specs under openspec/specs/ cover agent rules or CLI rule management. -->

## Impact

- `apps/cli`: Add `src/agent-rules.js`, add `rules` command to `RESERVED_COMMANDS` and `runCli` in `src/cli.js`, and add comprehensive unit tests in `tests/agent-rules.test.js` and `tests/cli.test.js`.
- `scripts/setup-agent.js`: Integrate first-setup global rule prompt, CLI flags (`--global-rule`, `--no-global-rule`, `-y`, `-n`), preference persistence, and global rule application via `apps/cli/src/agent-rules.js`.
- `apps/cli/tests/installer.test.js`: Add unit tests covering interactive/flag/non-TTY prompt behavior and persisted opt-out preservation.
- `apps/antigravity/skills/scriptdeck/SKILL.md`: Update skill frontmatter description and monorepo sub-package/verification recipes (synced to installed skill locations by `setup-agent.js` / `install-plugin.js`).
