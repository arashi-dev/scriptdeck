# Tasks

## 1. Full Integration Sync, Global Rules & Dry-Run Preview (`packages/shared`, `scripts/setup-agent.js`)

- [x] 1.1 Update `syncGlobalConfigOnUpdate` in `packages/shared/src/config.js` to include `migrated: Boolean(current.migrated)` and `schemaUpdated` metadata in its return payload (honoring `dryRun: true` without writing files), and verify with `pnpm --filter @scriptdeck/shared test`.
- [x] 1.2 Extend `syncStagedIntegrations` in `scripts/setup-agent.js` to support `dryRun: true` (computing pending global config migration, rule block diffs, and newly detected unselected AI clients without writing `current.json`, launchers, plugin files, MCP configs, skills, or rules), and when `dryRun` is false and `savedCfg.globalRulesEnabled === true`, invoke `applyRules({ action: 'enable', persistConfig: false, ... })` across selected detected clients while preserving `global_rules_enabled: false` and `global.selected_agents`.
- [x] 1.3 Update `syncStagedIntegrations` in `scripts/setup-agent.js` to collect and return a structured report (`{ ok, steps, rulesResults, warnings, errors, newlyDetectedClients, configMigrated }`) instead of hiding failures behind silent console-only branches, and verify both dry-run preview and rule/skill/MCP/hook apply behaviors with new unit tests in `apps/cli/tests/installer.test.js` (`pnpm --filter @scriptdeck/cli test`).

## 2. Two-Phase Core Updater & Lock-Safe Same-Version Swap (`apps/core`)

- [x] 2.1 Refactor `apps/core/src/updater.js` to provide two-phase `prepareUpdate`, `commitPreparedUpdate`, and `cancelPreparedUpdate` orchestration alongside backward-compatible `stageUpdateVersion` and `applyUpdate`, propagating the structured `syncReport` and explicit integration errors/warnings from `refreshPluginAndIntegrations` instead of swallowing exceptions in `catch {}`; verify dev-mode guard, preview/cancel cleanup, and error propagation in `apps/core/tests/updater.test.js`.
- [x] 2.2 Update `stageUpdateVersion`, `commitPreparedUpdate`, and `spawnDetachedSwapper` in `apps/core/src/updater.js` so same-version `-f` / `--force` repairs when the daemon is running keep the new payload in a staging directory, sync integrations against it, and let the detached swapper stop the daemon first (releasing Windows `node-pty` locks) before swapping into `versions/<version>` and restarting; verify with mocked swapper tests in `apps/core/tests/updater.test.js`.
- [x] 2.3 Update `POST /api/update` in `apps/core/src/server.js` to run non-interactively with full integration/rule sync and return `syncReport` and `warnings` in the response JSON, and verify with `pnpm --filter @scriptdeck/core test`.

## 3. CLI Confirmation Gate, `-f` Flag, Health Verification & Docs (`apps/cli`, `README.md`)

- [x] 3.1 Update `handleUpdate` and `printHelp` in `apps/cli/src/cli.js` to accept `-f` and `--force` as unified bypass-confirmation + force-resync flags, fetch daemon health and active running scripts (`/api/ps`) before committing, preview the two-phase `prepareUpdate` plan, and prompt once `[y/N]` in TTY when active scripts will stop or global rule/config changes apply (aborting non-zero in non-TTY without `-f` and cleaning up staging on decline).
- [x] 3.2 Update `handleUpdate` in `apps/cli/src/cli.js` to poll `client.checkHealth()` after `restarting: true` until the restarted daemon reports `version === targetVersion` (or surface a timeout warning), emit the itemized sync summary, warnings, newly detected client hints, and MCP reload notice (and structured JSON when `--json` is passed), and verify all interactive, non-TTY, `-f`, cancel, `--json`, and health-verification paths in `apps/cli/tests/cli.test.js` (`pnpm --filter @scriptdeck/cli test`).
- [x] 3.3 Update `README.md` (`Updates & Self-Upgrade` and CLI Usage sections) to document `scriptdeck update [-f|--force]` confirmation, full-sync behavior (including global AI rules), and MCP client reload guidance, and verify CLI help output matches `README.md`.

## 4. Cross-Package Verification

- [x] 4.1 Run the full verification suite (`pnpm run build`, `pnpm run lint`, `pnpm test`, `node --test scripts/tests/*.test.js`, and `node scripts/package-release.js --skip-build` smoke check) and confirm all workspaces and staged archive checks pass cleanly.
