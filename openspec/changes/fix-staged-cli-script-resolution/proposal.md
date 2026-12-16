# Proposal

## Why

After the TypeScript 7 build layout migration moved compiled CLI sources to `apps/cli/dist/src/cli.js`, running `scriptdeck setup`, `scriptdeck setup-agent`, or `scriptdeck uninstall` from any staged installation (`~/.scriptdeck/versions/<ver>/`) crashes with `[scriptdeck error] Could not locate script: setup-agent.js` (or `uninstall-plugin.js`). The CLI's root-script loader searches at most three directory levels above `cli.js`, missing `versions/<ver>/scripts/` which sits four levels up, and compiled `dist/scripts/setup-agent.js` resolves `monorepoRoot` to `<repo>/dist` when invoked from a built monorepo checkout.

## What Changes

- Fix `loadRootScript` in the CLI to resolve operational scripts (`setup-agent.js` and `uninstall-plugin.js`) across all runtime layouts: staged release archives (`../../../../scripts/*.js`), compiled monorepo `dist/` builds (`../../../scripts/*.js`), and TypeScript dev checkouts (`../../../scripts/*.ts`).
- Fix workspace root discovery in `setup-agent` so executing the compiled `dist/scripts/setup-agent.js` script from a built monorepo (such as via `node dist/apps/cli/bin/scriptdeck.js` or `npm link`) resolves the true repository root instead of `<repo>/dist`.
- Add unmocked resolution tests for `loadRootScript` and `setup-agent` root discovery in the CLI test suite, and extend the release archive out-of-repo smoke check to invoke CLI `setup --help` and `uninstall --help` through the staged CLI entrypoint.

## Capabilities

### New Capabilities
- `cli-script-resolution`: Reliable resolution of bundled operational scripts (`setup-agent`, `uninstall-plugin`) and effective runtime/repository roots across staged release archives, compiled monorepo builds, and TypeScript dev execution, verified by unmocked CLI and release-archive smoke checks.

### Modified Capabilities
<!-- None: no existing capability under openspec/specs/ changes requirements. -->

## Impact

- Affected source files: `apps/cli/src/cli.ts`, `scripts/setup-agent.ts`
- Affected test and packaging verification files: `apps/cli/tests/cli.test.ts`, `apps/cli/tests/installer.test.ts`, `scripts/package-release.ts`
- No breaking CLI flag, config schema, protocol, or archive layout changes; existing `install.ps1`, `install.sh`, `scriptdeck-npm`, and `updater.ts` entrypoints remain unchanged.
