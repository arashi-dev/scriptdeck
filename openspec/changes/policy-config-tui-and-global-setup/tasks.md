# Tasks

## 1. Shared YAML Config Engine & Versioned Schema (`packages/shared`)

- [x] 1.1 Add the `yaml` dependency to `packages/shared/package.json` and refresh `pnpm-lock.yaml`, verifying `@scriptdeck/shared` resolves `yaml` cleanly via `pnpm install`.
- [x] 1.2 Create `packages/shared/schemas/config.schema.json` defining `schema_version`, `enabled`, `defaults` (`allowed`, `detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`, `env`, `cwd`, `allow_args`), `scripts.<name>` (`description` plus script overrides), and `global` preferences (`selected_agents`, `global_rules_enabled`), verifying valid JSON Schema structure.
- [x] 1.3 Implement `packages/shared/src/config.js` with comment-preserving YAML document read/write, versioned `# yaml-language-server: $schema=...` header syncing, `~/.scriptdeck/config.json` -> `config.yaml` migration, monorepo root discovery, inheritance resolution, and locked vs. overridable field partitioning, keeping `packages/shared/src/browser.js` browser-safe with `API_ROUTES.CONFIG` and `WS_EVENT_TYPES.CONFIG_CHANGED`.
- [x] 1.4 Add comprehensive unit tests in `packages/shared/tests/config.test.js` covering migration, monorepo inheritance, schema header syncing, comment preservation, and locked-field isolation, and verify `pnpm --filter @scriptdeck/shared test` passes.

## 2. Core Daemon Policy Enforcement, Watching & Self-Update Sync (`apps/core`)

- [x] 2.1 Update `apps/core/src/package-watcher.js` to watch `.scriptdeck.yaml`, `.scriptdeck.yml`, and `~/.scriptdeck/config.yaml` alongside project manifests and emit config/script change events; update `apps/core/tests/package-watcher.test.js` and verify tests pass.
- [x] 2.2 Update `apps/core/src/process-manager.js` to apply resolved `env`, `cwd`, `pty`, and base `args` (respecting `allow_args`) while keeping `apps/core/src/favorites-store.js` isolated for GUI stars; verify with `apps/core/tests/process-manager.test.js`.
- [x] 2.3 Update `apps/core/src/server.js` to enrich `GET /api/scripts` with `enabled`, `hasConfigFile`, `configPath`, `defaults`, and per-script config metadata, add `GET /api/config` and `POST /api/config`, and gate `POST /api/scripts/:name/run` & `/restart` on `enabled` and `allowed` (HTTP 403 `PROJECT_DISABLED` / `SCRIPT_DISALLOWED` unless `forceManual: true`); verify with `apps/core/tests/server.test.js` and `apps/core/tests/daemon-endpoints.test.js`.
- [x] 2.4 Update `apps/core/src/updater.js` so `stageUpdateVersion` / `refreshPluginAndIntegrations` refreshes `~/.scriptdeck/config.schema.json`, migrates `~/.scriptdeck/config.yaml`, and updates its `$schema` URL to the target version; verify with `apps/core/tests/updater.test.js` and `pnpm --filter @scriptdeck/core test`.

## 3. Hook Removal, MCP-Only AI Control Plane & `/scriptdeck-setup` (`apps/cli`, `apps/antigravity`)

- [x] 3.1 Delete `apps/cli/src/hook.js`, `apps/cli/tests/hook.test.js`, `apps/antigravity/hooks.json`, and `apps/antigravity/hooks/pre-tool-use.mjs`, and remove `hook` / `enforce` subcommands and `RESERVED_COMMANDS` entries from `apps/cli/src/cli.js`; verify no `scriptdeck hook` or `PreToolUse` hook references remain in runtime code.
- [x] 3.2 Update `apps/cli/src/daemon-client.js` and `apps/cli/src/mcp-server.js` to return enriched config metadata in `scriptdeck_list_scripts`, apply defaults and enforce `enabled`/`allowed` on `scriptdeck_run_script` and `scriptdeck_get_logs` (ignoring locked fields), and add `scriptdeck_restart_script`, `scriptdeck_list_projects`, `scriptdeck_get_config`, and approval-gated `scriptdeck_set_config`; update `apps/cli/tests/mcp-server.test.js` and verify all MCP tests pass.
- [x] 3.3 Update `apps/antigravity/rules/AGENTS.md` and `apps/antigravity/skills/scriptdeck/SKILL.md` to enforce strict MCP-only usage (removing CLI fallback instructions) and respect `enabled: false` / `allowed: false`, and create `apps/antigravity/skills/scriptdeck-setup/SKILL.md` implementing interactive discovery, user clarification of unclear scripts, explicit approval wait, and `scriptdeck_set_config` application.

## 4. Zero-Arg Interactive TUI & CLI Policy Commands (`apps/cli`)

- [x] 4.1 Implement `apps/cli/src/tui.js` with an alternate-screen raw-ANSI interface connected to `DaemonClient` and `/api/stream`, supporting navigation, `/` filter, `Space` `allowed` toggle, `u` reset to inherited default, `r`/`Enter` attached manual run (`forceManual: true`), `d` detached manual run, `x` stop, `l` logs/attach handoff, `e` `$EDITOR` launch, and empty-manifest fallback; add tests in `apps/cli/tests/tui.test.js` and verify they pass.
- [x] 4.2 Update `apps/cli/src/cli.js` and `apps/cli/src/formatter.js` so bare `scriptdeck` opens the TUI in TTY (printing help on explicit `help`/`-h`/`--help` or non-TTY), add `allow`, `disallow`, and `config [show|init|set|unset|sync-schema]` subcommands, enforce `allowed`/`enabled` errors on `scriptdeck run` and implicit runs, and show allowance state in `scriptdeck ls`; verify with `apps/cli/tests/cli.test.js`.

## 5. Unified Global-Only Setup, Multi-Agent Picker & Rules (`apps/cli`, `scripts`)

- [x] 5.1 Introduce a unified 9-client registry (`antigravity`, `gemini`, `claude`, `claude-desktop`, `cursor`, `codex`, `opencode`, `windsurf`, `zed`) in `apps/cli/src/agent-catalog.js`, update `apps/cli/src/agent-rules.js` to support global-only rules across all rule-capable clients (including Cursor `~/.cursor/rules/scriptdeck.mdc`) while removing per-project rule support and CLI fallback rule text; verify with `apps/cli/tests/agent-rules.test.js`.
- [x] 5.2 Update `scripts/setup-agent.js`, `scripts/install-plugin.js`, and `scripts/uninstall-plugin.js` to present an interactive multi-select client checklist (all detected clients selected by default) and `defaults.allowed` prompt (default `true`) persisted in `~/.scriptdeck/config.yaml`, support `--agents`, `--default-allowed`, `--no-default-allowed`, and `--yes`, register MCP + `/scriptdeck` & `/scriptdeck-setup` skills across all selected clients, and remove any legacy ScriptDeck `BeforeTool`/`PreToolUse` hooks from settings files; update `apps/cli/tests/installer.test.js` and verify `pnpm --filter @scriptdeck/cli test`.

## 6. Antigravity IDE UI, Release Packaging & Docs (`apps/antigravity`, `scripts`, `.github`, `README.md`)

- [x] 6.1 Update `apps/antigravity/src/injector/` (`menu-popover.js`, `command-deck.js`, `styles.js`, `index.js`, `daemon-client.js`) to sort `allowed === false` scripts last with muted styling and a `disallowed` badge, pass `forceManual: true` on human UI clicks, render a `Disabled` project indicator when `enabled === false`, and keep `favorites-store.js` isolated; update `apps/antigravity/tests/` and verify `pnpm --filter @scriptdeck/antigravity test` and `pnpm --filter @scriptdeck/antigravity build` pass.
- [x] 6.2 Update `scripts/package-release.js` and `.github/workflows/release.yml` to stage `yaml` and `packages/shared/schemas/config.schema.json`, upload `config.schema.json` to release assets, remove `hooks.json`/`pre-tool-use.mjs` staging checks, update `scripts/tests/release.test.js`, `scripts/tests/install-scripts.test.js`, and `README.md`, and verify `node --test scripts/tests/*.test.js` passes.

## 7. Cross-Package Integration Verification

- [x] 7.1 Run the full verification suite (`pnpm run build`, `pnpm run lint`, `pnpm test`, `node --test scripts/tests/*.test.js`) and validate release smoke packaging outside the monorepo to confirm all workspaces and staged bundles pass cleanly.
