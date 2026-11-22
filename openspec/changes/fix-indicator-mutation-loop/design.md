# Design

## Context

In Antigravity 2.0, `injector/ui-bundle.js` and `injector/project-indicator.js` manage project header action buttons and real-time running task indicator badges. Currently, a `MutationObserver` on `document.body` monitors DOM changes to mount indicators. When any task runs, `createOrUpdateProjectBadge()` is called and sets `badge.textContent = String(summary.runningCount)` without checking if the text has changed. In DOM engines, assigning `textContent` removes and recreates child Text nodes, generating a `childList` mutation. Because the observer observes `document.body` with `subtree: true`, it catches this mutation on the next microtask and invokes `mountProjectIndicators()`, resulting in an infinite microtask cascade that locks up the Chromium renderer thread.

## Goals / Non-Goals

**Goals:**
- Eliminate the recursive microtask starvation loop during script execution.
- Make all badge and trigger button DOM updates strictly idempotent (guard `textContent`, `className`, `style.display`, and attributes).
- Scope the sidebar `MutationObserver` to the sidebar container (`data-testid="conversation-list-sidebar"` or `data-testid="sidebar-split"`) with fallback to `document.body`.
- Debounce observer callbacks using `requestAnimationFrame` to batch rapid layout changes.
- Batch project task status updates in `fetchScriptsAndRender()` to avoid triggering per-script document query passes.

**Non-Goals:**
- Modifying the visual aesthetics, badge position, or color token prioritization.
- Rewriting the side panel log terminal rendering architecture.

## Decisions

### Decision 1: Strict equality guards before any DOM modification
In both `injector/project-indicator.js` and `injector/ui-bundle.js`:
```javascript
const countStr = String(summary.runningCount);
if (badge.textContent !== countStr) {
  badge.textContent = countStr;
}
const nextClass = `agy-project-task-badge agy-badge-${summary.colorType}`;
if (badge.className !== nextClass) {
  badge.className = nextClass;
}
if (badge.style.display !== 'inline-flex') {
  badge.style.display = 'inline-flex';
}
const ariaLabel = `${summary.runningCount} tasks running`;
if (badge.getAttribute('aria-label') !== ariaLabel) {
  badge.setAttribute('aria-label', ariaLabel);
}
```
*Rationale*: In JavaScript DOM implementations, setting `element.textContent` emits a `childList` mutation even if the string is identical. Checking equality before writing prevents any mutation record from being queued when values are unchanged.
*Alternative considered*: Disconnecting the observer before updating and reconnecting after. Equality checks are cleaner, lower overhead, and prevent DOM thrashing completely.

### Decision 2: Target-scoped sidebar observer with debounced RAF execution
Instead of observing all of `document.body` unconditionally:
```javascript
let mountRafId = null;
function scheduleMount() {
  if (mountRafId !== null) return;
  mountRafId = requestAnimationFrame(() => {
    mountRafId = null;
    mountTriggerButtons();
    mountProjectIndicators();
  });
}

const sidebarContainer =
  document.querySelector('[data-testid="conversation-list-sidebar"]') ||
  document.querySelector('[data-testid="sidebar-split"]') ||
  document.body;

const observer = new MutationObserver(() => {
  scheduleMount();
});
observer.observe(sidebarContainer, { childList: true, subtree: true });
```
*Rationale*: Chat text streams, terminal logs, and editor edits will no longer trigger the sidebar indicator observer. Using `requestAnimationFrame` ensures that even during rapid sidebar DOM shifts, mount passes are coalesced into a single 60/120fps frame.

### Decision 3: Batch task status updates in `fetchScriptsAndRender`
In `fetchScriptsAndRender()`:
```javascript
if (Array.isArray(scriptsList)) {
  const projKey = activeProject || '__default__';
  if (!projectTasksMap.has(projKey)) {
    projectTasksMap.set(projKey, new Map());
  }
  const map = projectTasksMap.get(projKey);
  for (const s of scriptsList) {
    map.set(s.name, { name: s.name, project: projKey, ...s });
  }
  mountProjectIndicators();
}
```
*Rationale*: Updating the map for all scripts first and calling `mountProjectIndicators()` once avoids redundant N-times DOM queries for each script in the project.

## Risks / Trade-offs

- **[Risk] Scoped sidebar element unmounted on view transition** → *Mitigation*: If `sidebarContainer` is no longer in `document.body`, the observer re-resolves the current sidebar container or falls back to `document.body`.
- **[Risk] Delayed mounting via RAF** → *Mitigation*: `requestAnimationFrame` resolves in <16ms, which is completely imperceptible to users and synchronizes cleanly with display refresh cycles.
