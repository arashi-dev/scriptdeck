## ADDED Requirements

### Requirement: Invisible notification dispatch on Windows
On Windows, native desktop completion notifications SHALL be dispatched invisibly without opening or flashing visible console or terminal windows.

#### Scenario: Windows script completion spawns no visible console window
- **WHEN** a script completes on Windows while background completion notifications are enabled
- **THEN** the system dispatches the toast notification with hidden-window process execution flags so no PowerShell or Windows Terminal window opens or remains open

### Requirement: Valid Windows toast notifier identity
On Windows, the system SHALL ensure a registered desktop toast application identity before displaying completion notifications and fall back to a built-in system notifier identity if custom registration is unavailable.

#### Scenario: Registered ScriptDeck toast identity displays notification
- **WHEN** a script completes on Windows while background completion notifications are enabled
- **THEN** the system ensures the per-user ScriptDeck application identity is registered and displays the Windows toast notification without failing on an unregistered identifier

#### Scenario: Fallback when custom identity registration fails
- **WHEN** per-user application identity registration cannot be written or custom notifier creation fails on Windows
- **THEN** the system falls back to a built-in Windows notification identity so the completion toast still displays invisibly

### Requirement: Test-mode OS notification suppression
The system SHALL suppress live operating system toast process launches during automated test execution unless an explicit notification executor is injected.

#### Scenario: Suppressing live OS toasts during tests
- **WHEN** a script completes during automated test execution without an injected notification executor
- **THEN** the system evaluates notification eligibility without spawning an external OS notification process

#### Scenario: Using an injected executor in unit tests
- **WHEN** a test supplies an explicit notification executor
- **THEN** the system invokes that executor with hidden-window options so Windows toast command construction can be verified
