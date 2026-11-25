# Tasks

## 1. Agent Rule Engine & Preference Persistence (`apps/cli`)

- [x] 1.1 Create `apps/cli/src/agent-rules.js` exporting the canonical `SCRIPTDECK_RULE_BLOCK` (`<!-- scriptdeck:start -->` ... `<!-- scriptdeck:end -->` covering dev servers, matching package scripts, monorepo sub-package `project` paths, and standard-shell fallbacks), marker-scoped `upsertRuleBlock` / `removeRuleBlock` / `inspectRuleFile` helpers (with atomic write semantics, Windsurf `6000`-byte cap refusal, and empty-file deletion when zero non-whitespace content remains), and verify behavior with unit tests in `apps/cli/tests/agent-rules.test.js`.
- [x] 1.2 Implement global multi-agent target discovery (`getGlobalRuleTargets` checking existing `~/.gemini`, `~/.claude` / `~/.claude.json`, `~/.codex`, `~/.config/opencode`, `~/.codeium/windsurf`, and Zed config dirs without creating uninstalled directories), project target resolution (`getProjectRuleTargets` defaulting to `AGENTS.md` on enable and supporting `--target agents|gemini|claude|all` and marker cleanup on disable), and `~/.scriptdeck/config.json` preference read/write helpers (`readAgentRulesConfig`, `writeAgentRulesConfig`) in `apps/cli/src/agent-rules.js`; add unit tests in `apps/cli/tests/agent-rules.test.js` covering detected vs missing clients, `--target` filtering, dry-run mode, and `node --test apps/cli/tests/agent-rules.test.js` passing.

## 2. `scriptdeck rules` CLI Command (`apps/cli`)

- [x] 2.1 Register `'rules'` in `RESERVED_COMMANDS` and implement `handleRules` in `apps/cli/src/cli.js` supporting `enable` (`add`), `disable` (`remove`), and `status` across `--global`/`-g` and `--project` (default), `--target <list>`, `--dry-run`, and `--json` flags, plus updating `printHelp()` and `rules --help`; verify command parsing, JSON output, global config persistence, and project `AGENTS.md` cleanup in `apps/cli/tests/cli.test.js` via `node --test apps/cli/tests/cli.test.js`.

## 3. Configurable First-Setup Prompt (`scripts/setup-agent.js`)

- [x] 3.1 Update `scripts/setup-agent.js` to integrate `apps/cli/src/agent-rules.js`, parse `--global-rule` / `-y` / `--yes` and `--no-global-rule` / `-n` / `--no` (rejecting conflicting pairs), honor saved `globalRulesEnabled` in `~/.scriptdeck/config.json` on re-runs, prompt interactively (`[Y/n]`) on first TTY run, and fail safe without hanging or locking in `false` on unflagged non-TTY runs; verify all prompt/flag/re-run branches in `apps/cli/tests/installer.test.js` via `node --test apps/cli/tests/installer.test.js`.

## 4. Proactive Skill Activation & Verification

- [x] 4.1 Update `apps/antigravity/skills/scriptdeck/SKILL.md` frontmatter `description` and body recipes so agents discover ScriptDeck proactively during coding and browser-verification sessions (contrasting `scriptdeck_run_script(detach=true)` against `run_command(IsDaemon=true)`, showing monorepo sub-package `project` targeting for custom flags/scripts, and defining the raw-shell boundary); verify frontmatter and recipes are intact and run `pnpm test` across the monorepo plus `openspec validate configure-agent-rules --strict`.
