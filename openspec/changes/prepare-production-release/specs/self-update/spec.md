# Spec Delta

## Purpose

Provides single-source version reporting, rate-limit-free cached update discovery, non-intrusive CLI and Antigravity UI update notifications, and lock-safe single-click or single-command self-upgrades.

## ADDED Requirements

### Requirement: Authoritative runtime version and install-mode reporting
The CLI and core daemon SHALL derive the current version dynamically from packaged release metadata and report both `version` and `installMode` (`staged` or `dev`).

#### Scenario: Querying CLI version
- **WHEN** a user runs `scriptdeck --version` or `scriptdeck -v`
- **THEN** the CLI SHALL print the active runtime version read from package metadata rather than a hardcoded string

#### Scenario: Querying daemon health endpoint
- **WHEN** a client requests `GET /api/health` from the running daemon
- **THEN** the response SHALL include `status`, `port`, `uptime`, `version`, and `installMode` (`staged` or `dev`)

### Requirement: Cached update discovery without API rate limits
The daemon and CLI SHALL check for newer releases using the static `latest.json` release manifest with local TTL caching and fail silently when offline.

#### Scenario: Caching release metadata across checks
- **WHEN** the daemon or CLI checks for updates and `~/.scriptdeck/state/update-check.json` is fresher than the cache TTL
- **THEN** it SHALL reuse the cached version comparison without making a network request

#### Scenario: Refreshing expired update metadata
- **WHEN** the cached update state is missing or expired and network access succeeds
- **THEN** ScriptDeck SHALL fetch `latest.json` from the release CDN URL, compare semantic versions against the running version, and persist `latestVersion`, `checkedAt`, and release metadata

#### Scenario: Network error or offline environment
- **WHEN** the release manifest fetch fails or times out
- **THEN** ScriptDeck SHALL NOT fail user commands or block daemon startup and SHALL keep the UI and CLI fully functional

### Requirement: Antigravity UI update notification and one-click trigger
When a newer version is available, the Antigravity UI SHALL notify the user non-intrusively and provide a single-click update control with active-script protection.

#### Scenario: Displaying update indicator and banner
- **WHEN** the daemon reports an available version newer than the running version
- **THEN** the sidebar status pill SHALL display a subtle update indicator and the scripts popover and Command Deck SHALL show a banner displaying the target version and an Update action button

#### Scenario: One-click update when no scripts are running
- **WHEN** the user clicks the Update button while zero scripts are actively running or awaiting input
- **THEN** the UI SHALL immediately trigger the daemon upgrade flow, show upgrading progress feedback, and hot-reload into the new version upon daemon restart

#### Scenario: Guarding active scripts before restart
- **WHEN** the user clicks the Update button while one or more scripts are running or awaiting input
- **THEN** the UI SHALL display an inline confirmation warning stating how many active scripts will be stopped before proceeding with the upgrade

### Requirement: Non-intrusive CLI update notice and update command
The CLI SHALL notify interactive users when an update is cached and provide `scriptdeck update` as a single command to upgrade.

#### Scenario: Suppressing update notices in machine and MCP modes
- **WHEN** the user runs `scriptdeck mcp` or any CLI command with `--json`
- **THEN** ScriptDeck SHALL NOT print update notification banners to stdout or disrupt JSON-RPC or JSON output

#### Scenario: Showing interactive CLI update notice
- **WHEN** an interactive CLI command runs and cached state shows a newer version available
- **THEN** the CLI SHALL print a concise notice on stderr instructing the user to run `scriptdeck update`

#### Scenario: Running scriptdeck update
- **WHEN** a user runs `scriptdeck update` (or `scriptdeck upgrade`) on a staged installation
- **THEN** ScriptDeck SHALL download and SHA-256 verify the target platform archive into `~/.scriptdeck/versions/<new>`, re-sync Antigravity plugin/MCP/skill integrations, swap the active version, and restart the daemon if it was running

### Requirement: Lock-safe detached upgrade swap and dev-mode guard
Self-upgrades triggered from a running daemon or CLI SHALL swap versions cleanly without Windows file-lock failures and SHALL refuse to overwrite local developer source checkouts.

#### Scenario: Upgrading a running daemon on Windows and POSIX
- **WHEN** `POST /api/update` or `scriptdeck update` applies a new version while the core daemon is running
- **THEN** the new version SHALL be extracted and verified in a separate version directory before a detached helper stops the old daemon, switches the active pointer and sidecar target, and restarts the sidecar so the updated UI re-injects automatically

#### Scenario: Refusing self-overwrite in dev checkout mode
- **WHEN** an update trigger is invoked while running directly from a local git repository checkout (`installMode: "dev"`)
- **THEN** ScriptDeck SHALL NOT modify `~/.scriptdeck` or overwrite checkout source files and SHALL return clear guidance to pull and rebuild locally
