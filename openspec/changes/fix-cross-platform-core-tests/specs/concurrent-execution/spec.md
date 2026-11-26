# Spec Delta

## ADDED Requirements

### Requirement: Cross-platform canonical directory and alias resolution
The daemon SHALL resolve existing filesystem paths on case-insensitive or symlinked host platforms (`win32` and `darwin`) to their OS-canonical on-disk path (including real casing and resolved system symlinks such as `/var` to `/private/var`), SHALL normalize project path keys consistently using lowercase forward-slash separators across all platforms, and SHALL preserve manually registered project aliases across configuration rescans.

#### Scenario: Canonical cwd resolution on macOS and Windows
- **WHEN** a script executes inside a workspace path whose path includes a platform symlink (such as `/var/folders/...` on macOS) or non-canonical casing (on Windows or macOS)
- **THEN** the resolved working directory matches the spawned child process's canonical `process.cwd()`

#### Scenario: Cross-platform path key equivalence
- **WHEN** a project state is stored with forward slashes and subsequently queried with backslashes or differing casing (or vice versa) on Windows, macOS, or Linux
- **THEN** project status lookups normalize both inputs to the same lowercase forward-slash key and return the matching tracked state

#### Scenario: Alias preservation during fallback refresh on case-sensitive filesystems
- **WHEN** a project alias has been registered in memory and a lookup triggers a workspace configuration refresh on a case-sensitive filesystem
- **THEN** previously registered in-memory aliases for existing directories remain intact rather than being discarded
