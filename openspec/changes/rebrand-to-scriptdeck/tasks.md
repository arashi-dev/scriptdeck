# Tasks

## 1. Package Naming & Workspace Configuration

- [x] 1.1 Update root `package.json` name to `scriptdeck-monorepo` and verify syntax
- [x] 1.2 Update `packages/shared/package.json` name to `@scriptdeck/shared` and verify syntax
- [x] 1.3 Update `apps/core/package.json` name to `@scriptdeck/core` and update dependency to `@scriptdeck/shared: "workspace:*"`
- [x] 1.4 Update `apps/antigravity/package.json` name to `@scriptdeck/antigravity` and update dependency to `@scriptdeck/shared: "workspace:*"`
- [x] 1.5 Run `pnpm install` and verify workspace resolution and lockfile regeneration succeed without warnings

## 2. Manifest & Identifiers

- [x] 2.1 Update `apps/antigravity/plugin.json` name to `scriptdeck` and displayName to `ScriptDeck`
- [x] 2.2 Update daemon logging prefixes in `apps/core/src/index.js` to `[scriptdeck]`
- [x] 2.3 Update storage path in `apps/core/src/favorites-store.js` to `.scriptdeck` with fallback to `.antigravity-script-menu`
- [x] 2.4 Update installer scripts `scripts/install-plugin.js` and `scripts/uninstall-plugin.js` to target the `scriptdeck` directory

## 3. Verification & Documentation

- [x] 3.1 Run `pnpm build` via Turborepo and verify the browser UI bundle builds successfully
- [x] 3.2 Run `pnpm test` via Turborepo across all workspace packages and verify all tests pass
- [x] 3.3 Update `README.md` to document ScriptDeck and its workspace packages
