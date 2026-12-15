## MODIFIED Requirements

### Requirement: Live file change monitoring
The system SHALL watch workspace manifest, lockfile, and configuration files across supported ecosystems for filesystem changes and automatically broadcast updates.

#### Scenario: Script added or removed
- **WHEN** `package.json`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `setup.py`, `manage.py`, `.cargo/config.toml`, `.cargo/config`, or a supported lockfile is modified on disk
- **THEN** updated scripts or package manager metadata are immediately reflected across the runner and subscribed UI clients

#### Scenario: Project or global configuration modified
- **WHEN** a project `.scriptdeck.yaml` / `.scriptdeck.yml` or global `~/.scriptdeck/config.yaml` is modified on disk
- **THEN** a `config_changed` update is broadcast so subscribed UI clients refresh effective script policies and enabled status

## ADDED Requirements

### Requirement: Watcher error recovery and lazy directory watching
The file watcher subsystem SHALL recover from filesystem watcher errors and attach watchers lazily when initially absent directories are created later.

#### Scenario: Errored watcher recovers automatically
- **WHEN** a directory watcher emits an error or closes unexpectedly due to transient OS or directory replacement events
- **THEN** the watcher subsystem re-attaches watching for that directory without permanently dropping change events

#### Scenario: Global or Cargo config directory created after daemon startup
- **WHEN** `~/.scriptdeck` or a project `.cargo` directory does not exist at daemon startup and is created later
- **THEN** changes to `config.yaml`, `config.yml`, or `.cargo/config(.toml)` are still detected and broadcast without restarting the daemon

### Requirement: Enclosing workspace configuration monitoring
When a project inherits configuration from an enclosing monorepo or workspace root `.scriptdeck.yaml` / `.scriptdeck.yml`, changes to that root configuration SHALL propagate to subscribed clients.

#### Scenario: Root workspace policy updated
- **WHEN** an enclosing monorepo root `.scriptdeck.yaml` is modified while a nested project menu is open
- **THEN** the daemon broadcasts `config_changed` and the nested project's effective script policies update in real time

### Requirement: Antigravity project registry synchronization
The daemon SHALL monitor Antigravity's workspace project registry so newly opened, added, or renamed projects are discovered, watched, and broadcast to subscribed clients.

#### Scenario: New project registered in Antigravity
- **WHEN** `~/.gemini/projects.json` or `~/.gemini/config/projects/*.json` is added or updated while the daemon is running
- **THEN** the daemon refreshes its project resolver, starts watching the newly registered project directory, and broadcasts a `projects_changed` event
