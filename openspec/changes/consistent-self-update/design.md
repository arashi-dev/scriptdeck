# Design

## Context

`scriptdeck update` already exists for `staged` installations under `~/.scriptdeck/versions/<ver>/` (see `openspec/changes/prepare-production-release` and `openspec/changes/policy-config-tui-and-global-setup`). However, upgrading across larger refactors reveals four structural weaknesses in the current flow (`apps/core/src/updater.js`, `apps/cli/src/cli.js`, `scripts/setup-agent.js`):

1. `refreshPluginAndIntegrations` invokes `syncStagedIntegrations` with `silent: true` inside an empty `catch {}`, masking errors.
2. `syncStagedIntegrations` syncs Antigravity plugin/sidecar, MCP configs, legacy hook cleanup, skills, and `config.schema.json`/`config.yaml`, but never re-applies `applyRules` when `global_rules_enabled: true`.
3. `cli.js` (`handleUpdate`) skips checking `health.activeScriptCount` / `/api/ps`, treats `--force` solely as "reinstall same version" (not accepting `-f` or skipping prompts), and returns before verifying the restarted daemon is healthy.
4. Confirming before downloading prevents inspecting changes introduced by the *target* release (such as updated global rule content).

## Goals / Non-Goals

**Goals:**
- Keep updates strictly manual/user-triggered (never auto-applying in the background).
- Ensure a single `scriptdeck update` reconciles every surface (runtime, daemon, launchers, Antigravity plugin/sidecar, MCP configs, legacy hooks, skills, YAML config/schema, and opted-in global AI rules) without silent failures.
- Use a two-phase stage-then-confirm-then-apply lifecycle so users see active scripts and impactful user-facing changes in one prompt before live state is modified, with `-f` / `--force` bypassing confirmation and allowing same-version repair.
- Verify the restarted daemon comes back healthy on the target version and avoid Windows file-lock (`EBUSY`) collisions even on same-version `-f` re-syncs.
- Preserve `installMode: "dev"` checkout protection.

**Non-Goals:**
- Unattended or scheduled background self-updating.
- Running `scriptdeck update` against local git repository checkouts (`installMode: "dev"`).
- Automatically enabling ScriptDeck for AI clients the user excluded from `global.selected_agents`, or force-restarting running AI IDE/MCP client processes.

## Decisions

### 1. Two-Phase Stage-Before-Confirm Architecture (`updater.js` + `setup-agent.js`)
- **Choice**: Split self-update execution into two explicit phases:
  1. **Prepare (`prepareUpdate`)**: Check `latest.json`, compare SemVer (returning early if up-to-date unless `force`), query active scripts if daemon is running, download and SHA-256 verify the release archive into an isolated staging directory (`~/.scriptdeck/versions/.staging-<ver>-<pid>-<ts>`), and invoke `<staging>/scripts/setup-agent.js` in `dryRun: true` mode to compute a structured `syncPlan` (rules changes, `config.json` -> `config.yaml` migration, newly detected unselected clients). Zero live files, `current.json`, or daemon processes are touched yet.
  2. **Confirm & Commit (`commitPreparedUpdate` / `cancelPreparedUpdate`)**: In CLI interactive mode, if `activeScripts.length > 0` or `syncPlan.hasImpactfulChanges` (global rule text updates or `config.json` migration), show one summary and prompt `[y/N]` unless `-f`/`--force` is passed. On decline (or non-TTY without `-f`), delete the staging directory and exit cleanly. On approval (or `POST /api/update` from Antigravity UI), finalize the version directory, run `syncStagedIntegrations({ dryRun: false })`, spawn the detached swapper when the daemon is running, and return the full `syncReport`.
- **Rationale**: Only the *new* release knows its own `SCRIPTDECK_RULE_BODY`, schema, and client catalog. Staging before confirming lets the old CLI preview the exact impact of the new release without risk of leaving half-migrated state on cancellation.
- **Alternatives Considered**:
  - *Confirm before downloading*: Cannot preview whether the new release changes global rule files or detects new integrations.
  - *Multiple prompts during sync*: Breaks the single-command UX and leaves partial changes applied if aborted mid-way.

### 2. Backward Compatibility with Prior Releases (`v1.0.1` -> `vNext`)
- **Choice**: Keep `stageUpdateVersion`, `applyUpdate`, and `syncStagedIntegrations` backward-compatible so when an older CLI/updater (like `v1.0.1`) downloads a new release and calls `<new>/scripts/setup-agent.js`'s `syncStagedIntegrations`, the new release still refreshes global rules (`global_rules_enabled: true`), syncs schema/config, cleans legacy hooks, and updates skills/MCP.
- **Rationale**: Ensures the very next upgrade from `v1.0.1` still gets full integration and rule synchronization, while subsequent upgrades gain the full two-phase preview + confirmation gate + health verification.

### 3. Complete Sync & Structured Reporting in `syncStagedIntegrations`
- **Choice**:
  - Run `syncGlobalConfigOnUpdate` first (respecting `dryRun`), so any legacy `~/.scriptdeck/config.json` is mapped into `config.yaml` before reading `readAgentRulesConfig`.
  - When `savedCfg.globalRulesEnabled === true`, invoke `applyRules({ action: 'enable', persistConfig: false, dryRun, ... })` across `chosenIds` and include per-file actions (`created`, `updated`, `unchanged`, `skipped_size_limit`) in the returned report. Respect `global_rules_enabled: false` (never force-enable) and `global.selected_agents` (collect `newlyDetectedClients` as informational hints only).
  - Return a structured `{ ok, steps, rulesResults, warnings, errors, newlyDetectedClients, configMigrated }` object from `syncStagedIntegrations` and propagate it through `refreshPluginAndIntegrations` instead of swallowing exceptions with `catch {}`.
- **Rationale**: Eliminates silent drift across major refactors and obeys Windsurf 6KB limit warnings or file permission errors transparently.

### 4. Windows Lock-Safe Same-Version Repair (`-f` / `--force`)
- **Choice**:
  - Unify `-f` and `--force` in `cli.js` (`handleUpdate`) to mean both: (a) bypass confirmation prompts (including stopping active scripts), and (b) re-download and re-sync even when `targetVersion === currentVersion`.
  - When `targetVersion === currentVersion` and the daemon is running (`viaDaemon: true`), do **not** delete `versions/<ver>/` from the CLI process (which fails with `EBUSY` on Windows due to loaded `node-pty` binaries). Instead, extract to `versions/.staging-<ver>-...`, run `syncStagedIntegrations` against the staging directory, and pass `stagingDir` to `spawnDetachedSwapper` so the swapper stops the old daemon first (releasing locks), swaps `stagingDir -> versions/<ver>`, and restarts the daemon.
- **Rationale**: Makes `scriptdeck update -f` reliable as a 1-command self-repair tool on Windows as well as POSIX.

### 5. Post-Swap Health Verification & MCP Session Reminder
- **Choice**: When `applyUpdate` / `commitPreparedUpdate` reports `restarting: true`, `handleUpdate` polls `client.checkHealth()` (re-resolving port via `daemon.json`) every 250ms up to 15s until `health.version === targetVersion` (tolerating minor pre-swap transients). Print verified completion status (or a clear timeout warning with `scriptdeck daemon status` hint) plus a one-line notice reminding users to reload any open AI client sessions holding long-lived `scriptdeck mcp` stdio connections.
- **Alternatives Considered**: Returning immediately after spawning the swapper (leaves users unsure whether the new daemon started cleanly or is still restarting).

## Risks / Trade-offs

- **Download occurs before confirmation on interactive upgrades** → Staging downloads the archive (~few MB) before `[y/N]` so the new release's changes can be inspected accurately. Mitigation: Abort immediately before download if `installMode === 'dev'` or already up-to-date (without `-f`), and clean up `stagingDir` in `finally`/cancel so disk is never leaked.
- **Active MCP processes in open AI clients cannot be restarted externally** → `launch-cli.mjs` only resolves `current.json` when the MCP server process launches. Mitigation: Print a clear post-update notice advising users to reload/restart open IDE MCP connections when integrations changed.
- **Non-TTY automation scripts expecting old `--force` behavior** → In non-TTY runs, requiring `-f` only when active scripts or impactful rule/config changes are pending avoids silently breaking unattended invocations when no disruption exists, while safely preventing surprise process kills when scripts are active.
- **`POST /api/update` (Antigravity UI) runs inside the daemon without TTY** → UI already handles active-script confirmation in the frontend banner (`update-banner.js`), so `POST /api/update` calls `applyUpdate` with non-interactive confirmation enabled while still benefiting from full integration/rule sync and structured `syncReport` responses.
