# Tasks

## 1. CLI Root Script Resolution

- [x] 1.1 Extract `resolveRootScriptPath(scriptName, fromFilename)` in `apps/cli/src/cli.ts` and update `loadRootScript` so compiled runs search `../../../../scripts/${base}.js` (staged `versions/<ver>/apps/cli/dist/src/`) alongside `../../../scripts/${base}.js` (`<repo>/dist/apps/cli/src/`), `../../scripts/${base}.js`, and `.ts` fallbacks; verify `apps/cli/src/cli.ts` passes `tsc -b tsconfig.check.json --noEmit`.
- [x] 1.2 Add unit tests in `apps/cli/tests/cli.test.ts` verifying `resolveRootScriptPath` locates both `setup-agent.js` and `uninstall-plugin.js` across synthetic staged (`versions/<ver>/apps/cli/dist/src/cli.js`), compiled monorepo (`dist/apps/cli/src/cli.js`), and Bun source (`apps/cli/src/cli.ts`) directory trees without mocks, and verify `bun test apps/cli/tests/cli.test.ts` passes on a clean checkout.

## 2. Setup Script Workspace Root Discovery

- [x] 2.1 Add `resolveWorkspaceRoot(fromDir)` in `scripts/setup-agent.ts` to initialize `monorepoRoot` by checking `runtime-manifest.json` or `apps/antigravity/plugin.json` in `..`, walking one directory above `dist/` when executed from `<repo>/dist/scripts/`, and preserving `..` fallback for synthetic test fixtures; verify `scripts/setup-agent.ts` passes `pnpm run lint`.
- [x] 2.2 Add unit tests in `apps/cli/tests/installer.test.ts` verifying `resolveWorkspaceRoot` returns `<repo>` from `<repo>/dist/scripts`, `<versionRoot>` from `versions/<ver>/scripts` with `runtime-manifest.json`, and `<repo>` from `<repo>/scripts`, and verify `bun test apps/cli/tests/installer.test.ts` passes.

## 3. Release Archive Smoke Verification & Full Validation

- [x] 3.1 Extend the out-of-repo Node.js smoke check in `scripts/package-release.ts` to execute the extracted `apps/cli/dist/bin/scriptdeck.js` binary for `setup --yes --no-global-rule --no-default-allowed` and `uninstall --purge --json` against an isolated temporary `smokeHome` (`HOME`, `USERPROFILE`, `APPDATA`, `SCRIPTDECK_HOME`, `NODE_ENV=test`) and clean up `smokeHome` afterward; verify by running `bun run scripts/package-release.ts` on the built workspace.
- [x] 3.2 Run full workspace verification (`pnpm run lint`, `pnpm test`, and `pnpm run build`) and confirm every check exits 0 with the patched staged CLI smoke check passing.
