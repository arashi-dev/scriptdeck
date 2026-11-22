# sidebar-scripts-trigger Specification

## Purpose
Provides a native hover-triggered scripts launcher icon button in the Antigravity project header row that matches native action button component styling and behavior.

## Requirements

### Requirement: Native Hover Button Placement and Visibility
The package scripts launcher button SHALL be mounted inside each project's native hover action container (`.absolute.right-1`) immediately preceding the `Project options` button, appearing only on hover or focus-within.

#### Scenario: Idle row hides button
- **WHEN** the user does not hover or focus on the project header row
- **THEN** the scripts trigger button is hidden along with the other native action buttons (`opacity-0`).

#### Scenario: Row hover reveals button
- **WHEN** the user hovers the cursor over a project header row or navigates focus into it
- **THEN** the scripts trigger button becomes visible immediately to the left of the `Project options` button.

### Requirement: Visual Icon and Component Styling
The trigger button SHALL render as a 24x24 icon-only button using the Google Material Symbol `terminal` icon (`>_`) without text, adhering to Antigravity's native button theme classes.

#### Scenario: Icon rendering
- **WHEN** the trigger button renders in the project action bar
- **THEN** it displays a 16x16 Google Material Symbol `terminal` SVG with `fill="currentColor"`, `viewBox="0 -960 960 960"`, and no text node.

#### Scenario: Tooltip and accessibility
- **WHEN** inspecting or hovering the trigger button
- **THEN** `title` and `aria-label` are set to `"Run package scripts"`.

#### Scenario: Native button styling
- **WHEN** the trigger button is mounted
- **THEN** it includes the `agy-button`, `agy-button-icon`, `h-6`, `w-6`, and `hover:bg-sidebar-secondary` classes with transparent idle background.

### Requirement: Header Clearance for Three Action Buttons
The project header button SHALL provide sufficient right padding to prevent project titles from overlapping the three action buttons (`[Scripts] [...] [+]`).

#### Scenario: Long project name truncation
- **WHEN** the scripts trigger button is mounted in a project row
- **THEN** the project header element receives `88px` right padding so overflowing labels truncate cleanly with ellipsis.

### Requirement: Popover Invocation and Alignment
Clicking the terminal icon button SHALL toggle the scripts popover anchored beneath the button without triggering project row navigation.

#### Scenario: Opening popover from action bar
- **WHEN** the user clicks the scripts trigger button
- **THEN** `click` event propagation to the project header button is stopped and the scripts popover displays anchored beneath the button.
