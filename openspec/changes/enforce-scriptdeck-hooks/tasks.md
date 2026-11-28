# Tasks

## 1. Always-On Plugin Rules & Config Toggle (`apps/antigravity`, `apps/cli`)

- [x] 1.1 Create `apps/antigravity/rules/AGENTS.md` (plain markdown, no YAML frontmatter) directing Antigravity agents across all workspaces to prefer `scriptdeck` MCP tools for dev servers and matching package scripts, target monorepo sub-packages via `project`, keep raw shell for git/file/file-scoped tools, and never delegate discoverable scripts or dev servers to shell-only subagents like `infra-runner`; verify file format and byte size (< 2 KB) stay clean.
- [x] 1.2 Update `SCRIPTDECK_RULE_BODY` and add `hookEnforcement` preference read/write helpers (`readAgentRulesConfig` / `writeHookEnforcementConfig`) in `apps/cli/src/agent-rules.js` so `hookEnforcement` persists non-destructively in `~/.scriptdeck/config.json` without clobbering `globalRulesEnabled`; add unit tests in `apps/cli/tests/agent-rules.test.js` and verify `node --test apps/cli/tests/agent-rules.test.js` passes.

## 2. Manifest-Aware Hook Evaluator & CLI Commands (`apps/cli`)

- [x] 2.1 Implement `apps/cli/src/hook.js` providing pure-Node command segmentation (`&&`, `;`, `||`, `&`, newlines, `cd`/`pushd` directory tracking, and PowerShell `$LASTEXITCODE` guard stripping), monorepo sub-package resolution (`pnpm --filter`/`-F`, `pnpm -C`/`--dir`, `npm -w`/`--workspace`/`--prefix`, `yarn --cwd`/`workspace`, `bun --cwd`/`--filter`), manifest matching across Node (`package.json`), Rust (`Cargo.toml` and `.cargo/config*.toml`), and Python (`pyproject.toml`, `manage.py`, `requirements.txt`), explicit allowlists (`scriptdeck` CLI, `git`, `pnpm exec`/`npx`/`bunx`, package installs, ad-hoc `IsDaemon`, unsupported ecosystems), bypass checks (`SCRIPTDECK_ENFORCE=0`, `hookEnforcement === false`), and client wire formatters (`antigravity`, `gemini`, `claude`) with strict fail-open JSON behavior; add thorough unit tests in `apps/cli/tests/hook.test.js` and verify `node --test apps/cli/tests/hook.test.js` passes.
- [x] 2.2 Register `'hook'` and `'enforce'` in `RESERVED_COMMANDS`, implement `scriptdeck hook <antigravity|gemini|claude>` (alias `--client <name>`) and `scriptdeck enforce <enable|disable|status> [--json]` in `apps/cli/src/cli.js`, and update `printHelp()`; add CLI tests in `apps/cli/tests/cli.test.js` covering subcommand routing, enforcement toggle persistence, and stdin/stdout hook execution, verifying `node --test apps/cli/tests/cli.test.js` passes.

## 3. Antigravity Plugin Hooks & Cross-Harness Setup / Release / Uninstall (`apps/antigravity`, `scripts`)

- [x] 3.1 Create `apps/antigravity/hooks.json` (`PreToolUse` matching `"run_command"` invoking `"node ./hooks/pre-tool-use.mjs"`) and zero-dependency `apps/antigravity/hooks/pre-tool-use.mjs` resolving `hooks/cli-path.json`, `~/.scriptdeck/launch-cli.mjs`, `apps/cli/bin/scriptdeck.js`, or `scriptdeck` on `PATH` and failing open (`{"decision":"allow"}`) on errors; add unit tests covering staged, dev, and fail-open resolution paths and verify `pnpm --filter @scriptdeck/antigravity test` passes.
- [x] 3.2 Update `scripts/setup-agent.js` to write `hooks/cli-path.json` inside `~/.gemini/config/plugins/scriptdeck/hooks/` and non-destructively register/update ScriptDeck hook entries in `~/.gemini/settings.json` (`hooks.BeforeTool`, matcher `run_shell_command`) and `~/.claude/settings.json` (`hooks.PreToolUse`, matcher `Bash`), and update `scripts/uninstall-plugin.js` to remove only ScriptDeck-managed hook entries while preserving third-party hooks (such as `rtk` and `codebase-memory-mcp`); extend `apps/cli/tests/installer.test.js` and verify `node --test apps/cli/tests/installer.test.js` passes.
- [x] 3.3 Update `scripts/package-release.js` so staged `apps/antigravity/` release archives include `rules/`, `hooks.json`, and `hooks/`; add assertions in `scripts/tests/release.test.js` and verify `node --test scripts/tests/release.test.js` passes.

## 4. End-to-End Integration Verification

- [x] 4.1 Run the full monorepo test suite (`pnpm test`), verify staged smoke packaging (`node scripts/package-release.js --skip-smoke` or `pnpm test`), and run `openspec validate enforce-scriptdeck-hooks --strict` confirming zero errors.
