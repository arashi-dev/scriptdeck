# Proposal

## Why

ScriptDeck currently consists of 81 plain ESM JavaScript (`.js`/`.mjs`) files across five workspace packages and root operational scripts with no static type checking and no-op `lint` stubs. Rewriting the entire codebase in strict TypeScript `7.0.2` (compiled by TypeScript's native Go `tsc` compiler) with type-aware linting eliminates dynamic shape/path bugs at compile time, while running TypeScript source directly via Bun in development and emitting compiled production JS solely into a single gitignored root `dist/` folder keeps developer workflows instant and preserves zero-dependency Node.js `>= 18` production installs.

## What Changes

- **Full TypeScript `7.0.2` Codebase Migration**: Convert all 81 `.js`/`.mjs` source, binary, sidecar, test, fixture, and operational script files across `packages/shared`, `packages/scriptdeck-npm`, `apps/core`, `apps/cli`, `apps/antigravity`, and `scripts/` to strict TypeScript (`.ts`/`.mts`) checked by `typescript@7.0.2` (`tsc -b` Go compiler).
- **Type-Aware Static Safety (`oxlint` + `oxlint-tsgolint`)**: Replace all no-op package `lint` stubs with real type-checking (`tsc -b --noEmit`) and TS-7-compatible type-aware linting powered by `oxlint` and `oxlint-tsgolint` (`typescript-go` backend).
- **Bun-Native Zero-Compile Dev & Test Execution**:
  - **BREAKING (dev/test runner)**: Development scripts (`dev`, `setup:agent`, `release`) and the test suite migrate from `node --test` (`node:test`) to Bun (`bun` / `bun test` with `bun:test`), resolving workspace packages directly to `.ts` source via conditional `"bun"` exports with zero pre-compilation.
  - Add a runtime-aware PTY backend in `apps/core` (`Bun.Terminal` via `Bun.spawn({ terminal })` under Bun; `node-pty` under Node.js) so PTY tests and dev daemons run natively under Bun on Windows, macOS, and Linux without ConPTY crashes while production builds retain Node.js `>= 18` compatibility.
  - Isolate `apps/core/tests/e2e.test.ts` onto a temporary fixture project instead of asserting output from `apps/core`'s own `build` script.
- **Single Root `dist/` Production Build & Packaging**:
  - Emit all production-compiled JavaScript, declarations, browser bundle (`dist/apps/antigravity/ui-bundle.js`), release archives (`dist/releases/`), and staged npm publish package (`dist/packages/scriptdeck-npm/`) into one gitignored root `dist/` directory—never per-package `dist/` or `dist-test/` directories.
  - Update `package-release`, `setup-agent`, `install-plugin`, `daemon-client`, `cli`, `updater`, and `ensureStagedLaunchers` to run `.ts` via Bun in `dev` checkout mode and compiled `.js` via Node.js `>= 18` in `staged` production mode, while preserving `scripts/setup-agent.js` in release archives for seamless self-updates from existing `v1.1.1` installations.
  - Update `.github/workflows/ci.yml` and `.github/workflows/release.yml` so CI verifies typechecking, linting, Bun tests, and production compilation, and releases publish the npm wrapper from `./dist/packages/scriptdeck-npm`.

## Capabilities

### New Capabilities

- `build-and-runtime`: Defines TypeScript `7.0.2` compilation and type-aware linting contracts, zero-build Bun development/test execution with dual PTY runtime adaptation (`Bun.Terminal` / `node-pty`), and single-root `dist/` production packaging and publishing behavior.

### Modified Capabilities

<!-- None of the 11 user-facing capabilities in openspec/specs/ change behavioral requirements. Note: unarchived build/release specs in `monorepo-migration` and `prepare-production-release` remain historically untouched; `build-and-runtime` establishes the new TypeScript 7.0.2 + single-root `dist/` + Bun dev/test contract. -->

## Impact

- **Packages & Apps**: `package.json`, `turbo.json`, new `tsconfig.base.json` / `tsconfig.json` project references, `packages/shared`, `packages/scriptdeck-npm`, `apps/core`, `apps/cli`, `apps/antigravity`, and `scripts/`.
- **Dependencies**: Add `typescript@^7.0.2`, `oxlint`, `oxlint-tsgolint`, `@types/node`, and `@types/ws` as workspace devDependencies (keeping `packages/scriptdeck-npm` runtime zero-dependency and `packages/shared` / `apps/core` / `apps/cli` production dependencies unchanged).
- **CI/CD & Installers**: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/package-release.ts`, `scripts/release.ts`, `scripts/setup-agent.ts`, `scripts/install-plugin.ts`, `scripts/uninstall-plugin.ts`. (`scripts/install.sh` and `scripts/install.ps1` remain compatible without breaking existing archive contracts.)
- **End-User Behavior**: Preserves all existing CLI, MCP, TUI, daemon IPC, Antigravity UI, self-update, and Node `>= 18` production runtime requirements.
