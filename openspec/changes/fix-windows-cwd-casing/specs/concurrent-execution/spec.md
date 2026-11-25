# Spec Delta

## ADDED Requirements

### Requirement: Canonical working directory execution
The system SHALL launch every script process with an OS-canonical filesystem working directory (`cwd`), ensuring Windows drive letters use canonical uppercase form and directory segments match on-disk casing even when the project path originated from lowercase IDE metadata or caller arguments.

#### Scenario: Project registered with lowercase Windows drive letter or path
- **WHEN** a user or agent executes a script for a project whose configured URI or directory argument uses a lowercase Windows drive letter or mismatched directory casing
- **THEN** the spawned script process executes with the canonical on-disk working directory (such as `E:\...`)

#### Scenario: Direct execution without project parameter
- **WHEN** a script executes using the daemon default workspace directory on Windows and `WORKSPACE_ROOT` or inherited `cwd` has non-canonical casing
- **THEN** the spawned script process executes with the canonical on-disk working directory

### Requirement: Case-insensitive project alias tracking
The system SHALL correlate active, completed, and failed script states across project labels, canonical paths, non-canonical Windows path casing variants, and `file://` URIs without spawning duplicate processes.

#### Scenario: Running and querying across path casing variants
- **WHEN** a script is launched via a project label or canonical path and subsequently queried or stopped using a lowercase Windows path or `file://` URI
- **THEN** the system resolves both requests to the same tracked script process and status
