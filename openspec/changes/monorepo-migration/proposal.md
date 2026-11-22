# Proposal

## Why

The Antigravity Script Menu plugin currently exists as a single monolithic package where background daemon services, in-renderer DOM injection scripts, auxiliary panel webviews, and installation scripts are tangled together. Furthermore, the repository contains dead code (`main.js`), temporary reverse-engineering artifacts (`scratch/`), obsolete manual test scripts, and an unbuilt 1,948-line duplicate file (`injector/ui-bundle.js`).

Migrating to a pnpm + Turborepo monorepo decouples the core script execution daemon from client-specific GUI plugins. This enables the core daemon to operate as a standalone service supporting multiple future GUI clients (`apps/*-plugin-script-menu` such as Antigravity, Claude, Codex) and AI agent interfaces (via MCP), while introducing an automated Bun build step for browser injection bundles and cleaning up legacy artifacts.

## What Changes

- **Monorepo Migration**: Convert repository to a pnpm workspace with Turborepo (`turbo.json` and `pnpm-workspace.yaml`).
- **Core Decoupling**: Extract backend services (process management, package watching, favorites store, HTTP REST/WS server, project resolver) into a standalone core daemon application at `apps/core` (package: `core-script-menu`).
- **Antigravity GUI Client Package**: Package the Antigravity plugin manifest, CDP injection bridge, and auxiliary pane UI into `apps/antigravity` (package: `antigravity-plugin-script-menu`).
- **Automated Injector Build**: Use Bun (`bun build`) to compile modular DOM injection source files into a single, optimized browser bundle (`dist/ui-bundle.js`), eliminating the manual `ui-bundle.js` duplication.
- **Shared Protocol Package**: Create `packages/shared` (`@script-menu/shared`) for shared constants, API routes, and WebSocket message types.
- **Repository Cleanup**:
  - Remove dead file `main.js` (unrelated decompiled Electron process).
  - Wipe temporary prototyping files in `scratch/`.
  - Prune obsolete manual CDP test scripts in `scripts/`, updating installation scripts (`install-plugin.js`, `uninstall-plugin.js`) for the monorepo layout.
  - Archive 11 completed OpenSpec changes and sync durable capabilities.
  - Remove legacy `package-lock.json` in favor of `pnpm-lock.yaml`.

## Capabilities

### New Capabilities
- `monorepo-workspace`: Manages multi-package workspaces with pnpm and Turborepo pipeline orchestration (`build`, `test`, `dev`, `clean`).
- `client-plugin-architecture`: Decouples the standalone script execution daemon from client-specific GUI plugins and defines the multi-client connectivity contract.

### Modified Capabilities
*(None; no existing durable specs in `openspec/specs/`)*

## Impact

- **Root Structure**: Reorganized into `apps/core`, `apps/antigravity`, and `packages/shared`.
- **Package Manager**: Switched from npm to pnpm; dependencies managed via `pnpm-workspace.yaml`.
- **Build System**: Turborepo manages workspace task dependencies; Bun bundles frontend injector artifacts.
- **Antigravity Plugin Integration**: `apps/antigravity` maintains the Antigravity plugin manifest and sidecar runner configuration pointing to the core daemon.
- **Breaking Changes**: Repository layout changes require running `pnpm install` and using Turborepo commands (`pnpm test` / `turbo test`).
