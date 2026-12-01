# Design

## Context

See [proposal.md](./proposal.md) for motivation and affected packages. Currently, ScriptDeck comprises 81 ESM `.js`/`.mjs` files across `packages/shared`, `packages/scriptdeck-npm`, `apps/core`, `apps/cli`, `apps/antigravity`, and `scripts/`. All runtime entrypoints hardcode `.js`/`.mjs` paths across dev checkouts, staged `~/.scriptdeck/versions/<ver>/` installations, Antigravity sidecar/MCP registrations, OS installers (`install.sh` / `install.ps1`), and self-update hooks.

Empirical checks conducted on this repository with `typescript@7.0.2`, `bun@1.4.2`, and `node@v24.22.3` revealed four constraints shaping this design:
1. `typescript@7.0.2` runs the native Go compiler via `bin/tsc` (`tsc`), enforces stricter defaults (`strict: true`, `types: []`, `noUncheckedSideEffectImports: true`, removed `baseUrl` / `moduleResolution: "node"`), and does not export the legacy synchronous JS Compiler API required by traditional `typescript-eslint`.
2. Running the existing test suite under `bun test` immediately passed 124/124 non-core tests (with `--timeout 30000`), while `apps/core` PTY tests failed under Bun on Windows because `node-pty`'s ConPTY helper crashes under Bun (`AttachConsole failed`, exit `-1073741510`). Testing `Bun.spawn({ terminal })` directly on Windows confirmed `Bun.Terminal` supports interactive stdin, terminal resize, and clean exit codes natively.
3. End-user machines installing ScriptDeck via `install.sh`, `install.ps1`, or `npx scriptdeck` are only guaranteed Node.js `>= 18` (`node-pty` runtime), not Bun.
4. Existing `v1.1.1` installations running `scriptdeck update` expect `<stagedVersionDir>/scripts/setup-agent.js` inside newly downloaded release archives.

## Goals / Non-Goals

**Goals:**
- Convert all 81 `.js`/`.mjs` files across packages, apps, operational scripts, tests, and test fixtures to strict TypeScript checked by `typescript@7.0.2`.
- Keep development and `bun test` 100% zero-compile (executing `.ts` directly via Bun with native `Bun.Terminal` PTY support).
- Compile production JS exclusively into a single gitignored root `<repo>/dist/` directory, leaving source packages free of emitted `.js` artifacts.
- Preserve Node.js `>= 18` compatibility (`node-pty` runtime), existing OS installers, `v1.1.1` self-update compatibility, and zero runtime dependencies for `scriptdeck-npm`.
- Enforce real static safety in `pnpm run lint` using `tsc -b --noEmit` + `oxlint` (`oxlint-tsgolint`).

**Non-Goals:**
- Changing user-facing CLI flags, MCP tool schemas, REST/WebSocket protocol payloads, `.scriptdeck.yaml` schema, or Antigravity UI behavior.
- Dropping Node.js `>= 18` support for production installations or requiring end users to install Bun.
- Adding `dist/` compilation into `pnpm test` (`dev` tests run directly on `.ts` source).

## Decisions

### 1. Single Root `dist/` Emit Topology & TS `7.0.2` Project References

All compiled outputs emit into `<repo>/dist/` using TypeScript `7.0.2` (`tsc -b`) project references anchored by a root `tsconfig.base.json` and `tsconfig.build.json`:

```text
<repo>/
  tsconfig.base.json          # Strict TS 7.0.2 defaults + erasableSyntaxOnly + rewriteRelativeImportExtensions
  tsconfig.build.json         # Project references for production build -> <repo>/dist/
  tsconfig.check.json         # Includes all tests/*.test.ts for `tsc -b --noEmit`
  dist/                       # Single gitignored build & release root
    packages/shared/          # Compiled JS + .d.ts (browser.js, index.js, config.js)
    packages/scriptdeck-npm/  # Compiled bin/ + src/ + staged package.json + README.md for npm publish
    apps/core/                # Compiled daemon JS (index.js, server.js, ...)
    apps/cli/                 # Compiled bin/scriptdeck.js + src/*.js
    apps/antigravity/         # Bun browser bundle (ui-bundle.js) + sidecar entry
    scripts/                  # Compiled setup-agent.js, uninstall-plugin.js, package-release.js, ...
    releases/                 # Per-platform archives, latest.json, SHA256SUMS.txt, config.schema.json
```

* **Compiler options in `tsconfig.base.json`:**
  * `target: "es2022"`, `module: "nodenext"`, `moduleResolution: "nodenext"` (overridden to `"bundler"` + `"customConditions": ["browser"]` in `apps/antigravity` and `packages/shared/tsconfig.browser.json`).
  * `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `noImplicitReturns: true`, `noFallthroughCasesInSwitch: true`.
  * `verbatimModuleSyntax: true`, `isolatedModules: true`, `erasableSyntaxOnly: true`, `noUncheckedSideEffectImports: true`, `rewriteRelativeImportExtensions: true`.
  * Explicit `"types": ["node"]` in Node packages (and `["node", "bun"]` in `tsconfig.check.json` / `apps/core` for `Bun.Terminal` + `bun:test`), because TS 7 defaults `types` to `[]`.
* **Relative `.ts` imports everywhere in source:** With `rewriteRelativeImportExtensions: true`, source files import `./foo.ts` directly (understood natively by Bun in dev/test and rewritten by `tsc` to `./foo.js` inside `dist/`).
* **Alternative considered:** Per-package `dist/` and `dist-test/` directories. Rejected per user constraint requiring one single gitignored `dist/` directory and zero pre-compile step for dev/tests.

### 2. Conditional Package Exports & Dev vs Production Resolution

`@scriptdeck/shared` must resolve to `.ts` source in Bun dev/test, browser `.ts` in `bun build` and browser typechecking, and compiled `.js` in Node production:

```json
// packages/shared/package.json
"exports": {
  ".": {
    "browser": {
      "bun": "./src/browser.ts",
      "types": "./src/browser.ts",
      "default": "../../dist/packages/shared/browser.js"
    },
    "bun": "./src/index.ts",
    "types": "./src/index.ts",
    "default": "../../dist/packages/shared/index.js"
  },
  "./browser": {
    "browser": "./src/browser.ts",
    "bun": "./src/browser.ts",
    "types": "./src/browser.ts",
    "default": "../../dist/packages/shared/browser.js"
  }
}
```

* **Browser/Node boundary enforcement:** `packages/shared/tsconfig.browser.json` checks `src/browser.ts` with `lib: ["ESNext", "DOM"]` and `types: []` so Node built-ins can never sneak into the browser bundle; `apps/antigravity/tsconfig.json` uses `"customConditions": ["browser"]` so it only sees `browser.ts`.
* **Staged release resolution:** `scripts/package-release.ts` copies `dist/packages/shared/*` into `<stageDir>/node_modules/@scriptdeck/shared/dist/` and writes a clean runtime `package.json` pointing `"browser"` -> `./dist/browser.js` and `"default"` -> `./dist/index.js`.
* **`__dirname` depth resilience:** `getBundledSchemaPath` in `packages/shared/src/config.ts` and `resolveUiBundlePath` in `apps/core/src/index.ts` resolve both dev source depths (`packages/shared/src`, `apps/core/src`), root `dist/` depths (`dist/packages/shared`, `dist/apps/core`), and staged archive paths (`node_modules/@scriptdeck/shared/dist`).

### 3. Dual Runtime PTY Adapter (`Bun.Terminal` in Bun, `node-pty` in Node)

`apps/core/src/process-manager.ts` delegates PTY spawning to a small internal adapter (`apps/core/src/pty-backend.ts`) exporting a uniform handle (`pid`, `write`, `resize`, `kill`, `onData`, `onExit`):

* **Under Bun (`typeof Bun !== 'undefined' && typeof Bun.spawn === 'function'`):** Uses `Bun.spawn(cmd, { cwd, env, terminal: { cols, rows, name: 'xterm-256color', data, exit } })`, bridging `data(term, chunk)` and `proc.exited` cleanly to `ProcessManager` without loading `node-pty`'s V8/ConPTY C++ addon.
* **Under Node.js (production):** Dynamically imports `node-pty` as before (`useConpty: process.platform === 'win32'`).
* **Alternative considered:** Installing `bun-pty` or `tsx`. Rejected because `bun-pty` adds a Rust/FFI dependency when `Bun.Terminal` is already built into Bun `1.4.2`, and `tsx` violates the Bun-native dev/test workflow.

### 4. Dev vs Staged Entrypoint Resolution & Self-Update Continuity

* **Dev checkout mode (`getInstallMode() === 'dev'`):**
  * `apps/cli/bin/scriptdeck.ts`, `scripts/setup-agent.ts`, `scripts/install-plugin.ts`, and `apps/cli/src/daemon-client.ts` execute `.ts` entrypoints directly with `bun` (`process.execPath` when running under Bun, or `'bun'` when generating dev Antigravity `sidecar.json` / MCP configs).
  * `apps/antigravity/sidecars/runner/main.mts` imports `../../../core/src/index.ts` in dev and is updated in staged packaging (where `setup-agent.ts` points `sidecar.json` directly to `~/.scriptdeck/launch-core.mjs`).
  * `apps/core/src/index.ts` checks `dist/apps/antigravity/ui-bundle.js` (and `apps/antigravity/dist/ui-bundle.js` fallback) so running `pnpm dev` launches `bun build --watch` alongside the core daemon.
* **Staged production mode (`getInstallMode() === 'staged'`):**
  * `ensureStagedLaunchers` in `packages/shared/src/index.ts` points `launch-core.mjs` to `versions/<ver>/apps/core/dist/index.js` and `launch-cli.mjs` to `versions/<ver>/apps/cli/dist/bin/scriptdeck.js` under `node`.
  * `package-release.ts` copies compiled `dist/apps/core/*` -> `stageDir/apps/core/dist/*`, `dist/apps/cli/*` -> `stageDir/apps/cli/dist/*`, `dist/apps/antigravity/ui-bundle.js` -> `stageDir/apps/antigravity/dist/ui-bundle.js`, and **places compiled `dist/scripts/setup-agent.js` and `dist/scripts/uninstall-plugin.js` at `stageDir/scripts/setup-agent.js` and `stageDir/scripts/uninstall-plugin.js`**. Keeping that archive path unchanged guarantees existing `v1.1.1` installations running `scriptdeck update`, `install.sh`, `install.ps1`, and `npx scriptdeck` upgrade seamlessly.
* **npm wrapper staging (`dist/packages/scriptdeck-npm`):**
  * `build` runs a tiny stage script (inside `scripts/package-release.ts` or `packages/scriptdeck-npm` build step) that places `package.json` (pointing `"main": "./src/index.js"`, `"bin": { "scriptdeck": "bin/scriptdeck.js" }`, `"files": ["bin/", "src/"]`) and `README.md` alongside compiled `dist/packages/scriptdeck-npm/{bin,src}/*.js`.
  * `.github/workflows/release.yml` runs `npm publish ./dist/packages/scriptdeck-npm --access public --provenance`.

### 5. Bun-Native Test Migration & Test Isolation

* Migrate all 29 test files (`*.test.js` -> `*.test.ts`) and 3 fixtures (`apps/core/tests/fixtures/*.ts`) to `bun:test` (`describe`, `test`, `expect`, or `bun:test` + `node:assert`), replacing `test(name, async (t) => ...)` callbacks cleanly so Bun does not misinterpret `t` as a Jest `done` callback.
* Update `apps/core/tests/e2e.test.ts` to scaffold a temporary project directory with an echo `build` script rather than executing `apps/core`'s own `build` script and asserting `"Build completed"`.
* Update `apps/core/tests/process-manager.test.ts` and `server.test.ts` to run `.ts` fixtures via `process.execPath` (`bun` in dev/test) and keep `packages/scriptdeck-npm` / `package-release` smoke checks explicitly testing compiled `.js` output under `node`.
* Configure `bunfig.toml` (or per-test timeout options on long integration tests like `install-scripts.test.ts` and `cli.test.ts`) so Windows PowerShell archive checks and daemon-restart timeout tests do not hit Bun's 5s default ceiling.

### 6. Linting with `oxlint` + `oxlint-tsgolint`

* Install `oxlint` and `oxlint-tsgolint` at workspace root and configure `.oxlintrc.json` with type-aware rules enabled (`correctness`, `suspicious`, `typescript` categories including `no-floating-promises`, `no-misused-promises`, `await-thenable`).
* Define root `lint` as `tsc -b tsconfig.check.json --noEmit && oxlint --type-aware`, and remove all placeholder `node -e "console.log('Lint ... passed')"` scripts.
* **Alternative considered:** `eslint` + `typescript-eslint` with `@typescript/typescript6` side-by-side shim. Rejected to avoid maintaining dual TypeScript 6 + 7 compiler dependencies when `oxlint-tsgolint` integrates directly with TypeScript 7's Go checker.

## Risks / Trade-offs

- **[Risk] `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` noise across existing dynamic JS objects** → Migration converts module-by-module bottom-up (`shared` -> `core` -> `cli` -> `antigravity` -> `scripts`), introducing explicit domain interfaces (`ScriptInfo`, `ScriptPolicy`, `DaemonHealth`, `UpdateStatus`, `McpToolResult`) rather than `any` casts.
- **[Risk] `Bun.Terminal` behavioral subtle differences vs `node-pty` (ANSI/ConPTY line endings on Windows/macOS/Linux)** → Validate full `process-manager.test.ts`, `server.test.ts`, and `e2e.test.ts` across all three OS runners in GitHub Actions CI (`ubuntu-latest`, `macos-latest`, `windows-latest`), and keep `node-pty` tested during `package-release.ts` production smoke verification under `node`.
- **[Risk] Stale `node` vs `bun` path assumptions in external tests (`installer.test.ts`, `wrapper.test.ts`, `install-scripts.test.js`)** → Split explicit tests for `dev` mode (Bun `.ts` entrypoints) vs `staged` mode (Node `.js` `dist/` entrypoints and `launch-cli.mjs` / `launch-core.mjs`).
- **[Risk] `turbo.json` caching when all `tsc -b` outputs share `<repo>/dist/`** → Have root `pnpm run build` run `tsc -b tsconfig.build.json`, `bun build` for `apps/antigravity`, and npm staging cleanly (or scope Turbo `outputs` to `["../../dist/<pkg>/**"]` per workspace package), ensuring `turbo run build` stays cache-accurate.

## Migration Plan

1. Add root TypeScript `7.0.2`, `oxlint`, `oxlint-tsgolint`, `@types/node`, `@types/ws`, `@types/bun`, `tsconfig.base.json`, `tsconfig.build.json`, `tsconfig.check.json`, and `.oxlintrc.json`.
2. Migrate bottom-up in dependency order (`packages/shared` -> `packages/scriptdeck-npm` -> `apps/core` -> `apps/cli` -> `apps/antigravity` -> `scripts/`), updating package manifests, entrypoints, tests, and removing old `.js`/`.mjs` source files once their `.ts` replacements pass `bun test` and `tsc -b --noEmit`.
3. Update `scripts/package-release.ts`, `scripts/release.ts`, `.github/workflows/ci.yml`, and `.github/workflows/release.yml` for single-root `dist/` build, smoke verification under `node`, and npm publish from `./dist/packages/scriptdeck-npm`.
4. Verify full end-to-end suite: `pnpm run lint`, `pnpm test` (`bun test`), `pnpm run build`, and `bun run scripts/package-release.ts` smoke test under Node.
