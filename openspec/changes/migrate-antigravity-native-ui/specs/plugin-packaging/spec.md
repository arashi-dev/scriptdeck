# Plugin Packaging and Setup Hygiene Specification

## Purpose

Ensures ScriptDeck's Antigravity plugin bundles all declared assets, installs single-source rules and skills without duplicates across Antigravity search roots, and interacts safely with active Antigravity hub instances.

## ADDED Requirements

### Requirement: Complete Antigravity plugin asset staging
The release staging pipeline SHALL copy `assets/` (including `logo.svg`) alongside `plugin.json`, `rules/`, `skills/`, and compiled UI build artifacts into staged and installed Antigravity plugin bundles.

#### Scenario: Installed plugin includes declared logo asset
- **WHEN** `stageAntigravityPluginFiles` stages or `setup` installs `~/.gemini/config/plugins/scriptdeck/`
- **THEN** `assets/logo.svg` referenced by `plugin.json` exists inside the staged and installed plugin directory

### Requirement: Single-source skill and rule delivery for plugin-backed Antigravity
The agent catalog and setup pipeline SHALL rely on Antigravity's plugin directory for Antigravity skills and rules instead of writing duplicate standalone copies into `~/.gemini/skills/`, `~/.agents/skills/`, or `~/.gemini/GEMINI.md`, and SHALL detect Gemini CLI only when `~/.gemini/settings.json` exists.

#### Scenario: Antigravity-only setup avoids duplicate skills and rules
- **WHEN** Antigravity is selected during setup and `~/.gemini/settings.json` does not exist
- **THEN** setup installs skills and `rules/AGENTS.md` inside `~/.gemini/config/plugins/scriptdeck/`, does not write ScriptDeck skills to `~/.gemini/skills/` or `~/.agents/skills/`, and does not write a managed block to `~/.gemini/GEMINI.md`

#### Scenario: Stale duplicate skills and rules cleaned on setup
- **WHEN** setup installs or updates Antigravity while legacy duplicate ScriptDeck skills exist in `~/.gemini/skills/` or `~/.agents/skills/`, or a ScriptDeck rule block exists in `~/.gemini/GEMINI.md` without Gemini CLI selected
- **THEN** setup removes those duplicate files and rule blocks so each skill and rule appears once in Antigravity

### Requirement: Live-PID Antigravity hub notification filtering
The setup and uninstall workflows SHALL verify process liveness for each `hub_*.json` descriptor in `~/.gemini/antigravity/daemon/` before issuing `ManageSidecar` requests, and obsolete pre-2.0 installer scripts SHALL not write legacy `~/.gemini/antigravity/mcp_config.json` configs.

#### Scenario: Setup ignores dead Antigravity hub descriptors
- **WHEN** `~/.gemini/antigravity/daemon/` contains stale `hub_*.json` files for exited processes alongside running hub PIDs
- **THEN** setup sends `ManageSidecar` requests only to descriptors whose PID is alive and skips dead hub files without error
