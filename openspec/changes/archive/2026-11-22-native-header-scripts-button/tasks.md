# Tasks

## 1. Trigger Button Refactoring & Mounting

- [x] 1.1 Update `injector/button-mount.js` to locate the native action container (`.absolute.right-1` inside `.group/header`), insert the trigger button as the first child before `Project options`, and adjust the project header's `paddingRight` to `88px`.
- [x] 1.2 Update the trigger button in `injector/button-mount.js` to render the 16x16 Google Material Symbol `terminal` SVG (`>_`) with `fill="currentColor"`, `title="Run package scripts"`, and native Antigravity button classes (`agy-button agy-button-icon h-6 w-6 ...`).
- [x] 1.3 Update `injector/ui-bundle.js` to implement the same mounting target, 16x16 terminal icon, native button classes, and header padding adjustment in its consolidated `mountTriggerButtons()` function.

## 2. Injected CSS & Popover Alignment

- [x] 2.1 Refactor trigger button styling in `injector/ui-bundle.js` (`injectStyles()`) to remove the text pill badge styling (borders, padding, custom bolt color) and ensure seamless native button transparency in idle state with hover highlight.
- [x] 2.2 Update popover positioning calculation in `injector/ui-bundle.js` (`togglePopoverMenu()`) to align and clamp the popover cleanly under the right-anchored action button.

## 3. Verification & Live Testing

- [x] 3.1 Run test suite (`npm test`) and verify that all unit and integration tests pass cleanly.
- [x] 3.2 Test live injection via CDP bridge to verify that the button is positioned to the left of `Project options`, is hidden until hovered, renders the terminal icon, and opens the scripts menu when clicked.
