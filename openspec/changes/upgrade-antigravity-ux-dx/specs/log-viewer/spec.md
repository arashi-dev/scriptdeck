# Spec Delta

## MODIFIED Requirements

### Requirement: Integrated terminal script execution and attach
The system SHALL open Antigravity's native integrated terminal tab and automatically execute `scriptdeck attach <script>` when the user triggers terminal inspection for a `running` or `needs_interaction` script.

#### Scenario: User inspects running script logs
- **WHEN** the user clicks the debug/terminal icon button for a script whose status is `running` or `needs_interaction`
- **THEN** an integrated terminal tab is opened in Antigravity and `scriptdeck attach <script>` is executed to connect an interactive PTY session

## ADDED Requirements

### Requirement: Resilient terminal service discovery and failure feedback
The terminal launcher SHALL re-discover Antigravity's command and terminal services if cached service references are absent or stale, and SHALL display clear inline feedback with the fallback CLI command if terminal opening fails.

#### Scenario: Fallback feedback when integrated terminal service is unavailable
- **WHEN** the user clicks the terminal action and Antigravity's internal terminal service cannot be discovered or invoked
- **THEN** the UI surfaces a visible non-blocking error notice showing the `scriptdeck attach` or `scriptdeck logs` command for manual execution instead of failing silently

## REMOVED Requirements

### Requirement: Native side panel log tab integration
**Reason**: Stale `aux-pane.html` / sidecar auxiliary-pane web UI conflicted with Antigravity's native integrated terminal log workflow and lacked multi-project support.
**Migration**: Use the Terminal button in the ScriptDeck popover, hover status mini-deck, or global Command Deck to open `scriptdeck attach` / `scriptdeck logs` in Antigravity's native integrated terminal.

### Requirement: Multi-tab concurrent log inspection
**Reason**: Concurrent multi-script log inspection is natively handled by Antigravity's integrated terminal tab strip via per-script session tracking.
**Migration**: Open multiple scripts via their Terminal buttons; each script reuses or opens its own dedicated integrated terminal tab.
