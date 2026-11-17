# Spec Delta: script-discovery

## Purpose

Automatically discovers scripts declared inside the workspace `package.json`, watches for real-time changes, and determines the target project package manager.

## ADDED Requirements

### Requirement: Workspace package.json discovery
The system SHALL locate and parse the root `package.json` file in the current active workspace directory.

#### Scenario: package.json exists in workspace root
- **WHEN** the sidecar starts or project workspace is loaded
- **THEN** it reads and parses the `scripts` object from the root `package.json`

#### Scenario: package.json missing
- **WHEN** no `package.json` exists in the workspace root
- **THEN** the system reports an empty script collection without crashing or throwing unhandled errors

### Requirement: Live file change monitoring
The system SHALL watch `package.json` for filesystem changes and automatically re-parse script entries.

#### Scenario: Script added or removed
- **WHEN** `package.json` is modified on disk
- **THEN** updated scripts are immediately reflected across the runner and user interface

### Requirement: Package manager resolution
The system SHALL resolve the preferred package manager using the `packageManager` field or workspace lockfiles.

#### Scenario: packageManager field declared
- **WHEN** `package.json` contains a `packageManager` property (e.g. `pnpm@9.1.0`)
- **THEN** the system selects the declared package manager binary

#### Scenario: Lockfile detection fallback
- **WHEN** no `packageManager` field is present
- **THEN** it detects `pnpm-lock.yaml` (pnpm), `yarn.lock` (yarn), `bun.lockb`/`bun.lock` (bun), or `package-lock.json` (npm), defaulting to `npm` if no lockfile is found
