# Spec Delta

## ADDED Requirements

### Requirement: Canonical workspace directory resolution
The system SHALL resolve project workspace paths to their OS-canonical filesystem form on Windows (restoring uppercase drive letters and real on-disk directory casing) while preserving case-insensitive project lookup and deduplication.

#### Scenario: Resolving Antigravity project configuration with lowercase path or URI
- **WHEN** the project registry loads workspace entries containing lowercase Windows drive letters (such as `file:///e%3A/...`) or lowercased directory paths
- **THEN** the resolved project directory and API `dir` field reflect the canonical on-disk path while lookup by project label or alias remains case-insensitive

#### Scenario: Non-existent Windows path normalization
- **WHEN** the system normalizes a Windows path that does not currently exist on disk
- **THEN** it preserves the normalized path and uppercases the Windows drive letter

### Requirement: File URI project identifier support
The system SHALL accept valid `file://` URIs across Windows and POSIX hosts when resolving explicit project identifiers or discovering scripts.

#### Scenario: Querying scripts with a file URI project parameter
- **WHEN** a client requests scripts or project metadata with a `file://` URI pointing to an existing project directory
- **THEN** the system decodes the URI to a valid local path, resolves the canonical directory, and discovers that directory's scripts
