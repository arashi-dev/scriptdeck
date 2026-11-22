# Tasks

## 1. ProcessManager Lifecycle & Prompt Hook Pipeline

- [x] 1.1 Implement interactive prompt hook matcher in `src/process-manager.js` to evaluate stdout chunks and transition script state to `needs_interaction`, verifying with unit tests.
- [x] 1.2 Update `sendInput` in `src/process-manager.js` to reset `needs_interaction` back to `running` upon receiving input, verifying with state assertion tests.
- [x] 1.3 Add unit tests in `tests/process-manager.test.js` covering prompt pattern matching (`[y/N]`, `password:`, `(y/n)`, `? `) and state transitions.

## 2. Server Status & Event Broadcasting

- [x] 2.1 Update `src/server.js` to broadcast `needs_interaction` status events over WebSocket and include the updated status in `/api/scripts` responses.
- [x] 2.2 Add tests in `tests/server.test.js` verifying that prompt interaction state events are broadcast to connected WebSocket clients.

## 3. Dynamic Sidebar Indicator Badge Component

- [x] 3.1 Implement `injector/project-indicator.js` with badge creation, state aggregation (running, error, interaction needed), and color priority derivation (Red > Yellow > Blue).
- [x] 3.2 Add dynamic Antigravity theme CSS variables (`--primary`, `--destructive`, `--warning`) and anchor positioning inside the project icon `div.relative` container.
- [x] 3.3 Implement the auto-hide lifecycle rule ensuring the badge is hidden when active running task count is zero.
- [x] 3.4 Add unit tests in `tests/project-indicator.test.js` verifying state derivation, theme class assignment, and visibility rules.

## 4. Hover Status Popover Component

- [x] 4.1 Implement the hover status popover in `injector/project-indicator.js` triggered by `mouseenter` / `mouseleave` on the badge with safe viewport positioning.
- [x] 4.2 Format the status popover content with project title, running task count, and color-coded breakdown of running, interaction-needed, and failed tasks.
- [x] 4.3 Add tests in `tests/project-indicator.test.js` verifying popover DOM creation, content breakdown formatting, and dismissal.

## 5. UI Bundle Integration & Verification

- [x] 5.1 Integrate `project-indicator.js` into `injector/ui-bundle.js`, connecting it to WebSocket status messages and the sidebar `MutationObserver`.
- [x] 5.2 Run full test suite (`npm test`) and verify all existing and new unit tests pass without regressions.
