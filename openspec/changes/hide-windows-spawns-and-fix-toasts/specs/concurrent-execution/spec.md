## ADDED Requirements

### Requirement: Headless PTY exit and process cleanup on Windows
On Windows, PTY-backed script completion and manual process termination SHALL clean up terminal and process-tree resources without spawning visible console or terminal windows.

#### Scenario: Natural PTY script completion on Windows
- **WHEN** a PTY-backed script exits on Windows
- **THEN** the system cleans up PTY handles without spawning an unhidden console-attachment helper process or leaving an error terminal window open

#### Scenario: Terminating a running script on Windows
- **WHEN** the system terminates a running script and its descendant process tree on Windows
- **THEN** all PTY cleanup and tree-termination processes execute with hidden-window process creation flags so no visible console window opens
