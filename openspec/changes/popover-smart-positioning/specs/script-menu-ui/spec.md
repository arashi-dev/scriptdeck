# Spec Delta

## Purpose

Provides viewport-aware positioning, collision avoidance, and upward auto-flipping for the Antigravity script launcher popover.

## ADDED Requirements

### Requirement: Viewport collision detection and auto-flip
The scripts launcher popover SHALL automatically detect vertical viewport headroom and open upward above the trigger button when available space below the button is insufficient.

#### Scenario: Upward flip when bottom space is constrained
- **WHEN** the user opens the scripts menu for a project whose trigger button has less than 320px of available space below it and more headroom above
- **THEN** the popover renders above the trigger button with its bottom edge aligned above the trigger

#### Scenario: Downward placement when bottom space is sufficient
- **WHEN** the user opens the scripts menu for a project whose trigger button has 320px or more space below it
- **THEN** the popover renders below the trigger button with its top edge aligned below the trigger

### Requirement: Viewport height clamping and flex scrolling
The scripts launcher popover SHALL dynamically constrain its maximum height to the available vertical headroom in the chosen placement direction and allow the script list to scroll cleanly within that boundary.

#### Scenario: Popover height constrained in upward flip
- **WHEN** the popover opens upward in a constrained vertical viewport
- **THEN** its maximum height is clamped to available space above the button, ensuring the top edge never extends beyond the viewport boundary

#### Scenario: Popover height constrained in downward placement
- **WHEN** the popover opens downward with limited vertical space
- **THEN** its maximum height is clamped to available space below the button and the script items list enables vertical scrolling

### Requirement: Stable anchor position during content loading
The scripts launcher popover SHALL maintain its relative anchor alignment to the trigger button without layout shift or jump when transitioning from loading to displaying scripts.

#### Scenario: Upward growth from anchor during script loading
- **WHEN** the popover opens upward in the initial loading state and subsequently renders the loaded script items
- **THEN** the popover expands upward from the anchor button while keeping its bottom alignment fixed directly above the button
