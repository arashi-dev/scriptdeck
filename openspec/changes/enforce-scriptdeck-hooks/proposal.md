# Proposal

## Why

Even with ScriptDeck's MCP server and skill installed, AI coding agents and subagents routinely fall back to raw shell commands (`run_command` with `IsDaemon: true`, `pnpm --filter ... test`, or chained `test && build` pipelines) because global rules can remain unset in non-TTY setups, MCP tool schemas are lazy-loaded, workspace rules often delegate servers to shell-only subagents (`infra-runner`), and no runtime hook intercepts shell execution. ScriptDeck needs deterministic, manifest-aware runtime enforcement across all projects alongside always-on plugin rules so agents reliably route discoverable project scripts and dev servers through ScriptDeck without deadlocking non-manifest ecosystems or ad-hoc commands.

## What Changes

- **Always-On Antigravity Plugin Rule (`apps/antigravity/rules/AGENTS.md`) & Subagent Guidance (`apps/cli/src/agent-rules.js`)**:
  - Ship `apps/antigravity/rules/AGENTS.md` inside the ScriptDeck plugin bundle so Antigravity automatically injects ScriptDeck preferences across every workspace whenever the plugin is enabled—explicitly prohibiting bouncing dev servers or package scripts to shell-only subagents like `infra-runner` unless they execute through `scriptdeck`.
  - Update `SCRIPTDECK_RULE_BODY` in `apps/cli/src/agent-rules.js` with matching subagent-delegation guidance so global and per-project rule files stay consistent across all AI clients.
- **Manifest-Aware Enforcement Engine & CLI Subcommands (`apps/cli/src/hook.js`, `apps/cli/src/cli.js`)**:
  - Implement `scriptdeck hook <antigravity|gemini|claude>` to evaluate incoming shell tool payloads (`run_command`, `run_shell_command`, `Bash`), parse compound shell chains (`&&`, `;`, `||`, `&`, newlines), resolve monorepo sub-package flags (`--filter <pkg>`, `-C <dir>`, `--cwd <dir>`), and inspect Node (`package.json`), Rust (`Cargo.toml` / `.cargo/config*.toml`), and Python (`pyproject.toml`, `manage.py`, `requirements.txt`, `Pipfile`, `setup.py`) manifests before denying.
  - Deny commands when any segment invokes a ScriptDeck-discoverable script (including `IsDaemon: true` dev servers matching a manifest script), returning an actionable denial specifying the exact `scriptdeck_run_script` parameters and the `scriptdeck` CLI fallback for MCP-less subagents; explicitly allow `scriptdeck` CLI commands, `git`/file ops, file-scoped invocations (`pnpm exec`, `npx`, `vitest run <file>`), ad-hoc non-manifest `IsDaemon: true` commands, and non-manifest ecosystems.
  - Add an instant kill-switch (`SCRIPTDECK_ENFORCE=0` env override plus persisted `hookEnforcement` toggle in `~/.scriptdeck/config.json` via `scriptdeck enforce <enable|disable|status>`).
- **Cross-Harness Hook Wiring (`apps/antigravity/hooks.json`, `scripts/setup-agent.js`, `scripts/uninstall-plugin.js`, `scripts/package-release.js`)**:
  - Bundle `apps/antigravity/hooks.json` (`PreToolUse` on `run_command`) and a zero-dependency launcher shim (`apps/antigravity/hooks/pre-tool-use.mjs`) that delegates to `scriptdeck hook antigravity` (failing open if the runtime is unavailable).
  - Register/clean up non-destructive `BeforeTool` (`run_shell_command`) in Gemini CLI (`~/.gemini/settings.json`) and `PreToolUse` (`Bash`) in Claude Code (`~/.claude/settings.json`) during `setup-agent.js` and `uninstall-plugin.js`, and include `rules/`, `hooks.json`, and `hooks/` in `scripts/package-release.js`.

## Capabilities

### New Capabilities
- `agent-enforcement`: Always-on plugin rule injection, cross-harness `PreToolUse` / `BeforeTool` manifest-aware command gating (Node, Rust, Python, and monorepo sub-packages), reversible enforcement toggles, and installer/release hook lifecycle management.

### Modified Capabilities
<!-- None: existing specs under openspec/specs/ do not govern agent enforcement hooks or plugin rules. -->

## Impact

- `apps/antigravity`: Add `rules/AGENTS.md`, `hooks.json`, and `hooks/pre-tool-use.mjs`.
- `apps/cli`: Add `src/hook.js`, update `src/agent-rules.js` (rule text + `hookEnforcement` config helpers), register `'hook'` and `'enforce'` in `RESERVED_COMMANDS` and `runCli` in `src/cli.js`, and add comprehensive unit tests (`tests/hook.test.js`, `tests/agent-rules.test.js`, `tests/cli.test.js`).
- `scripts`: Update `setup-agent.js` (register/sync Gemini CLI & Claude Code hooks), `uninstall-plugin.js` (clean up hook entries safely), `package-release.js` (stage `rules/`, `hooks.json`, `hooks/`), and installer/release tests (`apps/cli/tests/installer.test.js`, `scripts/tests/release.test.js`).
