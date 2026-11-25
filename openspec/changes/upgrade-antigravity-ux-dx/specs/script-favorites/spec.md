# Spec Delta

## MODIFIED Requirements

### Requirement: Seamless top-sorting of favorites
The system SHALL display all favorited scripts at the top of the popover list in alphanumeric order without intermediate section headers, followed by non-favorited scripts partitioned by execution status so that all non-idle scripts appear first in alphanumeric order and `idle` scripts appear last in alphanumeric order.

#### Scenario: Scripts list containing favorites
- **WHEN** the popover renders a list with favorited scripts (`dev`, `build`), non-favorited non-idle scripts (`test` running, `lint` failed, `check` success), and non-favorited `idle` scripts (`clean`, `format`)
- **THEN** favorited scripts appear first in alphanumeric order (`build`, `dev`), followed by non-favorited non-idle scripts in alphanumeric order (`check`, `lint`, `test`), followed by non-favorited `idle` scripts in alphanumeric order (`clean`, `format`)

#### Scenario: Scripts list with no favorites
- **WHEN** no scripts in the project are favorited
- **THEN** all non-idle scripts appear first in alphanumeric order, followed by all `idle` scripts in alphanumeric order

#### Scenario: Non-favorited script transitions from idle to running or failed
- **WHEN** a non-favorited `idle` script starts running or finishes in a non-idle state (`running`, `needs_interaction`, `failed`, `success`, or `stopped`)
- **THEN** it moves into the non-idle alphanumeric group above `idle` scripts on render
