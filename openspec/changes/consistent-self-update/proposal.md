# Proposal

## Why

Today `scriptdeck update` upgrades the staged runtime in `~/.scriptdeck/versions/<ver>` and refreshes plugins, MCP configs, skills, and `config.schema.json`, yet leaves several consistency and safety gaps across major refactors (such as global AI rule changes or daemon restarts): global AI agent rules (`GEMINI.md`, `CLAUDE.md`, Cursor `.mdc`, etc.) stay stale when `global_rules_enabled: true`, integration sync errors are silently swallowed, active running scripts are terminated on daemon restart without CLI confirmation, `-f` is unrecognized and `--force` does not align with `README.md`, and the CLI exits without verifying the restarted daemon came back healthy on the target version. Users want manual (never unattended) single-command `scriptdeck update` to bring every ScriptDeck surface cleanly in sync, ask for confirmation when disruptive or user-visible changes apply, and support `scriptdeck update -f` (or `--force`) to force/auto-confirm in advance.

## What Changes

- **Two-Phase Staged Update & Sync Delegation**:
  - Stage and SHA-256 verify the target archive into `~/.scriptdeck/versions/<new>/` first without mutating `current.json` or stopping the daemon, then invoke the newly staged version's sync planner in dry-run/preview mode before touching live state.
  - Clean up the untouched staging directory and exit without side effects if the user declines confirmation.
- **Complete Integration & Global Rule Synchronization**:
  - Update `syncStagedIntegrations` so `scriptdeck update` also re-applies global AI agent rule blocks via `applyRules` whenever `global_rules_enabled: true` (including configurations migrated from legacy `config.json`), while respecting `global_rules_enabled: false` and `global.selected_agents`.
  - Replace silent `catch {}` swallowing in `apps/core/src/updater.js` with structured sync reporting (synced items, warnings such as Windsurf size ceilings, newly detected unselected AI clients, and explicit failure surfacing).
- **Targeted Confirmation Gate & Unified `-f` / `--force` Semantics**:
  - Inspect running daemon health and active scripts (`/api/ps`) plus the dry-run sync plan (rule content changes, `config.json` -> `config.yaml` migration) before applying.
  - Prompt `[y/N]` once in interactive TTY when active scripts will be stopped on daemon restart or impactful user-facing rule/config changes will be written; in non-TTY mode without `-f`/`--force`, abort safely instead of killing active scripts or mutating user rule files silently.
  - Support both `-f` and `--force` on `scriptdeck update` to auto-confirm prompts (including stopping active scripts) **and** force re-downloading/re-syncing even when already on the latest version.
- **Health-Verified Daemon Restart & Session Consistency**:
  - After spawning the detached swapper when the daemon was running, wait/poll `/api/health` until the restarted daemon reports the target version (or surface a clear error/warning on timeout) and print a concise reminder to reload any open AI client sessions holding an active `scriptdeck mcp` stdio process.
- **Preserved Boundaries**:
  - Keep updates strictly user-triggered (no background auto-apply) and preserve `installMode: "dev"` protection (refusing self-overwrite in local git checkouts).

## Capabilities

### New Capabilities

- `self-update`: User-triggered, two-phase staged self-update lifecycle that atomically stages and SHA-256 verifies releases, previews and confirms disruptive or user-facing changes (with `-f`/`--force` override), synchronously reconciles runtime binaries, daemon, Antigravity plugin/sidecar, MCP configs, legacy hook cleanup, global skills, YAML config/schema, and global AI rules without silent failures, and verifies daemon restart health while preserving `dev`-checkout isolation.

### Modified Capabilities

<!-- No existing specs under openspec/specs/ require requirement changes. -->

## Impact

- `apps/core`: `src/updater.js` (two-phase staging/preview orchestration, structured integration sync results without swallowed errors, `-f`/`--force` flag alignment), `src/server.js` (`POST /api/update` non-interactive apply behavior), `tests/updater.test.js`, and `tests/server.test.js`.
- `apps/cli`: `src/cli.js` (`handleUpdate` supporting `-f`/`--force`, active-script & sync-plan confirmation gate, post-swap `/api/health` verification polling, and MCP reload notice), `tests/cli.test.js`.
- `scripts`: `setup-agent.js` (dry-run preview support, structured sync report, global AI rules refresh via `applyRules` when `global_rules_enabled: true`, newly detected unselected client hints), `apps/cli/tests/installer.test.js`.
- `README.md`: Clarify `scriptdeck update [-f|--force]` behavior and full-sync guarantees.
