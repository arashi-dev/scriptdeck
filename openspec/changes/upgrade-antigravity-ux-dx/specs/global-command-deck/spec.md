# Spec Delta

## Purpose

Provides a workspace-wide cross-project status indicator in the Antigravity sidebar and a keyboard-accessible global Command Deck overlay for monitoring, controlling, and launching scripts across all workspace projects from one surface.

## ADDED Requirements

### Requirement: Sidebar cross-project status pill
The system SHALL render a compact ScriptDeck status pill in the Antigravity sidebar that aggregates active (`running`, `needs_interaction`) and `failed` script counts across all known workspace projects and updates live on daemon events.

#### Scenario: Active or failed tasks exist across projects
- **WHEN** one or more scripts across any project are `running`, `needs_interaction`, or `failed`
- **THEN** the sidebar status pill displays the aggregated attention counts with prioritized status colors reflecting errors, pending interactions, or active execution

#### Scenario: All projects are idle or finished
- **WHEN** zero scripts across all projects are `running`, `needs_interaction`, or `failed`
- **THEN** the sidebar status pill displays a subtle compact idle state without obstructing sidebar navigation

### Requirement: Global Command Deck launcher and keyboard shortcut
The system SHALL open or toggle a cross-project Command Deck overlay when the user clicks the sidebar status pill or presses `Ctrl+Shift+R` (or `Cmd+Shift+R` on macOS).

#### Scenario: Opening Command Deck via keyboard shortcut
- **WHEN** the user presses `Ctrl+Shift+R` inside Antigravity
- **THEN** the global Command Deck opens with focus placed directly in its search filter input

#### Scenario: Closing Command Deck with Escape or outside click
- **WHEN** the global Command Deck is open and the user presses `Escape` or clicks outside the overlay
- **THEN** the overlay closes cleanly without triggering underlying editor or sidebar actions

### Requirement: Cross-project task overview and fuzzy script search
The global Command Deck SHALL prioritize active and failed tasks across all projects at the top, support instant fuzzy filtering across project names and scripts, and provide keyboard and click actions to run, stop, restart, inspect terminal, reply to prompts, or dismiss failed statuses.

#### Scenario: Filtering scripts across multiple projects
- **WHEN** the user types a query in the Command Deck search box
- **THEN** matching scripts across all known workspace projects remain visible with their project label, status indicator, and action controls

#### Scenario: Stopping all running tasks globally
- **WHEN** the user activates the global "Stop All" control in the Command Deck
- **THEN** all currently running or interaction-awaiting scripts across all projects are terminated and status indicators update immediately
