# Spec Delta: log-viewer

## Purpose

Provides dual-surface log inspection through an in-window slide-out drawer and a dedicated Auxiliary Pane sidecar web UI.

## ADDED Requirements

### Requirement: Slide-out log drawer
The system SHALL display an in-window slide-out drawer rendering streaming stdout and stderr logs when the user clicks the logs button.

#### Scenario: User opens logs for a script
- **WHEN** the user clicks the logs button next to a script in the menu
- **THEN** the slide-out drawer opens showing the historical and live streaming terminal output for that script

### Requirement: ANSI color formatting and auto-scroll
The system SHALL parse ANSI terminal escape sequences and automatically scroll to the newest output lines unless paused by user interaction.

#### Scenario: Script outputs colored compiler messages
- **WHEN** output contains ANSI escape sequences
- **THEN** the viewer renders formatted colored spans matching the terminal styling

#### Scenario: Auto-scroll control
- **WHEN** new logs arrive while auto-scroll is enabled
- **THEN** the view automatically scrolls to the bottom

### Requirement: Auxiliary Pane web UI view
The system SHALL expose an Auxiliary Pane web UI registered through the sidecar view entrypoint.

#### Scenario: User navigates to Script Logs in Aux Pane
- **WHEN** the user opens the Script Logs view in Antigravity's Auxiliary Pane
- **THEN** the system renders a persistent multi-script log viewer tab side-by-side with chat
