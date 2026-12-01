# Spec Delta

## Purpose

Defines the TypeScript 7.0.2 compiler and type-aware linting pipeline, Bun-native zero-compile development and test execution with cross-runtime PTY support, and single-root `dist/` production packaging and publishing behavior for ScriptDeck.

## ADDED Requirements

### Requirement: Strict TypeScript 7.0.2 typechecking and type-aware linting
The workspace SHALL enforce strict static type checking via TypeScript `7.0.2` (`tsc`) and type-aware static linting across all source, binary, operational script, and test files, failing verification on any type error or lint violation.

#### Scenario: Running workspace lint and type verification
- **WHEN** a developer or CI runs `pnpm run lint`
- **THEN** the workspace executes type checking across all packages, root scripts, and test suites using TypeScript `7.0.2` (`tsc -b --noEmit`) without emitting artifacts, and executes type-aware linting (`oxlint` with `oxlint-tsgolint`)
- **AND** exits non-zero if any type error, browser/Node environment boundary leak, or lint rule violation is present

#### Scenario: Isolating browser and Node type environments
- **WHEN** `apps/antigravity` browser UI injector modules or `packages/shared` browser utilities are type-checked
- **THEN** the type checker resolves browser-safe exports (`browser` condition) and browser DOM libraries without exposing Node.js built-in globals or Node-only shared exports

### Requirement: Zero-compile development and Bun-native test execution
Development workflows and the full automated test suite SHALL execute TypeScript source files directly on demand via Bun without requiring a prior TypeScript compilation step.

#### Scenario: Running tests directly on TypeScript source with Bun
- **WHEN** a developer or CI runs `pnpm test` on a clean checkout without a pre-built `dist/` directory
- **THEN** all package, client, CLI, and script test suites execute natively via `bun test` (`bun:test`) directly against `.ts` source files and workspace conditional `"bun"` exports
- **AND** every test suite completes without pre-compiling `.ts` test files or generating `dist-test/` artifacts

#### Scenario: Running PTY-backed scripts under both Bun and Node runtimes
- **WHEN** ScriptDeck executes a PTY-enabled script
- **THEN** it uses Bun's native terminal PTY facility (`Bun.Terminal`) when running under Bun and uses `node-pty` when running under Node.js, providing equivalent data streaming, terminal resize, stdin forwarding, and exit reporting on Windows, macOS, and Linux

#### Scenario: Running workspace setup and dev commands from source
- **WHEN** a contributor runs `pnpm run dev`, `pnpm run setup:agent`, or `pnpm run release` from a local checkout
- **THEN** workspace tools and generated `dev`-mode Antigravity sidecar/MCP configurations execute TypeScript entrypoints directly via Bun while preserving production Node.js execution for staged releases

### Requirement: Single gitignored root `dist/` production build output
Production compilation SHALL write all compiled JavaScript, declarations, browser bundles, staged npm packages, and release archives exclusively inside a single gitignored root `dist/` directory, leaving source package directories free of compiled `.js` output.

#### Scenario: Building production artifacts
- **WHEN** a developer or CI runs `pnpm run build`
- **THEN** TypeScript `7.0.2` (`tsc -b`) compiles runtime source across all packages and operational scripts into `<repo>/dist/` and Bun bundles the browser injector into `<repo>/dist/apps/antigravity/ui-bundle.js`
- **AND** no compiled `.js` files or `dist/` / `dist-test/` directories are created inside individual package directories or tracked by git

### Requirement: Node.js >= 18 production packaging, npm publishing, and self-update compatibility
Packaged release archives and the published `scriptdeck` npm package SHALL contain compiled JavaScript runnable on Node.js `>= 18` without requiring Bun, TypeScript, or build tools on target machines, while preserving upgrade compatibility for prior releases.

#### Scenario: Packaging and smoke-testing a self-contained platform release archive
- **WHEN** the release packager builds an archive for a target OS and architecture
- **THEN** it compiles production output into `<repo>/dist/`, stages compiled `core`, `cli`, `shared`, `ui-bundle.js`, `node-pty`, `ws`, and `yaml` into `dist/releases/scriptdeck-v<version>-<target>.(zip|tar.gz)`, places compiled `setup-agent.js` and `uninstall-plugin.js` at `scripts/setup-agent.js` and `scripts/uninstall-plugin.js` inside the archive for backward-compatible self-update and OS installer invocation, and passes an out-of-repo smoke check under `node`

#### Scenario: Publishing the thin npm bootstrapper from staged root `dist/`
- **WHEN** the release pipeline publishes the `scriptdeck` wrapper package to npm
- **THEN** it publishes the compiled package staged at `dist/packages/scriptdeck-npm` rather than raw TypeScript source, ensuring end users running `npx scriptdeck` only need Node.js `>= 18`

#### Scenario: CI validation across supported operating systems
- **WHEN** a pull request or push to `main` triggers CI on Ubuntu, macOS, or Windows
- **THEN** CI runs `pnpm run lint`, `pnpm test` (via Bun directly on `.ts` source), and `pnpm run build` (producing `<repo>/dist/`) and fails if any step reports errors
