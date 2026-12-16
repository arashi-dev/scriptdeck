# Spec Delta

## Purpose

Defines reliable path resolution for CLI-dispatched setup and uninstall scripts and effective workspace or staged runtime roots across staged release archives, compiled monorepo builds, and TypeScript development execution.

## ADDED Requirements

### Requirement: Staged and monorepo CLI script dispatch
The CLI SHALL locate and execute bundled setup (`setup`, `setup-agent`) and uninstallation (`uninstall`) scripts across staged release archives, compiled monorepo builds, and uncompiled TypeScript development checkouts.

#### Scenario: Running setup from a staged release archive
- **WHEN** a user runs `scriptdeck setup` or `scriptdeck setup-agent` from a staged installation (`~/.scriptdeck/versions/<version>/apps/cli/dist/`)
- **THEN** the CLI resolves `<versionRoot>/scripts/setup-agent.js` four directory levels above compiled `apps/cli/dist/src/` and executes setup without raising a missing-script error

#### Scenario: Running uninstall from a staged release archive
- **WHEN** a user runs `scriptdeck uninstall` from a staged installation (`~/.scriptdeck/versions/<version>/apps/cli/dist/`)
- **THEN** the CLI resolves `<versionRoot>/scripts/uninstall-plugin.js` and completes uninstallation cleanly

#### Scenario: Running setup or uninstall from a compiled monorepo or TypeScript source checkout
- **WHEN** a contributor runs `setup`, `setup-agent`, or `uninstall` from `<repo>/dist/apps/cli/` under Node.js or from `<repo>/apps/cli/bin/scriptdeck.ts` under Bun
- **THEN** the CLI resolves `<repo>/dist/scripts/*.js` or `<repo>/scripts/*.ts` respectively without failing path discovery

### Requirement: Effective runtime root discovery in setup-agent
The setup script SHALL resolve the effective staged runtime root or repository checkout root regardless of whether it is invoked from source (`scripts/`), compiled monorepo output (`dist/scripts/`), or a staged release (`versions/<version>/scripts/`).

#### Scenario: Running compiled setup-agent from a built monorepo
- **WHEN** `setup-agent.js` is executed from `<repo>/dist/scripts/` (for example via `node dist/apps/cli/bin/scriptdeck.js setup` or an `npm link` binary) without an explicit `rootDir` override
- **THEN** it resolves the repository root `<repo>` rather than `<repo>/dist`, locating `apps/antigravity`, `apps/cli`, and `dist/apps/core` accurately

#### Scenario: Running staged setup-agent from an extracted release
- **WHEN** `setup-agent.js` is executed from `versions/<version>/scripts/` inside a staged installation
- **THEN** it resolves `versions/<version>` as the runtime root and keeps `mode` as `staged`

### Requirement: End-to-end staged CLI script resolution verification
Automated tests and release archive smoke checks SHALL verify unmocked script resolution through the CLI entrypoint before releasing.

#### Scenario: Verifying out-of-repo staged CLI setup and uninstall during release packaging
- **WHEN** the release packager runs its out-of-repo smoke check against an extracted release archive under Node.js
- **THEN** it executes the compiled CLI binary for both `setup` and `uninstall` against an isolated temporary home directory and fails the release build if either subcommand cannot locate its bundled script
