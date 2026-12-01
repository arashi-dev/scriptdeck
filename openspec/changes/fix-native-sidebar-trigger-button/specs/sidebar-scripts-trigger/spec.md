# Spec Delta

## MODIFIED Requirements

### Requirement: Native Hover Button Placement and Visibility
The package scripts launcher button SHALL be mounted inside each project's native hover action container (`.absolute.right-1`) immediately preceding the `Project options` button, appearing only on hover or focus-within. The injector SHALL NOT mount the button inside `[data-testid="project-header"]` if `.absolute.right-1` is unavailable, and SHALL remove duplicate or misplaced trigger buttons outside `.absolute.right-1`.

#### Scenario: Idle row hides button
- **WHEN** the user does not hover or focus on the project header row
- **THEN** the scripts trigger button is hidden along with the other native action buttons (`opacity-0`).

#### Scenario: Row hover reveals button
- **WHEN** the user hovers the cursor over a project header row or navigates focus into it
- **THEN** the scripts trigger button becomes visible immediately to the left of the `Project options` button.

#### Scenario: Action container absent on partial render
- **WHEN** a project header row renders without an `.absolute.right-1` hover action container
- **THEN** the injector skips mounting for that row rather than appending a trigger button inside `[data-testid="project-header"]`.

#### Scenario: Misplaced or duplicate trigger cleanup
- **WHEN** a project row contains multiple trigger buttons or a trigger button located outside `.absolute.right-1`
- **THEN** the injector removes the duplicate or misplaced trigger nodes and ensures a single trigger button sits as the first child of `.absolute.right-1`.

### Requirement: Visual Icon and Component Styling
The trigger button SHALL render as a clean `type="button"` 24x24 icon-only button using the Google Material Symbol `terminal` icon (`>_`) without text, mirroring Antigravity's native `.agy-button.agy-button-icon` sibling component classes when present or falling back to native Antigravity icon-button classes.

#### Scenario: Icon rendering
- **WHEN** the trigger button renders in the project action bar
- **THEN** it displays a 16x16 Google Material Symbol `terminal` SVG with `fill="currentColor"`, `viewBox="0 -960 960 960"`, no inline dimension reduction, and no text node.

#### Scenario: Tooltip and accessibility
- **WHEN** inspecting or hovering the trigger button for a project
- **THEN** `title` and `aria-label` are set to `"Run <project> scripts"` (or `"Run package scripts"` when no project label is present), with `tabindex="0"` and `data-no-drag=""`.

#### Scenario: Native button styling
- **WHEN** the trigger button is mounted into `.absolute.right-1` alongside a native `.agy-button.agy-button-icon` sibling
- **THEN** it mirrors the sibling's `agy-button`, `agy-button-icon`, `h-6`, `w-6`, and `hover:bg-sidebar-secondary` classes plus `agy-scripts-trigger-btn` with transparent idle background while excluding sibling React/menu state attributes (`id`, `aria-haspopup`, `aria-expanded`, `data-tooltip-id`).

#### Scenario: Native button fallback styling without native sibling
- **WHEN** the trigger button is mounted into `.absolute.right-1` in an environment without an `.agy-button.agy-button-icon` sibling
- **THEN** it includes the fallback `agy-button`, `agy-button-icon`, `h-6`, `w-6`, `rounded-md`, `hover:bg-sidebar-secondary`, and `agy-scripts-trigger-btn` classes with transparent idle background.
