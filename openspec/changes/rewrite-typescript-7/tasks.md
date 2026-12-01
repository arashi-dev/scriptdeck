# Tasks

## 1. Root Toolchain, TypeScript 7.0.2 & Linting Setup

- [x] 1.1 Install workspace devDependencies (`typescript@^7.0.2`, `oxlint`, `oxlint-tsgolint`, `@types/node@^22`, `@types/ws`, `@types/bun`) and verify `pnpm exec tsc --version` reports `7.0.2` and `pnpm exec oxlint --version` succeeds.
- [x] 1.2 Create `tsconfig.base.json`, `tsconfig.build.json`, `tsconfig.check.json`, `.oxlintrc.json`, and `bunfig.toml` configured for strict TS 7.0.2 (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `rewriteRelativeImportExtensions`, explicit `types`) and type-aware linting; verify `tsc --showConfig` parses cleanly.
- [x] 1.3 Update root [package.json](file:///e:/arash/dev/projects/antigravity-script-menu/package.json), [turbo.json](file:///e:/arash/dev/projects/antigravity-script-menu/turbo.json), and [.gitignore](file:///e:/arash/dev/projects/antigravity-script-menu/.gitignore) so `pnpm run build` compiles exclusively into single root `dist/`, `pnpm run lint` runs `tsc -b tsconfig.check.json --noEmit && oxlint --type-aware`, `pnpm test` runs `bun test`, and `pnpm run setup:agent` / `release` execute via `bun`; verify `turbo run` task graph resolves without errors.

## 2. Migrate `packages/shared` (5 files)

- [x] 2.1 Convert `packages/shared/src/browser.js`, `config.js`, and `index.js` to strict `.ts` modules with exported domain types (`ScriptStatus`, `ScriptPolicy`, `EffectiveProjectConfig`, `DaemonManifest`, etc.), updating `getBundledSchemaPath` and `ensureStagedLaunchers` (`dist/index.js`, `dist/bin/scriptdeck.js`) and adding `packages/shared/tsconfig.json` and `tsconfig.browser.json`; verify `tsc -p packages/shared/tsconfig.browser.json --noEmit` isolates DOM/browser types cleanly.
- [x] 2.2 Update [packages/shared/package.json](file:///e:/arash/dev/projects/antigravity-script-menu/packages/shared/package.json) `exports` (`"browser"`, `"bun"`, `"types"`, `"default"` pointing to `../../dist/packages/shared/*.js`), convert `packages/shared/tests/{config,shared}.test.js` to `bun:test` `.test.ts` suites, and delete the legacy `.js` files; verify `bun test packages/shared/tests` and `tsc -b packages/shared` pass.

## 3. Migrate `packages/scriptdeck-npm` (3 files)

- [x] 3.1 Convert `packages/scriptdeck-npm/bin/scriptdeck.js` and `src/index.js` to strict `.ts`, preserving zero runtime dependencies and Node `>= 18` compatibility, and add `packages/scriptdeck-npm/tsconfig.json` emitting to `../../dist/packages/scriptdeck-npm` plus package staging metadata for `dist/packages/scriptdeck-npm`; verify `tsc -b packages/scriptdeck-npm` emits runnable JS into `dist/packages/scriptdeck-npm/`.
- [x] 3.2 Convert `packages/scriptdeck-npm/tests/wrapper.test.js` to `bun:test` `.test.ts`, remove legacy `.js` files, update `packages/scriptdeck-npm/package.json` scripts (`test` -> `bun test`, `lint` -> typecheck/oxlint), and verify `bun test packages/scriptdeck-npm/tests` plus `node dist/packages/scriptdeck-npm/bin/scriptdeck.js` sanity checks pass.

## 4. Migrate `apps/core` & Dual PTY Backend (30 files)

- [x] 4.1 Implement `apps/core/src/pty-backend.ts` providing a unified PTY handle backed by `Bun.Terminal` (`Bun.spawn({ terminal })`) under Bun and `node-pty` under Node.js, and convert `apps/core/src/process-manager.js` to `process-manager.ts`; verify `bun test apps/core/tests/process-manager.test.ts` (and `node` smoke execution of compiled output) pass PTY spawn, resize, stdin, and exit assertions.
- [x] 4.2 Convert remaining `apps/core/src/` modules (`index.ts`, `server.ts`, `bridge-server.ts`, `cdp-bridge.ts`, `daemon-lifecycle.ts`, `favorites-store.ts`, `notification-service.ts`, `package-watcher.ts`, `pm-detector.ts`, `project-resolver.ts`, `updater.ts`, `discovery/registry.ts`, `discovery/providers/{node,cargo,python}-provider.ts`) to strict `.ts`, updating `resolveUiBundlePath` for `dist/apps/antigravity/ui-bundle.js` and `updater.ts` for staged `dist/` paths; verify `tsc -p apps/core/tsconfig.json --noEmit` passes.
- [x] 4.3 Add `apps/core/tsconfig.json` emitting to `../../dist/apps/core`, update [apps/core/package.json](file:///e:/arash/dev/projects/antigravity-script-menu/apps/core/package.json) (`main`, `start`, `dev`, `build`, `test`), convert all 13 test files and 3 fixtures (`apps/core/tests/fixtures/{echo,prompt,sleep}.ts`) to `bun:test`, isolate `e2e.test.ts` onto a temporary fixture project instead of `apps/core`'s `build` script, and remove legacy `.js` files; verify `bun test apps/core/tests` passes 100%.

## 5. Migrate `apps/cli` (14 files)

- [x] 5.1 Convert `apps/cli/bin/scriptdeck.js` and `apps/cli/src/{agent-catalog,agent-rules,cli,daemon-client,formatter,mcp-server,tui}.js` to strict `.ts`, updating `resolveCoreEntry`, `loadCoreUpdater`, and `loadRootScript` to resolve `.ts` via Bun in dev mode and compiled `dist/` `.js` in staged production mode, and add `apps/cli/tsconfig.json` emitting to `../../dist/apps/cli`; verify `tsc -p apps/cli/tsconfig.json --noEmit` passes.
- [x] 5.2 Update [apps/cli/package.json](file:///e:/arash/dev/projects/antigravity-script-menu/apps/cli/package.json), convert all 6 `apps/cli/tests/*.test.js` files to `bun:test` `.test.ts` (covering both `dev` Bun `.ts` paths and `staged` Node `dist/` paths, plus explicit timeouts where needed), remove legacy `.js` files, and verify `bun test apps/cli/tests` passes 100%.

## 6. Migrate `apps/antigravity` Browser UI & Sidecar (20 files)

- [x] 6.1 Convert all 12 files in `apps/antigravity/src/injector/*.js` and `apps/antigravity/sidecars/runner/main.mjs` to strict `.ts`/`.mts` with typed `window` globals (`__AGY_SCRIPTS_*`, `__SCRIPTDECK_*`, `__APP_CONFIG__`) and browser-only `tsconfig.json` (`customConditions: ["browser"]`, `types: []`); verify `tsc -p apps/antigravity/tsconfig.json --noEmit` passes with zero Node type leakage.
- [x] 6.2 Update [apps/antigravity/package.json](file:///e:/arash/dev/projects/antigravity-script-menu/apps/antigravity/package.json) (`build` bundling `src/injector/index.ts` -> `../../dist/apps/antigravity/ui-bundle.js`, `dev` watch mode, `test` via `bun test`), convert all 7 `apps/antigravity/tests/*.test.js` files to `bun:test` `.test.ts`, remove legacy `.js`/`.mjs` files, and verify `bun test apps/antigravity/tests` and bundle build succeed.

## 7. Migrate `scripts/` Operational Tooling & Packager (9 files)

- [x] 7.1 Convert `scripts/{generate-manifest,install-plugin,package-release,release,setup-agent,uninstall-plugin}.js` and `scripts/capture-screenshots.mjs` to strict `.ts`/`.mts` with `scripts/tsconfig.json` emitting to `../dist/scripts`, updating `package-release.ts` to build root `dist/`, copy compiled `core`/`cli`/`shared`/`ui-bundle.js`, place compiled `setup-agent.js` and `uninstall-plugin.js` at `stageDir/scripts/` inside the release archive, stage `dist/packages/scriptdeck-npm`, and run out-of-repo smoke checks with `node`.
- [x] 7.2 Convert `scripts/tests/{install-scripts,release}.test.js` to `bun:test` `.test.ts` (including assertions for single-root `dist/` staging and `dist/packages/scriptdeck-npm`), remove legacy `.js`/`.mjs` scripts, and verify `bun test scripts/tests` passes 100%.

## 8. CI/CD Workflows & Documentation

- [x] 8.1 Update [.github/workflows/ci.yml](file:///e:/arash/dev/projects/antigravity-script-menu/.github/workflows/ci.yml) and [.github/workflows/release.yml](file:///e:/arash/dev/projects/antigravity-script-menu/.github/workflows/release.yml) to execute `pnpm run lint`, `pnpm test` (`bun test` directly on `.ts` without pre-build), `pnpm run build` (single root `dist/`), `bun run scripts/package-release.ts`, and `npm publish ./dist/packages/scriptdeck-npm --access public --provenance`; verify YAML workflow syntax and step paths match the repo layout.
- [x] 8.2 Update [README.md](file:///e:/arash/dev/projects/antigravity-script-menu/README.md) and [docs/RELEASING.md](file:///e:/arash/dev/projects/antigravity-script-menu/docs/RELEASING.md) to reflect TypeScript `7.0.2`, Bun dev/test execution, `pnpm run lint` / `pnpm run build`, and single-root `dist/` output, and verify documented commands match root scripts.

## 9. Final Cross-Package Verification

- [x] 9.1 Clean `dist/` completely, then verify `pnpm run lint` (`tsc -b tsconfig.check.json --noEmit && oxlint --type-aware`) and `pnpm test` (`bun test` across all packages and `scripts/tests`) pass 100% with zero prior compilation.
- [x] 9.2 Run `pnpm run build` and `bun run scripts/package-release.ts` to verify all compiled JS, browser bundle, staged `dist/packages/scriptdeck-npm`, and release archive live exclusively inside gitignored `<repo>/dist/`, the out-of-repo `node` smoke test passes, and `git ls-files "*.js" "*.mjs"` shows zero leftover source JS files outside compiled `dist/` or static configs (`install.sh` / `install.ps1` inline `node -e` snippets).
