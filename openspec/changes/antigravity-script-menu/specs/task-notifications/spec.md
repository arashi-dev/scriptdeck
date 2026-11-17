# Spec Delta: task-notifications

## Purpose

Sends smart desktop completion notifications when long-running scripts finish in the background outside active log viewing.

## ADDED Requirements

### Requirement: Active view awareness
The system SHALL track whether the user is actively viewing the logs of a specific running script.

#### Scenario: Script logs actively viewed in open drawer
- **WHEN** the log drawer is open with the specific script selected
- **THEN** the system marks that script as actively viewed

#### Scenario: Script logs not viewed
- **WHEN** the drawer is closed, a different script is selected, or the window is blurred
- **THEN** the system marks that script as not actively viewed

### Requirement: Background completion notification
The system SHALL send a desktop notification when a script finishes if the user is not actively viewing its logs.

#### Scenario: Background script completion
- **WHEN** a script terminates while marked as not actively viewed
- **THEN** a desktop notification is displayed indicating the script name, exit status, and execution duration

#### Scenario: Suppressing notification during active viewing
- **WHEN** a script terminates while the user is actively viewing its live log drawer
- **THEN** the desktop notification is suppressed
