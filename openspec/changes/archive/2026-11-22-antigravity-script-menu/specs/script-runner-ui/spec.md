# Spec Delta: script-runner-ui

## Purpose

Injects the script menu trigger button into the Antigravity 2.0 sidebar next to the project header and provides an interactive dropdown launcher.

## ADDED Requirements

### Requirement: Sidebar trigger button injection
The system SHALL inject an action button next to the project's icon and label in the Antigravity 2.0 sidebar.

#### Scenario: Project header detected in DOM
- **WHEN** the Antigravity sidebar renders the `[data-testid="project-header"]` element
- **THEN** the system injects a styled script launcher button alongside the project icon and label

#### Scenario: DOM re-render or navigation
- **WHEN** the Antigravity UI re-renders or switches views and the button is detached
- **THEN** the system detects the removal and re-injects the button promptly

### Requirement: Scripts dropdown menu
The system SHALL display an interactive popover menu showing all discovered scripts when the trigger button is clicked.

#### Scenario: User opens scripts menu
- **WHEN** the user clicks the script launcher button
- **THEN** a menu opens displaying script names, command previews, run/stop toggles, status badges, and logs buttons

#### Scenario: Clicking outside menu
- **WHEN** the user clicks outside the popover menu or presses Escape
- **THEN** the popover menu closes cleanly
