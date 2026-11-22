# Spec Delta

## Purpose

Provides unified multi-package workspace management, dependency isolation, and build orchestration across daemon, client plugins, and shared libraries using pnpm workspaces and Turborepo.

## ADDED Requirements

### Requirement: Workspace Package Management
The repository SHALL configure pnpm workspaces covering `apps/*` and `packages/*` to isolate package dependencies and resolve internal workspace links.

#### Scenario: Installing workspace dependencies
- **WHEN** developer runs `pnpm install` at the workspace root
- **THEN** pnpm resolves dependencies into a single lockfile and links internal workspace packages without duplicate node_modules.

### Requirement: Task Pipeline Orchestration
Turborepo SHALL coordinate task execution for `build`, `test`, `lint`, and `dev` across all workspace packages according to defined topological dependencies.

#### Scenario: Running build pipeline
- **WHEN** developer runs `pnpm run build` or `turbo run build`
- **THEN** Turborepo builds packages in dependency order, caching build artifacts in `dist/` folders.

#### Scenario: Running automated tests
- **WHEN** developer runs `pnpm test` or `turbo run test`
- **THEN** Turborepo executes unit and integration tests across all packages and outputs combined test status.

### Requirement: Automated Injector Bundling
The build pipeline SHALL compile modular UI source files in `apps/antigravity` into a standalone browser bundle using Bun.

#### Scenario: Compiling client injector
- **WHEN** the `build` task executes for the Antigravity client app
- **THEN** Bun bundles modular UI components into `apps/antigravity/dist/ui-bundle.js` with sourcemaps and browser target compatibility.
