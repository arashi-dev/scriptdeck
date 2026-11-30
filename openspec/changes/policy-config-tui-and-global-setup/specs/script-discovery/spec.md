# Spec Delta

## ADDED Requirements

### Requirement: Policy and config enrichment on discovery
Script discovery SHALL merge resolved configuration from `~/.scriptdeck/config.yaml`, enclosing workspace root `.scriptdeck.yaml`, and target `.scriptdeck.yaml` onto each discovered script, attaching `allowed`, `allowedSource`, `description`, and effective operational defaults alongside project `enabled` status.

#### Scenario: Enriching scripts with explicit and inherited policy
- **WHEN** a client requests scripts for a project with `.scriptdeck.yaml`
- **THEN** the response reports project `enabled`, `defaults`, and each script's `allowed` boolean, `allowedSource` (`explicit` or `default`), `description`, and effective execution defaults

## MODIFIED Requirements

### Requirement: Live file change monitoring
The system SHALL watch project manifest files, `.scriptdeck.yaml` / `.scriptdeck.yml`, and `~/.scriptdeck/config.yaml` for filesystem changes and automatically re-parse script entries and effective configuration.

#### Scenario: Script added or removed
- **WHEN** `package.json` is modified on disk
- **THEN** updated scripts are immediately reflected across the runner and user interface

#### Scenario: Project or global YAML config modified
- **WHEN** `.scriptdeck.yaml` or `~/.scriptdeck/config.yaml` is created, edited, or deleted
- **THEN** the daemon reloads effective script allowance and defaults immediately and broadcasts updated script metadata to connected clients
