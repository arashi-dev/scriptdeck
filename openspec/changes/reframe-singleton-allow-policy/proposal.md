# Proposal

## Why

ScriptDeck's `allowed` policy is currently framed—especially in `/scriptdeck-setup` and surrounding agent/UI copy—as a security gate against destructive scripts (`deploy`, `release`, `db:reset`). In reality, ScriptDeck's execution engine (`ProcessManager`) runs at most one instance of each `(project, script)` at a time in a shared log buffer while raw shell commands remain unblocked, so `allowed: false` exists to exclude scripts that do not make sense as 1-at-a-time singletons (such as non-deterministic generators producing random values, certs, or tokens, or concurrent per-invocation utilities) and route them directly to raw shell instead.

## What Changes

- **Reframe `/scriptdeck-setup` Classification Criteria**:
  - Replace the destructive/security-risk exclusion rules in `apps/antigravity/skills/scriptdeck-setup/SKILL.md` with singleton-fit evaluation.
  - Recommend `allowed: false` for scripts that do not make sense to run only 1 at a time in a shared slot (non-deterministic / fresh-output generators like random values, tokens, secrets, certs, keys, UUIDs; and concurrent or per-invocation parameterized utilities).
  - Keep 1-at-a-time workspace tasks (`dev`, `build`, `test`, `lint`) and serialized side-effecting tasks (`deploy`, `release`, `publish`, `db:migrate`, `db:reset`) `allowed: true`, documenting side effects and confirmation expectations in `scripts.<name>.description`.
  - Reframe unclear-script discovery questions around whether shared 1-at-a-time execution makes sense rather than AI security risk.
- **Align Agent Rules, Runner Skill, and MCP Tool Guidance**:
  - Sync `apps/antigravity/rules/AGENTS.md` and `apps/cli/src/agent-rules.ts` (`SCRIPTDECK_RULE_BODY`) so agents treat `allowed: false` as "excluded from ScriptDeck's 1-at-a-time runner; run directly in shell when needed" (removing the "only when appropriate and permitted by the user" restriction on `allowed: false` while noting that `allowed: true` governs execution channel rather than bypassing user confirmation on side-effecting commands, keeping `SCRIPTDECK_RULE_BLOCK` under 2,000 bytes).
  - Align `apps/antigravity/skills/scriptdeck/SKILL.md` and `apps/cli/src/mcp-server.ts` tool descriptions (`TOOLS`) to reflect locked runner/environment policy rather than AI safety restrictions.
- **Align Schema, Setup Wizard, Antigravity UI Tooltips, and Docs**:
  - Update `packages/shared/schemas/config.schema.json` and `packages/shared/src/config.ts` comments to describe `allowed` in terms of ScriptDeck's 1-at-a-time runner routing (`locked` policy fields remain non-overridable by AI).
  - Update Step 2 in `scripts/setup-agent.ts` from *"Default permission when AI agents run project scripts"* / *"Require explicit allowlist (Stricter)"* to default singleton routing vs. explicit `Opt-in`, keeping CLI flags and config keys unchanged.
  - Keep the `"disallowed"` badge text and bottom sorting in `apps/antigravity/src/injector/menu-popover.ts` and `command-deck.ts`, updating only badge/button tooltips so they describe exclusion from ScriptDeck's 1-at-a-time runner instead of *"Disallowed for AI agents"*.
  - Update `README.md` examples (`gen:token` instead of `db:reset` for `allowed: false`) and policy prose, plus any affected unit tests.

## Capabilities

### New Capabilities

- `singleton-runner-policy`: Defines ScriptDeck's singleton-fit (`1-at-a-time`) classification criteria for `/scriptdeck-setup`, matching agent routing guidance (`AGENTS.md`, `agent-rules.ts`, `/scriptdeck`, MCP tool schemas), and consistent non-security copy across setup wizard, JSON Schema, Antigravity UI tooltips, and documentation.

### Modified Capabilities

<!-- None under openspec/specs/ (prior policy/setup/UI-disallowed specs currently live in unarchived change deltas: `policy-config-tui-and-global-setup` and `improve-installer-tui-ux`). -->

## Impact

- `apps/antigravity`: `skills/scriptdeck-setup/SKILL.md`, `skills/scriptdeck/SKILL.md`, `rules/AGENTS.md`, `src/injector/menu-popover.ts`, `src/injector/command-deck.ts` (tooltips), and `tests/` if tooltip assertions apply.
- `apps/cli`: `src/agent-rules.ts`, `src/mcp-server.ts` (`TOOLS` descriptions), `src/cli.ts` (help/option wording where applicable), and `tests/agent-rules.test.ts` / `tests/installer.test.ts`.
- `packages/shared`: `schemas/config.schema.json` and `src/config.ts` comments.
- `scripts`: `setup-agent.ts` (Step 2 single-select copy).
- `README.md`: Policy & Configuration section and YAML example.
- Preserves YAML keys (`allowed`, `defaults.allowed`), `SCRIPT_DISALLOWED` error codes, `forceManual` behavior, and `"disallowed"` badge/CSS classes with zero breaking config or schema changes.
