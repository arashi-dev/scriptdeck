# Design

## Context

`ProcessManager` (`apps/core/src/process-manager.ts`) tracks running scripts by `project::scriptName`, coalesces duplicate `runScript` calls while active, and appends sequential outputs into a shared `RingBuffer` without automatic clearing. PreToolUse/BeforeTool shell hooks were previously removed, so direct shell execution is unblocked while `ScriptRunnerServer` (`apps/core/src/server.ts`), CLI `run`, and `scriptdeck_run_script` enforce `.scriptdeck.yaml` `allowed` policy (`forceManual: true` bypasses it for human UI/TUI clicks). See `proposal.md` for motivation and `specs/singleton-runner-policy/spec.md` for required behavior.

## Goals / Non-Goals

**Goals:**
- Redefine `/scriptdeck-setup` script analysis around 1-at-a-time singleton fit (`allowed: true` for servers/builds/serialized tasks; `allowed: false` for non-deterministic generators and concurrent per-invocation utilities).
- Synchronize `apps/antigravity/rules/AGENTS.md` and `apps/cli/src/agent-rules.ts` (`SCRIPTDECK_RULE_BODY`) plus `/scriptdeck` and MCP tool descriptions so agents interpret `allowed` as runner routing rather than an AI security boundary.
- Update Step 2 setup wizard copy, JSON Schema field descriptions, Antigravity UI tooltips, and `README.md` examples consistently without breaking existing configs or test contracts.

**Non-Goals:**
- Supporting multiple concurrent instances of the same `(project, script)` inside `ProcessManager`.
- Renaming `.scriptdeck.yaml` keys (`allowed`, `defaults.allowed`), CLI commands/flags (`allow`, `disallow`, `--default-allowed`, `--no-default-allowed`), HTTP error codes (`SCRIPT_DISALLOWED`), or UI CSS classes/badge text (`.disallowed`, `agy-disallowed-badge`, `"disallowed"`).
- Re-introducing shell enforcement hooks or changing `forceManual` runtime gating.

## Decisions

### 1. Preserve Configuration Keys, Error Codes, and Badge Identifiers
- **Choice**: Keep `allowed`, `defaults.allowed`, `SCRIPT_DISALLOWED`, `not allowed` error text, and the `"disallowed"` UI badge/sort order unchanged; update only classification guidance, rule semantics, tooltips, schema descriptions, wizard labels, and documentation.
- **Rationale**: Existing user configs, CLI flags, HTTP endpoints, and unit tests (`cli.test.ts`, `server.test.ts`, `mcp-server.test.ts`, `menu-popover.test.ts`, `command-deck.test.ts`) depend on these exact identifiers. Changing schema keys or badge classes would create unnecessary migration and breaking-change risk for zero runtime benefit.
- **Alternatives considered**: Renaming `allowed` to `singleton` / `managed` or changing the UI badge to `"direct"`. Rejected to preserve full config/API backwards compatibility.

### 2. Keep Side-Effecting / Deployment Scripts `allowed: true` with Descriptive Warnings
- **Choice**: In `apps/antigravity/skills/scriptdeck-setup/SKILL.md`, classify serialized side-effecting scripts (`deploy*`, `release*`, `publish*`, `db:migrate`, `db:reset`, `clean:all`) as `allowed: true` and instruct `/scriptdeck-setup` to record confirmation/side-effect warnings in `scripts.<name>.description`. Reserve `allowed: false` for scripts that break under a single shared slot (non-deterministic generators such as random/token/cert/secret/UUID scripts, and concurrent or per-call parameterized utilities).
- **Rationale**: Disallowing `deploy` or `db:migrate` pushes agents into raw shell where ScriptDeck's single-instance guard cannot prevent concurrent runs. Keeping them `allowed: true` preserves serialization while `description` + agent confirmation norms address execution intent.
- **Alternatives considered**: Keeping destructive scripts `allowed: false` alongside non-deterministic ones. Rejected because it perpetuates the security misconception and disables singleton protection for the scripts that need serialization most.

### 3. Synchronize `AGENTS.md` and `SCRIPTDECK_RULE_BODY` Within the 2,000-Byte Budget
- **Choice**: Align `apps/antigravity/rules/AGENTS.md` and `apps/cli/src/agent-rules.ts` (`SCRIPTDECK_RULE_BODY`) to share consistent guidance:
  - `allowed: false` means excluded from ScriptDeck's 1-at-a-time runner — run directly in shell when needed without autonomous `.scriptdeck.yaml` edits (dropping *"only when appropriate and permitted by the user"*).
  - `allowed: true` selects ScriptDeck over raw shell as the runner; normal user confirmation still applies before running side-effecting tasks.
- **Rationale**: Removes the current drift between `AGENTS.md` and `agent-rules.ts` and prevents agents from treating `allowed: false` on harmless generators (e.g., `gen:token`) as an authorization block, while keeping `SCRIPTDECK_RULE_BLOCK` well under the 2,000-byte assertion in `apps/cli/tests/agent-rules.test.ts` (protecting Windsurf's 6,000-byte global rules cap).

### 4. Keep Locked Policy Fields Non-Overridable by AI
- **Choice**: Retain `LOCKED_POLICY_FIELDS` (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) and `scriptdeck_set_config` (`user_approved: true`), updating comments/descriptions in `packages/shared/src/config.ts`, `packages/shared/schemas/config.schema.json`, and `apps/cli/src/mcp-server.ts` from "safety-locked" to "locked runner/environment policy".
- **Rationale**: Even as a runner-routing policy, `.scriptdeck.yaml` reflects the user's explicit workspace configuration and should not be rewritten by agents without approval.

### 5. Non-Breaking Copy Refresh in Wizard, UI Tooltips, and Docs
- **Choice**:
  - Update Step 2 in `scripts/setup-agent.ts` (`title`, `options` labels/descriptions, changing badge `'Stricter'` to `'Opt-in'`) while keeping `Step X of Y` labels and option ordering (`true` first, `false` second) intact for `apps/cli/tests/installer.test.ts`.
  - Update tooltip strings in `apps/antigravity/src/injector/menu-popover.ts` (`renderDisallowedBadgeHtml` and the `run` button `title`) while keeping `agy-disallowed-badge`, `.disallowed`, and sort order unchanged.
  - Update `README.md` YAML examples (`gen:token` for `allowed: false`, `db:migrate` / `deploy` example for serialized `allowed: true`) and policy prose.

## Risks / Trade-offs

- **Agent treating `allowed: true` as approval to run `deploy` / `db:reset`** → Explicitly state in `AGENTS.md`, `SCRIPTDECK_RULE_BODY`, `/scriptdeck`, and `/scriptdeck-setup` that `allowed: true` controls only *how* a script runs (ScriptDeck vs. shell), and instruct `/scriptdeck-setup` to note confirmation expectations in `scripts.<name>.description`.
- **Users misreading the `"disallowed"` UI badge on benign utilities** → Update hover tooltips on both the badge and the Run button in `menu-popover.ts` (shared with `command-deck.ts`) to state that the script is excluded from ScriptDeck's 1-at-a-time runner (manual UI run still works).
- **Stale global rules on existing machines until update/setup** → Note in `scriptdeck` CLI/update flow that `syncStagedIntegrations` refreshes `SCRIPTDECK_RULE_BLOCK` and skills on `scriptdeck update` / `scriptdeck setup` when opted in.
