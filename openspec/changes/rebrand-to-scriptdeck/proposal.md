# Proposal

## Why

The project is expanding beyond an Antigravity-specific UI menu into a universal task and process platform that will feature a standalone CLI and an MCP server for AI coding assistants. The legacy name `antigravity-script-menu` ties the project strictly to a single IDE and suggests a simple dropdown widget rather than a concurrent process supervisor. 

Rebranding the codebase to **ScriptDeck** (`@scriptdeck/*`) establishes a cohesive identity across all surfaces (daemon, terminal CLI, MCP server, and IDE plugins) with clean, verified package registry availability, while keeping all existing runtime logic and execution behaviors intact.

## What Changes

- **Monorepo Root**: Update monorepo package name in `package.json` to `scriptdeck-monorepo`.
- **Shared Package Namespace**: Rename `packages/shared` package from `@script-menu/shared` to `@scriptdeck/shared`.
- **Core Daemon Package**: Rename `apps/core` package from `core-script-menu` to `@scriptdeck/core`, updating its dependency from `@script-menu/shared` to `@scriptdeck/shared`.
- **Antigravity Plugin Package**: Rename `apps/antigravity` package from `antigravity-plugin-script-menu` to `@scriptdeck/antigravity`, updating its dependency from `@script-menu/shared` to `@scriptdeck/shared`.
- **Plugin Manifest**: Update `apps/antigravity/plugin.json` to set `name: "scriptdeck"` and `displayName: "ScriptDeck"`.
- **Daemon Logging & Identifiers**: Update console logging prefixes in `apps/core/src/index.js` from `[antigravity-script-menu]` to `[scriptdeck]`, and update cache path identifiers in `apps/core/src/favorites-store.js`.
- **Tooling & Scripts**: Update `scripts/install-plugin.js` and `scripts/uninstall-plugin.js` to target the `scriptdeck` plugin directory.
- **Documentation**: Update `README.md` to introduce ScriptDeck and reflect the new package naming.

## Capabilities

### New Capabilities
*(None; pure rebranding and namespace migration without requirement changes)*

### Modified Capabilities
*(None; pure rebranding and namespace migration without requirement changes)*

## Impact

- **Workspace Dependencies**: All internal workspace references will use `@scriptdeck/shared` instead of `@script-menu/shared`.
- **Lockfile & Links**: `pnpm-lock.yaml` will be updated to reflect the new package names across workspace packages.
- **Installed Plugin Directory**: Local Antigravity plugins directory (`~/.gemini/antigravity/plugins/`) will register the plugin as `scriptdeck`.
- **Zero Runtime Logic Changes**: No process management, event streaming, UI layout, or CDP bridge algorithms are modified.
