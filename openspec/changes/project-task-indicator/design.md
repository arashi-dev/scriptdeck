# Design

## Context

The Antigravity Script Menu plugin executes package scripts via a background daemon (`ProcessManager`, `ScriptRunnerServer`) and injects UI elements into the Antigravity desktop window via CDP (`ui-bundle.js`). Currently, project headers in the sidebar feature a hover action button to open the scripts menu, but there is no continuous indicator showing active background execution, prompt blocks, or failures across projects.

See `proposal.md` for motivation and `specs/project-task-indicator/spec.md` for behavioral requirements.

## Goals / Non-Goals

**Goals:**
- Provide a persistent, dynamic corner badge on the project folder icon that shows the active running task count.
- Implement an automatic lifecycle where the badge is visible only when active running tasks exist (> 0) and hidden when idle (0).
- Dynamically bind badge colors to the active Antigravity theme using CSS tokens (`--primary`, `--destructive`, `--warning`).
- Implement a smart prompt detection hook in `ProcessManager` to detect when a command waits for interactive stdin and transition to `needs_interaction` (Yellow).
- Render a lightweight glassmorphic popover on badge hover displaying the breakdown of running, interaction-needed, and failed tasks.

**Non-Goals:**
- Modifying Antigravity core styles or interfering with existing project header click interactions.
- Supporting arbitrary shell terminal emulation beyond stdin line input.
- Keeping the badge visible when zero tasks are running.

## Decisions

### 1. Indicator Badge DOM Anchor & Positioning
- **Decision**: Mount the indicator element (`.agy-project-task-badge`) inside the `div.relative` container wrapping the project folder SVG icon inside `[data-testid="project-header"]`.
- **Rationale**: The project icon container is already styled with `position: relative` (24x24px). Pinning the badge with `position: absolute; bottom: -2px; right: -2px;` guarantees stable placement, avoids text collision with long project labels, and remains visible even when the row is not hovered.
- **Alternatives Considered**:
  - *On the trigger button (`>_`)*: Rejected because action buttons are hidden by default unless the row is hovered.
  - *Next to project label text*: Rejected because it triggers premature text truncation on narrower sidebar widths.

### 2. Smart Hook Pipeline for Interactive Prompts
- **Decision**: Add a prompt hook matcher to `ProcessManager` stream handling:
  - As stdout chunks arrive, test the trailing text against standard interactive CLI prompt patterns: `/(?:\?|\[[yY]\/[nN]\]|\([yY]\/[nN]\)|password:|confirm:|select:|choose:)\s*$/i`.
  - When matched on a running process, transition state from `running` to `needs_interaction`.
  - When `sendInput(scriptName, data, project)` is invoked, transition state back to `running`.
  - Emit status updates via WebSocket so connected clients update immediately.
- **Rationale**: Scripts like interactive CLI wizards, confirmation prompts, or test watchers often hang silently waiting for input. Detecting these prompts provides immediate feedback to the developer.
- **Alternatives Considered**:
  - *Manual interactive flag in config only*: Inconvenient for developers running ad-hoc scripts.
  - *Process stdin polling*: Node child processes do not expose stdin wait state without inspecting output.

### 3. Dynamic Antigravity Theme Integration
- **Decision**: Use CSS variables inheriting Antigravity's root theme:
  - Running (AGY Blue): `background: var(--primary, #2F71E3); color: var(--primary-foreground, #FFFFFF);`
  - Error (Red): `background: var(--destructive, #ef4444); color: var(--destructive-foreground, #FFFFFF);`
  - Needs Interaction (Yellow): `background: var(--warning, #eab308); color: var(--warning-foreground, #000000);`
- **Rationale**: Guarantees visual harmony with Antigravity 2.0 light, dark, and custom themes while allowing user stylesheet overrides via `--agy-indicator-*` variables.

### 4. Status Calculation & Color Precedence
- **Decision**: In `ui-bundle.js`, maintain an in-memory task status cache per project:
  - `runningTasks = scripts.filter(s => s.status === 'running' || s.status === 'needs_interaction')`
  - If `runningTasks.length === 0`, badge `display = 'none'`.
  - If `runningTasks.length > 0`:
    - If any script in the project has `status === 'failed'`, badge color is **Red**.
    - Else if any script has `status === 'needs_interaction'`, badge color is **Yellow**.
    - Else badge color is **AGY Blue**.
- **Rationale**: Preserves the user requirement that the number displayed reflects *active running tasks*, while the color immediately draws attention to failures or pending interactions.

### 5. Hover Status Popover
- **Decision**: Implement a floating glassmorphic tooltip/popover (`#agy-project-status-popover`):
  - Listens to `mouseenter` and `mouseleave` on the badge indicator with a short debounce (150ms).
  - Displays:
    - Project title
    - Total active tasks: `N tasks running`
    - Colored breakdown line: `• X running (blue)  • Y need interaction (yellow)  • Z failed (red)`
  - Positioned safely near the project icon without overflowing viewport boundaries.

## Risks / Trade-offs

- **[Risk: False positive prompt detection]** → Mitigation: Use strict regex patterns anchored to the end of output lines (`\s*$`), and automatically clear `needs_interaction` if the process continues producing regular non-prompt output or receives input.
- **[Risk: DOM rebuilding on project tree collapse/expand]** → Mitigation: Integrate badge mounting into the existing `MutationObserver` cycle in `ui-bundle.js` that already observes `[data-testid="project-header"]`.
- **[Risk: Stale task state across daemon restarts]** → Mitigation: Server broadcasts full script status cache on initial WebSocket connection and on `/api/scripts` query.
