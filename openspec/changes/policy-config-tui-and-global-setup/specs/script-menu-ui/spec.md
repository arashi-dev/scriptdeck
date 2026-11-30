# Spec Delta

## ADDED Requirements

### Requirement: Disallowed script sorting and visual distinction
The Antigravity scripts popover and Command Deck SHALL sort disallowed scripts (`allowed: false`) after all allowed scripts (starred allowed, non-starred allowed, then disallowed), rendering disallowed items with muted visual styling and a distinct badge while still permitting manual human execution.

#### Scenario: Rendering disallowed scripts at the bottom with badge
- **WHEN** a project contains both allowed and disallowed scripts (including a starred disallowed script)
- **THEN** all allowed scripts appear first (favorites first), followed at the bottom by disallowed scripts rendered with muted styling and a `disallowed` badge

#### Scenario: Manually running a disallowed script from Antigravity UI
- **WHEN** the user clicks the run action on a disallowed script row in the popover or Command Deck
- **THEN** the UI dispatches an explicit manual operator run request and updates the row's status normally

### Requirement: Disabled project visual indicator
When a project's `.scriptdeck.yaml` sets `enabled: false`, the Antigravity scripts popover and Command Deck SHALL display a clear `Disabled in .scriptdeck.yaml` indicator badge/notice for that project while preserving manual inspection if needed.

#### Scenario: Viewing a disabled project in Antigravity popover
- **WHEN** the user opens the scripts popover for a project whose `.scriptdeck.yaml` has `enabled: false`
- **THEN** the popover header displays a `Disabled` status badge and informational notice explaining that ScriptDeck policy is disabled for AI/CLI automation
