# Tasks

## 1. Skills, Agent Rules & MCP Guidance

- [x] 1.1 Rewrite `apps/antigravity/skills/scriptdeck-setup/SKILL.md` (frontmatter `description` and Step 2 `Analyze Discovered Scripts`) to classify scripts by 1-at-a-time singleton fit: recommend `allowed: false` for non-deterministic/fresh-output generators (random values, tokens, secrets, certs, keys, UUIDs) and concurrent/per-invocation utilities, keep serialized side-effecting tasks (`deploy*`, `release*`, `publish*`, `db:migrate`, `db:reset`, `clean:all`) `allowed: true` with confirmation notes in `description`, and ask unclear scripts around 1-at-a-time suitability; verify `SKILL.md` retains the approval gate before `scriptdeck_set_config`.
- [x] 1.2 Align `apps/antigravity/rules/AGENTS.md`, `apps/cli/src/agent-rules.ts` (`SCRIPTDECK_RULE_BODY`), `apps/antigravity/skills/scriptdeck/SKILL.md`, and `apps/cli/src/mcp-server.ts` (`TOOLS` descriptions) with singleton-routing semantics (`allowed: false` directs agents to raw shell without extra permission gating; `allowed: true` selects runner without waiving confirmation on side-effecting commands); update `apps/cli/tests/agent-rules.test.ts` and `apps/cli/tests/mcp-server.test.ts` as needed and verify `bun test apps/cli/tests/agent-rules.test.ts apps/cli/tests/mcp-server.test.ts` passes with `SCRIPTDECK_RULE_BLOCK` under 2,000 bytes.

## 2. Schema, Setup Wizard & Documentation

- [x] 2.1 Update `packages/shared/schemas/config.schema.json` (`allowed` description) and `packages/shared/src/config.ts` docstrings/comments around `LOCKED_POLICY_FIELDS` and `sanitizeMcpRunOptions` to reflect locked runner-routing policy rather than AI safety restrictions; verify JSON validity and `pnpm --filter @scriptdeck/shared test` passes.
- [x] 2.2 Update Step 2 single-select prompt copy in `scripts/setup-agent.ts` (`Recommended` default singleton routing vs. `Opt-in` explicit allowlist, replacing `'Stricter'`) and aligned help text in `apps/cli/src/cli.ts` while preserving option values, CLI flags, and key sequence behavior; update `apps/cli/tests/installer.test.ts` if assertions inspect prompt copy and verify `pnpm --filter @scriptdeck/cli test` passes.
- [x] 2.3 Update `README.md` (replace `db:reset` with a non-deterministic generator such as `gen:token` in the `allowed: false` example, add a serialized `allowed: true` example with confirmation description, and revise the *Policy & Safety Model* prose) and verify documented flags/keys match `config.schema.json` and `apps/cli/src/cli.ts`.

## 3. Antigravity UI Tooltips

- [x] 3.1 Update `renderDisallowedBadgeHtml` and the Run button `title` tooltip in `apps/antigravity/src/injector/menu-popover.ts` (shared with `apps/antigravity/src/injector/command-deck.ts`) to describe exclusion from ScriptDeck's 1-at-a-time runner while preserving the `disallowed` badge text, `.disallowed` class, and bottom sort order; add/update tooltip assertions in `apps/antigravity/tests/menu-popover.test.ts` and `apps/antigravity/tests/command-deck.test.ts` and verify `pnpm --filter @scriptdeck/antigravity test` and `pnpm --filter @scriptdeck/antigravity build` pass.

## 4. Full Verification

- [x] 4.1 Run `pnpm run lint`, `pnpm test`, `pnpm run build`, and `openspec validate reframe-singleton-allow-policy --strict` and verify all checks pass without regressions.
