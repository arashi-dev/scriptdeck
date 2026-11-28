# Design

## Context

See [proposal.md](proposal.md) for motivation and [specs/agent-enforcement/spec.md](specs/agent-enforcement/spec.md) for behavioral contracts.

Current state observed in the repository and Antigravity runtime:
- `apps/antigravity/` ships `plugin.json`, `assets/`, `dist/ui-bundle.js`, and `skills/scriptdeck/SKILL.md`, with no `rules/` directory and no `hooks.json`.
- `scripts/setup-agent.js` copies `apps/antigravity/` via `copyDirRecursive` (excluding `node_modules`, `.turbo`, `tests`, `sidecars`, `mcp_config.json`, `.mcp.json`) into `~/.gemini/config/plugins/scriptdeck`.
- `scripts/package-release.js` explicitly copies individual subpaths (`plugin.json`, `assets`, `skills`, `dist/ui-bundle.js`) into the release archive and would omit new plugin subdirectories unless updated.
- `apps/cli/src/agent-rules.js` manages `~/.scriptdeck/config.json` (`globalRulesEnabled`) and markdown instruction blocks (`SCRIPTDECK_RULE_BLOCK`), while `apps/core/src/discovery/providers/` implements pure-Node (`fs`/`path` only) discovery for `NodeProvider`, `CargoProvider`, and `PythonProvider` alongside `apps/core/src/pm-detector.js`.
- Antigravity natively supports `plugins/<name>/rules/AGENTS.md` (always-on plain markdown while enabled) and root `plugins/<name>/hooks.json` (`PreToolUse` on `"run_command"`, running via `cmd /c` on Windows and `sh -c` on POSIX with `cwd` set to the plugin folder).
- Gemini CLI (`~/.gemini/settings.json`) supports `hooks.BeforeTool` (`matcher: "run_shell_command"`), and Claude Code (`~/.claude/settings.json`) supports `hooks.PreToolUse` (`matcher: "Bash"`).

## Goals / Non-Goals

**Goals:**
- Provide zero-friction, always-on Antigravity enforcement across all repositories whenever the ScriptDeck plugin is enabled.
- Enforce ScriptDeck deterministically across Antigravity, Gemini CLI, and Claude Code using one shared pure-Node command analyzer and manifest resolver in `apps/cli/src/hook.js`.
- Prevent infinite denial loops in shell-only subagents (`infra-runner`) by permitting `scriptdeck` CLI invocations and showing both MCP and CLI fallback instructions in denial reasons.
- Ensure strict fail-open behavior and non-destructive JSON hook merging in `settings.json`.

**Non-Goals:**
- Adding new discovery providers (`Makefile`, `Justfile`, `Docker Compose`, `Maven/Gradle`, `Go`) in `@scriptdeck/core` during this change (designed as a separate follow-up; unsupported ecosystems pass through untouched).
- Blocking ad-hoc `IsDaemon: true` processes that do not correspond to any manifest script (e.g., `node mock-server.mjs`).
- Installing native `PreToolUse` hooks for OpenAI Codex, Cursor, OpenCode, Windsurf, or Zed (those clients rely on `scriptdeck rules enable --global` / project `AGENTS.md`).

## Decisions

### 1. Shared pure-Node evaluator in `apps/cli/src/hook.js` (`scriptdeck hook <client>`)
- **Rationale:** Keeping all command tokenization, monorepo workspace resolution, manifest inspection, and client-specific JSON formatting in `apps/cli/src/hook.js` guarantees identical gating rules across Antigravity, Gemini CLI, and Claude Code, and allows fast unit testing via `node --test`.
- **No external runtime dependencies in plugin:** `apps/cli/src/hook.js` uses only Node built-ins (`fs`, `path`, `os`, `url`), reading `package.json`, `Cargo.toml` / `.cargo/config*.toml`, and `pyproject.toml` / `manage.py` / `requirements.txt` (or importing the pure-Node providers if available via `loadCoreDiscovery` with inline fallback, avoiding any `node_modules` dependency inside `~/.gemini/config/plugins/scriptdeck/`).
- **Alternatives considered:** Duplicating full parsing logic separately inside `apps/antigravity/hooks/`, Gemini hook scripts, and Claude hook scripts (rejected due to rule drift and harder testing).

### 2. Zero-dependency Antigravity plugin shim (`apps/antigravity/hooks/pre-tool-use.mjs`)
- **Rationale:** Antigravity executes `hooks.json` commands with `cwd` set to `~/.gemini/config/plugins/scriptdeck` using `cmd /c` (Windows) or `sh -c` (POSIX). `apps/antigravity/hooks.json` invokes `"node ./hooks/pre-tool-use.mjs"`. That shim checks:
  1. `~/.scriptdeck/launch-cli.mjs` (staged release installs)
  2. Monorepo / global CLI resolved via `apps/cli/bin/scriptdeck.js` or `scriptdeck` on `PATH`
  3. Inline fail-open (`{"decision":"allow"}`) if neither is reachable or on any unexpected exception.
- **Dev-mode and staged-mode CLI resolution:** Because `setup-agent.js` strips `node_modules` when copying `apps/antigravity/`, the shim imports zero third-party packages and writes only the single JSON response to `stdout`. During installation, `setup-agent.js` writes `cli-path.json` inside the copied `~/.gemini/config/plugins/scriptdeck/hooks/` directory pointing to the resolved `launch-cli.mjs` or `apps/cli/bin/scriptdeck.js` (without mutating the source repo), ensuring `pre-tool-use.mjs` resolves the CLI in <5ms in both `dev` and `staged` modes without shelling out to `.cmd` wrappers.

### 3. Client wire contracts (`antigravity`, `gemini`, `claude`)
- **Antigravity (`--client antigravity`, `PreToolUse` on `run_command`):**
  - Reads stdin JSON: `toolCall.name`, `toolCall.args.CommandLine`, `toolCall.args.IsDaemon`, `cwd`, `workspacePaths`.
  - Outputs stdout JSON (exit 0):
    - Deny: `{ "decision": "deny", "reason": "<message>" }`
    - Allow: `{ "decision": "allow" }`
- **Gemini CLI (`--client gemini`, `BeforeTool` on `run_shell_command`):**
  - Reads stdin JSON: `tool_name`, `tool_input.command` (or `CommandLine`), `tool_input.dir_path` / `tool_input.directory` / `cwd`.
  - Outputs stdout JSON (exit 0):
    - Deny: `{ "decision": "deny", "reason": "<message>" }`
    - Allow: `{}`
- **Claude Code (`--client claude`, `PreToolUse` on `Bash`):**
  - Reads stdin JSON: `tool_name`, `tool_input.command`, `tool_input.run_in_background`, `cwd`.
  - Outputs stdout JSON (exit 0):
    - Deny: `{ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "<message>" } }`
    - Allow: `{}`

### 4. Command segmentation, monorepo resolution & allow/deny rules
- **Immediate allow short-circuits:**
  1. `process.env.SCRIPTDECK_ENFORCE === '0'` or `'false'`, or `readAgentRulesConfig().hookEnforcement === false`.
  2. Empty command or non-shell tool name.
  3. Entire command starts with `scriptdeck ` (or `node .../scriptdeck.js ...`) — essential so shell-only subagents like `infra-runner` can still run `scriptdeck run -d <script> --project <dir>`.
- **Compound command segmentation:**
  - Tokenize outside single/double quotes on `;`, `&&`, `||`, `&`, and `\n` (also ignoring PowerShell trailing error-guards like `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`).
  - Evaluate each segment independently against the resolved working directory (handling leading `cd <dir>` / `pushd <dir>` in earlier segments to update effective directory for subsequent segments!).
- **Monorepo & sub-package targeting:**
  - For Node commands (`pnpm`, `npm`, `yarn`, `bun`):
    - Handle `pnpm --filter <pkg>` / `-F <pkg>`, `pnpm -C <dir>` / `--dir <dir>`, `npm --workspace <pkg>` / `-w <pkg>` / `--prefix <dir>`, `yarn --cwd <dir>` / `workspace <pkg>`, `bun --cwd <dir>` / `--filter <pkg>`.
    - Resolve `<pkg>` by reading `pnpm-workspace.yaml` / root `package.json` `workspaces` globs (or direct relative directory match) and matching package `name` or directory basename to find `<subpkgDir>/package.json`.
    - Inspect `<targetDir>/package.json` `scripts`.
  - **Node allowlist (never block):**
    - `pnpm exec ...`, `pnpm dlx ...`, `npm exec ...`, `npx ...`, `bunx ...`, `yarn dlx ...`.
    - Built-in lifecycle/package-management commands that are not user scripts (`install`, `i`, `add`, `remove`, `rm`, `update`, `up`, `audit`, `outdated`, `init`, `login`, `publish`, `pack`, `link`, `unlink`, `store`, `cache`, `config`, `why`, `ls`, `list`, `info`, `view`, `--version`, `-v`, `--help`, `-h`), UNLESS the command explicitly uses `run <script>` (`npm run install` if `scripts.install` exists, etc.).
    - Direct tool invocations via `pnpm exec ...`, `npx ...`, `vitest run <file>`, or `biome check --write <files>` are allowed. When `pnpm test` / `pnpm --filter @pkg test` / `pnpm run <script>` matches an entry in `scripts` (even with trailing flags like `--watch` or `--run`), the hook denies and notes that `scriptdeck_run_script` supports forwarding `args`.
- **Rust (`Cargo.toml`) & Python (`pyproject.toml` / `manage.py` / `requirements.txt`):**
  - Rust: When `Cargo.toml` exists in the target directory, gate `cargo run`, `cargo build`, `cargo check`, `cargo test` (unless targeting a single test filter not defined as an alias), and configured `.cargo/config*.toml` `[alias]` entries matching `CargoProvider`. Allow `cargo install`, `cargo fmt`, `cargo clippy`, `cargo metadata`, `cargo clean`, and `cargo tree`.
  - Python: Match `[project.scripts]` / `[tool.poetry.scripts]` invoked via `uv run <script>` / `poetry run <script>` / `pipenv run <script>`, Django `manage.py runserver|migrate|test`, and `uv run pytest` / `poetry run pytest` / `python -m pytest` when `pyproject.toml` or `requirements.txt` exists (while allowing ad-hoc `python some_script.py`, `pip install`, `ruff`, etc.).
- **Denial message format:**
  - Include:
    1. What matched (e.g., `Blocked: 'apps/dashboard/package.json' defines script 'dev:direct'.`)
    2. Exact MCP call: `scriptdeck_run_script(script="dev:direct", project="E:\\...\\apps\\dashboard", detach=true)` (plus reminder to check `scriptdeck_list_scripts` / `scriptdeck_get_logs`).
    3. Exact CLI fallback for MCP-less subagents: `scriptdeck run -d dev:direct --project "E:\\...\\apps\\dashboard"`.

### 5. Reversible configuration & `setup-agent.js` / `uninstall-plugin.js` integration
- Extend `~/.scriptdeck/config.json` helpers in `apps/cli/src/agent-rules.js` to support `hookEnforcement` (`boolean | null`, defaulting to enabled when unset/`true`, disabled only when `false`), preserving `globalRulesEnabled` across reads/writes.
- Add `scriptdeck enforce <enable|disable|status> [--json]` in `apps/cli/src/cli.js` (and reserve `'hook'` and `'enforce'` in `RESERVED_COMMANDS`).
- Update `setup-agent.js`:
  - Sync `apps/antigravity/` (now including `rules/AGENTS.md`, `hooks.json`, `hooks/pre-tool-use.mjs`) and write `~/.gemini/config/plugins/scriptdeck/hooks/cli-path.json` pointing to the resolved `launch-cli.mjs` or `apps/cli/bin/scriptdeck.js`.
  - Non-destructively register idempotent ScriptDeck hook entries in existing `~/.gemini/settings.json` (`hooks.BeforeTool`) and `~/.claude/settings.json` (`hooks.PreToolUse`), identified by command substring `scriptdeck` so re-runs update in place without duplicating or touching `rtk` / `codebase-memory-mcp` hooks.
- Update `uninstall-plugin.js`:
  - Always remove ScriptDeck's hook entries from `~/.gemini/settings.json` and `~/.claude/settings.json` (in addition to removing `~/.gemini/config/plugins/scriptdeck`), because leaving orphaned hooks in `settings.json` after uninstalling the plugin/runtime would otherwise remain in user config (or fail noisily). Preserve all unrelated hooks.
- Update `scripts/package-release.js`:
  - Copy `rules/`, `hooks.json`, and `hooks/` into staged `apps/antigravity/`.

### 6. Always-on `apps/antigravity/rules/AGENTS.md` and updated `SCRIPTDECK_RULE_BODY`
- Add concise (~700-900 byte) plain-markdown `apps/antigravity/rules/AGENTS.md` (no frontmatter, per Antigravity plugin rules spec) instructing:
  1. Always use `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) instead of `run_command` for dev servers/watchers (`detach: true`) and matching package scripts (`detach: false`).
  2. **Subagent override rule:** Never delegate dev servers or package scripts to shell-only subagents (such as `infra-runner`) via raw `run_command`; execute them directly with `scriptdeck_*` MCP tools (or ensure any subagent uses `scriptdeck run` CLI).
  3. Monorepo sub-package targeting (`project: "<root>/apps/<pkg>"`) and raw-shell boundaries (git, file ops, `pnpm exec` / file-scoped tools).
- Mirror the subagent guardrail into `SCRIPTDECK_RULE_BODY` in `apps/cli/src/agent-rules.js` so `scriptdeck rules enable` stays aligned across all AI clients.

## Risks / Trade-offs

- **[Risk] False positives blocking legitimate ad-hoc or file-scoped commands** → **Mitigation:** Explicitly allow `scriptdeck ...`, `git`, `pnpm exec`/`npx`/`bunx`, package-manager dependency commands (`install`, `add`), ad-hoc `python foo.py`, and non-manifest ecosystems; resolve manifests cleanly on disk before denying; include `SCRIPTDECK_ENFORCE=0` and `scriptdeck enforce disable` instant escape hatches.
- **[Risk] Windows `cmd /c` quoting or missing `scriptdeck` on PATH breaking Antigravity `run_command`** → **Mitigation:** `apps/antigravity/hooks.json` runs `"node ./hooks/pre-tool-use.mjs"` (valid in both `cmd /c` and `sh -c`), resolves the CLI via `cli-path.json` / `~/.scriptdeck/launch-cli.mjs` / `PATH`, and strictly fails open (`{"decision":"allow"}` exit 0) on any error.
- **[Risk] Compound PowerShell commands (like `pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm build`) confuse naive `;` splitting** → **Mitigation:** Strip/ignore pure status-check boilerplate (`if ($LASTEXITCODE ...) { exit ... }`) during segment parsing so only real command segments are evaluated and reported.
- **[Risk] Plugin hook overhead slows down every `run_command` call** → **Mitigation:** Keep `scriptdeck hook` pure Node with zero daemon HTTP calls (reads local manifest files directly in <20ms) and fast early returns for non-matching commands (`git`, `rg`, `ls`, etc.).
