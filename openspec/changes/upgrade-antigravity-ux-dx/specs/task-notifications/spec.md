# Spec Delta

## MODIFIED Requirements

### Requirement: Background completion notification
The system SHALL send a desktop notification branded as `ScriptDeck` when a script finishes naturally (`success` or `failed`) if the user is not actively viewing its logs, and SHALL suppress notifications when the script was intentionally stopped (`stopped`). Clicking the notification SHALL focus Antigravity and open the script's terminal session.

#### Scenario: Background script completion
- **WHEN** a script terminates naturally (`success` or `failed`) while marked as not actively viewed
- **THEN** a `ScriptDeck` desktop notification is displayed indicating the script name, exit status, and execution duration, and clicking it opens the script's integrated terminal logs

#### Scenario: Suppressing notification during active viewing
- **WHEN** a script terminates while the user is actively viewing its logs
- **THEN** the desktop notification is suppressed

#### Scenario: Suppressing notification on manual stop
- **WHEN** a user manually stops a running script resulting in status `stopped`
- **THEN** no completion toast notification is dispatched
