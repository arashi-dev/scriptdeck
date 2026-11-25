# Design

## Context

See [proposal.md](proposal.md) for motivation and [specs/agent-rules/spec.md](specs/agent-rules/spec.md) for behavioral contracts.

Currently:
- `scripts/setup-agent.js` installs the `scriptdeck` MCP server and `SKILL.md` across Antigravity (`~/.gemini/config/mcp_config.json`), Gemini CLI (`~/.gemini/settings.json`), Claude Desktop, Claude Code (`~/.claude.json`, `~/.claude/skills`), Cursor (`~/.cursor/mcp.json`, `~/.cursor/skills`), and OpenAI Codex (`~/.codex/config.toml`, `~/.codex/skills`), plus `~/.agents/skills`.
- `apps/cli/src/cli.js` exposes `ls`, `ps`, `run`, `logs`, `stop`, `attach`, `exec`, `send`, `daemon`, and `mcp`, with `RESERVED_COMMANDS` distinguishing subcommands from implicit script names.
- `apps/antigravity/skills/scriptdeck/SKILL.md` currently opens with `"Use when asked to run package scripts..."`, which matches explicit user requests like `"run dev"` but fails to trigger when an agent decides mid-task to start a dev server for browser inspection or run tests.

## Goals / Non-Goals

**Goals:**
- Give users full opt-in/opt-out control over global rules (asked once at first setup, persisted, and toggleable anytime via CLI).
- Provide a zero-friction `scriptdeck rules` CLI for per-project `AGENTS.md` management (plus optional `--target` overrides) without ever touching repos automatically.
- Share one canonical rule-management module between `apps/cli` and `scripts/setup-agent.js` so markers, rule copy, client detection, and preference persistence cannot drift.
- Follow safety patterns proven in `DeusData/codebase-memory-mcp`: client-existence gating, marker-scoped edits, size-ceiling protection, non-TTY safe prompts, and non-destructive removal.

**Non-Goals:**
- Installing executable pre-tool/session hooks into Claude Code, Codex, or Gemini CLI (reserved for a separate change if ever desired).
- Automatic monorepo workspace graph expansion inside `@scriptdeck/core` discovery providers (this design handles monorepos via guidance to pass sub-package directories as `project`).
- Adding Cursor global markdown rules on disk (Cursor has no user-global `.md` instruction file on disk; project `AGENTS.md` covers Cursor natively).

## Decisions

### 1. Place shared rule engine in `apps/cli/src/agent-rules.js`
- **Rationale:** `apps/cli` is globally linked (`npm link`) and standalone on PATH, whereas `scripts/setup-agent.js` is run from the monorepo and already knows `cliDir`. Placing `agent-rules.js` in `apps/cli/src/` allows `cli.js` to import `./agent-rules.js` cleanly with zero external monorepo dependencies, and `scripts/setup-agent.js` can import `../apps/cli/src/agent-rules.js` directly. `@scriptdeck/shared` remains strictly browser-safe (no `node:fs` or `node:os`).
- **Alternatives considered:** Putting rule helpers in `packages/shared` (rejected because `apps/antigravity` bundles `@scriptdeck/shared` into Antigravity's browser/Electron renderer) or in `scripts/setup-agent.js` (rejected because `apps/cli` cannot depend on `../../scripts` outside the package).

### 2. Distinct global targets vs `AGENTS.md`-first project target
- **Global (`--global` / first setup):** Each agent reads a different user-home instruction file, so `agent-rules.js` defines a client registry checked against existing installation markers:
  - `gemini` / `antigravity`: dir `~/.gemini` -> `~/.gemini/GEMINI.md`
  - `claude`: dir `~/.claude` or file `~/.claude.json` -> `~/.claude/CLAUDE.md`
  - `codex`: dir `~/.codex` -> `~/.codex/AGENTS.md`
  - `opencode`: dir `~/.config/opencode` -> `~/.config/opencode/AGENTS.md`
  - `windsurf`: dir `~/.codeium/windsurf` -> `~/.codeium/windsurf/memories/global_rules.md` (`maxBytes: 6000`)
  - `zed`: dir `%APPDATA%/Zed` (Win) or `~/.config/zed` (POSIX) -> `<zedDir>/AGENTS.md`
- **Project (`--project`, default):** Defaults to `<projectDir>/AGENTS.md` only, which Antigravity, Codex, Cursor, and OpenCode read natively without polluting repositories with multiple tool-specific files. Passing `--target` on project scope allows `agents`, `gemini` (`GEMINI.md`), `claude` (`CLAUDE.md`), or `all`. On `disable` in project scope without `--target`, inspect `AGENTS.md`, `GEMINI.md`, and `CLAUDE.md` and clean any containing the `<!-- scriptdeck:start -->` marker.
- **Alternatives considered:** Writing `GEMINI.md`, `CLAUDE.md`, and `AGENTS.md` by default in every project (rejected per user preference for keeping project roots minimal with `AGENTS.md`).

### 3. Persisted config at `~/.scriptdeck/config.json` & non-TTY safe prompt
- **Rationale:** Store `{ "globalRulesEnabled": true|false, "updatedAt": "<iso>" }` in `~/.scriptdeck/config.json` (allowing `SCRIPTDECK_CONFIG_DIR` or `homeDir` option override in tests).
  - Precedence in `setup-agent.js`:
    1. Explicit CLI flags (`--global-rule` / `-y` / `--yes` vs `--no-global-rule` / `-n` / `--no`; exit with an error if conflicting yes/no flags are combined) persist `globalRulesEnabled` and apply/skip immediately.
    2. Saved `globalRulesEnabled` boolean in `~/.scriptdeck/config.json` (silently reapply/update blocks if `true`, skip if `false`).
    3. Interactive TTY prompt (`readline/promises`): `"Install global ScriptDeck agent rule so AI tools prefer ScriptDeck across all projects? [Y/n] "`, persisting the choice.
    4. Non-TTY fallback (e.g., when an agent or CI invokes `pnpm run setup:agent` without flags): skip modifying global rules without hanging and avoid persisting `false`, so a subsequent interactive terminal setup still prompts the user once (while explicit `--no-global-rule` / `-n` or `scriptdeck rules disable --global` does persist `false`).
- **Alternatives considered:** Storing preference inside Antigravity's `~/.gemini/config/config.json` (rejected because ScriptDeck also configures Codex, Claude, OpenCode, Windsurf, and Zed; `~/.scriptdeck/` is already used alongside `daemon.json`), or persisting `false` on unflagged non-TTY runs (rejected because an AI agent running `setup:agent` non-interactively would silently lock the developer out of the first-setup prompt).

### 4. Marker block content & size budget
- Markers: `<!-- scriptdeck:start -->` and `<!-- scriptdeck:end -->`.
- Keep the managed rule block concise (~600–900 bytes, well under Windsurf's 6,000-byte `global_rules.md` limit and Antigravity's 24 KB cap / 20k-token budget) covering:
  1. `ALWAYS prefer scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) over `run_command` (`IsDaemon: true`) or raw shell when launching dev servers/watchers (`detach: true`) or running matching package scripts (`build`, `test`, `lint`, `check` with `detach: false`).
  2. Always check `scriptdeck_list_scripts` before spawning a dev server and inspect logs via `scriptdeck_get_logs` if already running.
  3. Pass the absolute workspace path as `project` (or a monorepo sub-package path like `<root>/apps/edge` to run package-level scripts or forward custom flags cleanly).
  4. When to keep using `run_command`: git, file operations, file-scoped commands (`biome check --write <files>`), and chained/ad-hoc commands not defined as package scripts.
- **Cleanup semantics:** When stripping the block leaves zero non-whitespace characters, delete the file on disk (ensuring `scriptdeck rules enable` followed by `scriptdeck rules disable` leaves `git status` clean in repos and avoids dangling empty files). When non-whitespace user content exists, preserve surrounding formatting cleanly and never delete the file.

### 5. CLI command syntax (`scriptdeck rules`)
- Reserve `'rules'` in `RESERVED_COMMANDS` in `apps/cli/src/cli.js` (keeping `'rule'` unreserved in case a repository defines a script named `rule`):
  - `scriptdeck rules enable [--global|-g] [--project [dir]] [--target <list>] [--dry-run] [--json]` (alias: `add`)
  - `scriptdeck rules disable [--global|-g] [--project [dir]] [--target <list>] [--dry-run] [--json]` (alias: `remove`)
  - `scriptdeck rules status [--global|-g] [--project [dir]] [--target <list>] [--json]`
  - Default scope when neither `--global` nor `--project` is passed:
    - For `enable` / `disable`: project scope (active `--project` flag or `process.cwd()`).
    - For `status`: displays both global preference/targets and current project status unless narrowed by `--global` or `--project`.

### 6. Proactive `SKILL.md` description & recipe refinement
- Update [apps/antigravity/skills/scriptdeck/SKILL.md](../../apps/antigravity/skills/scriptdeck/SKILL.md) `description` to trigger whenever an agent is about to start a dev server, watcher, build, test, or lint command—including autonomously during coding or browser verification—explicitly naming it as the preferred alternative to `run_command(IsDaemon=true)`, and add a clear monorepo sub-package targeting example (`project: "<root>/apps/edge"`).

## Risks / Trade-offs

- **[Risk] Non-TTY setup script runs from an IDE/agent without flags silently skip global rules** → **Mitigation:** Log a clear notice during non-TTY runs showing both `pnpm run setup:agent -- --global-rule` and `scriptdeck rules enable --global`, and do not persist `false` on skipped non-TTY auto-detection so an interactive setup run later still prompts once.
- **[Risk] Agent over-triggers ScriptDeck for ad-hoc commands (`biome check --write file1 file2`, `git status`)** → **Mitigation:** Include an explicit "When to keep using standard shell" section in both the managed rule block and `SKILL.md`.
- **[Risk] Removing a block from a shared file leaves extra blank lines or deletes user content** → **Mitigation:** Write strict unit tests for marker replacement, prefix/suffix/middle removal, CRLF/LF preservation, empty-file deletion, and Windsurf byte-limit refusal.
