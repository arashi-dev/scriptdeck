## ADDED Requirements

### Requirement: Windowless background daemon and updater spawning on Windows
On Windows, detached background daemon launches, self-update archive extraction, and update-swapper restarts SHALL execute without allocating visible console or terminal windows.

#### Scenario: Detached singleton daemon startup on Windows
- **WHEN** the CLI, MCP server, or sidecar bridge spawns the detached singleton daemon on Windows
- **THEN** the child process is spawned with hidden-window creation flags so no terminal window opens

#### Scenario: Self-update extraction and restart on Windows
- **WHEN** the updater or package bootstrapper extracts a release archive via PowerShell or spawns the detached update swapper and daemon on Windows
- **THEN** every child process is spawned with hidden-window creation flags

### Requirement: Windows toast identity setup and teardown
On Windows, setup SHALL register the per-user ScriptDeck notification application identity, and uninstall SHALL remove that registration without altering unrelated user registrations.

#### Scenario: Setup registers ScriptDeck notification identity
- **WHEN** ScriptDeck setup runs on Windows
- **THEN** it registers the per-user ScriptDeck notification application identity for desktop toast notifications

#### Scenario: Uninstall cleans up notification identity
- **WHEN** ScriptDeck uninstall runs on Windows
- **THEN** it removes only the ScriptDeck notification identity registration while leaving unrelated user registrations intact
