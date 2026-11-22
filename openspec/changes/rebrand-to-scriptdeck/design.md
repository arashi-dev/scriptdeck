# Design

## Context

The repository is structured as a pnpm workspace orchestrated by Turborepo:
- `packages/shared` (`@script-menu/shared`)
- `apps/core` (`core-script-menu`)
- `apps/antigravity` (`antigravity-plugin-script-menu`)
- Root workspace (`script-menu-monorepo`)

See `proposal.md` for motivation. This design covers the technical renaming across packages, plugin configuration, and workspace links while guaranteeing zero logic modifications.

## Goals / Non-Goals

**Goals:**
- Migrate package names to the `@scriptdeck` namespace (`@scriptdeck/shared`, `@scriptdeck/core`, `@scriptdeck/antigravity`).
- Update internal workspace dependency references in `package.json` files (`workspace:*`).
- Update the Antigravity plugin manifest (`apps/antigravity/plugin.json`) to register as `scriptdeck` with display name "ScriptDeck".
- Update logging prefixes and cache store paths to reflect ScriptDeck.
- Ensure all automated Turborepo pipeline tasks (`build`, `test`, `lint`) pass without errors.

**Non-Goals:**
- Implementing the CLI terminal binary (scoped for a follow-up feature change).
- Implementing the MCP server (scoped for a follow-up feature change).
- Modifying UI layouts, CDP injection mechanisms, or process management logic.

## Decisions

### Decision 1: Scoped Package Naming (`@scriptdeck/*`)
- **Choice**: Use the `@scriptdeck/` organization scope for all internal workspace packages:
  - `packages/shared` -> `@scriptdeck/shared`
  - `apps/core` -> `@scriptdeck/core`
  - `apps/antigravity` -> `@scriptdeck/antigravity`
  - Root -> `scriptdeck-monorepo`
- **Rationale**: Scoped packages provide clean grouping, prevent registry collisions, and make future publication of `@scriptdeck/cli` and `@scriptdeck/mcp` completely natural.
- **Alternatives Considered**: Unscoped packages (e.g. `scriptdeck-core`). Rejected because `@scriptdeck/*` is much cleaner for multi-package monorepos.

### Decision 2: Cache Store Compatibility
- **Choice**: In `apps/core/src/favorites-store.js`, update the default configuration directory from `.antigravity-script-menu` to `.scriptdeck`, with a fallback check to migrate or read from the legacy `.antigravity-script-menu` folder if it exists.
- **Rationale**: Prevents users from losing their saved script favorites when the daemon starts under the new brand.
- **Alternatives Considered**: Clean slate (ignoring legacy path). Rejected because preserving user settings is smoother.

### Decision 3: Plugin Installation Directory
- **Choice**: In `scripts/install-plugin.js` and `scripts/uninstall-plugin.js`, target `<plugins_dir>/scriptdeck` instead of `<plugins_dir>/antigravity-script-menu`.
- **Rationale**: Aligns local plugin installation with the `name` field in `plugin.json`.

## Risks / Trade-offs

- **[Risk] Workspace dependency resolution desynchronization**: Updating package names in `package.json` without updating the dependency references will break `pnpm install`.
  - *Mitigation*: Update both package definitions and `workspace:*` dependency declarations simultaneously, then run `pnpm install` to regenerate `pnpm-lock.yaml`.
- **[Risk] Test failures from string assertions**: Tests expecting specific log prefixes (`[antigravity-script-menu]`) or package identifiers may fail.
  - *Mitigation*: Inspect and update test fixtures or assertions in `apps/core/tests` and `apps/antigravity/tests`, then run `pnpm test`.

## Migration Plan

1. Edit package names in:
   - `package.json` (root)
   - `packages/shared/package.json`
   - `apps/core/package.json`
   - `apps/antigravity/package.json`
2. Update `plugin.json` in `apps/antigravity/plugin.json`.
3. Update log prefixes in `apps/core/src/index.js` and storage directory in `apps/core/src/favorites-store.js`.
4. Update installer scripts (`scripts/install-plugin.js`, `scripts/uninstall-plugin.js`).
5. Run `pnpm install` to update workspace symlinks and `pnpm-lock.yaml`.
6. Run `pnpm build` and `pnpm test` to verify clean build and passing test suites.
