# Design

## Context

See [proposal.md](./proposal.md) for motivation and affected files.

Under the TypeScript 7 (`rewrite-typescript-7`) build topology:
- Compiled release archives extract to `<versionRoot>/` where the CLI lives at `apps/cli/dist/src/cli.js` (4 directories below `<versionRoot>`), while compiled setup/uninstall scripts sit at `<versionRoot>/scripts/setup-agent.js` and `<versionRoot>/scripts/uninstall-plugin.js`.
- Monorepo production builds emit into `<repo>/dist/` where the compiled CLI lives at `dist/apps/cli/src/cli.js` (3 directories below `dist/`) and compiled scripts sit at `dist/scripts/*.js` (1 directory below `dist/`).
- Source development under Bun runs `apps/cli/src/cli.ts` (3 directories below `<repo>`) and `scripts/*.ts` (1 directory below `<repo>`).

Currently, `loadRootScript` in `apps/cli/src/cli.ts` only probes `../../scripts/` and `../../../scripts/` when `!runningTs`, failing on every staged release installation. Separately, `scripts/setup-agent.ts` defines `monorepoRoot = path.resolve(__dirname, '..')`, which resolves to `<repo>/dist` when `setup-agent.js` runs from `<repo>/dist/scripts/`. Finally, `apps/cli/tests/cli.test.ts` injects `setupMod`/`uninstallMod` mocks, and `scripts/package-release.ts` only tests `--version` on the CLI binary and imports `scripts/*.js` directly—missing the CLI-to-script bridge entirely.

## Goals / Non-Goals

**Goals:**
- Resolve operational scripts (`setup-agent`, `uninstall-plugin`) reliably in `apps/cli/src/cli.ts` across staged release archives, monorepo `dist/` builds, and Bun `.ts` source runs.
- Resolve the effective root directory (`monorepoRoot`) in `scripts/setup-agent.ts` to `<repo>` even when executed from `<repo>/dist/scripts/setup-agent.js`, while preserving `versions/<version>` in staged installs and keeping test fixtures working.
- Keep unit tests fast and runnable on a clean checkout with no pre-built `dist/` directory (`pnpm test` constraint).
- Catch any future directory-depth regressions in `scripts/package-release.ts` using the real compiled CLI entrypoint under Node.js.

**Non-Goals:**
- Changing the staged release archive directory layout (`apps/cli/dist/...`, `scripts/*.js`), `install.ps1`, `install.sh`, `scriptdeck-npm`, or `apps/core/src/updater.ts` (which existing v1.x self-updaters depend on).
- Refactoring `loadCoreUpdater` or `DaemonClient.resolveCoreEntry`, whose `../../../core/dist/...` candidates already resolve correctly in staged `apps/cli/dist/src/`.
- Modifying existing `apps/cli/tests/cli.test.ts` mocked unit tests beyond adding unmocked resolution coverage.

## Decisions

### 1. Support 4-level and 3-level script lookup via an exported pure resolver in `apps/cli/src/cli.ts`

Extract candidate path resolution into a testable helper (e.g., `resolveRootScriptPath(scriptName, fromFilename = __filename)`) used by `loadRootScript`. When `!fromFilename.endsWith('.ts')`, search in order:
1. `../../../scripts/${base}.js` (monorepo `<repo>/dist/apps/cli/src` -> `<repo>/dist/scripts/`)
2. `../../../../scripts/${base}.js` (staged `versions/<ver>/apps/cli/dist/src` -> `versions/<ver>/scripts/`)
3. `../../scripts/${base}.js` (legacy compiled layout fallback)
4. `../../../scripts/${base}.ts` and `../../../../scripts/${base}.ts` (defensive `.ts` fallbacks)

- **Why over moving `scripts/*.js` inside `apps/cli/dist/`:** Moving scripts breaks `install.ps1`, `install.sh`, `packages/scriptdeck-npm`, and `apps/core/src/updater.ts`, all of which expect `versions/<ver>/scripts/setup-agent.js`.
- **Why extract `resolveRootScriptPath`:** Allows `apps/cli/tests/cli.test.ts` to verify all three directory trees in temporary directories under `bun test` without requiring `pnpm run build` first.

### 2. Walk past `dist/` for workspace assets in `scripts/setup-agent.ts` while keeping module imports `__dirname`-relative

Keep `loadSharedModule`, `loadAgentRulesModule`, `loadAgentCatalogModule`, and `loadInlinePromptsModule` anchored to `__dirname`, because in `<repo>/dist/scripts/setup-agent.js`, compiled sibling modules (`../packages/shared/index.js` and `../apps/cli/src/agent-*.js`) live inside `<repo>/dist/`.

For asset/package root (`monorepoRoot`), introduce `resolveWorkspaceRoot(fromDir = __dirname)`:
- Let `parent = path.resolve(fromDir, '..')`.
- If `runtime-manifest.json` or `apps/antigravity/plugin.json` exists in `parent`, return `parent` (covers both staged `versions/<ver>` and source checkout `<repo>`).
- Else if `path.basename(parent) === 'dist'` and `apps/antigravity/plugin.json` (or `pnpm-workspace.yaml`) exists in `path.resolve(parent, '..')`, return `path.resolve(parent, '..')` (`<repo>`).
- Otherwise fall back to `parent` to preserve compatibility with existing synthetic test fixtures.

- **Why:** In `<repo>/dist/`, `apps/antigravity/` only contains `ui-bundle.js` (missing `plugin.json`, `rules/`, `skills/`) and `apps/cli/` lacks `package.json` for `npm link`. Returning `<repo>` restores all workspace assets while keeping compiled JS module loading working inside `dist/`.

### 3. Exercise real CLI `setup` and `uninstall` flows in `scripts/package-release.ts` smoke check

Extend the Node.js out-of-repo smoke check in `scripts/package-release.ts` (which already extracts the archive into an isolated `smokeDir`) to run:
1. `node <cliEntry> setup --yes --no-global-rule --no-default-allowed`
2. `node <cliEntry> uninstall --purge --json`

Both commands run with an isolated temporary `smokeHome` (`HOME`, `USERPROFILE`, `APPDATA`, `SCRIPTDECK_HOME`), `NODE_ENV=test`, and zero detected agent directories in `smokeHome`, so `setup-agent` skips Windows toast registry writes (`hasCustomHome || isTestEnv`), touches zero host files, and proves `cli.js` -> `loadRootScript('setup-agent.js')` and `cli.js` -> `loadRootScript('uninstall-plugin.js')` both succeed under Node.js. Note that `--help` flags return before calling `loadRootScript`, so executing the actual non-help paths against an isolated home is required.

## Risks / Trade-offs

- **[Risk] Windows `ensureWindowsToastAumid` or Antigravity hub discovery touches host during smoke test** → Mitigation: setting `HOME`, `USERPROFILE`, `APPDATA`, and `SCRIPTDECK_HOME` to a fresh empty `smokeHome` plus `NODE_ENV=test` causes `ensureWindowsToastAumid` to return early without invoking `reg.exe`, `agent-catalog` detects zero clients, and `daemonDir` (`<smokeHome>/.gemini/antigravity/daemon`) does not exist. Clean up `smokeHome` in the `finally` block.
- **[Risk] Existing `v1.4.1` installations cannot self-update via `scriptdeck update`** → Confirmed safe: `loadCoreUpdater` in `apps/cli/src/cli.ts` probes `../../../core/dist/updater.js`, which already resolves to `versions/1.4.1/apps/core/dist/updater.js`, allowing staged installs to upgrade once a patched release is published.
