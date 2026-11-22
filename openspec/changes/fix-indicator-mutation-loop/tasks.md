# Tasks

## 1. Idempotent DOM Guards

- [x] 1.1 Guard `textContent`, `className`, `style.display`, and `aria-label` assignments against redundant writes in `injector/project-indicator.js` and verify with unit tests
- [x] 1.2 Add unit test cases in `tests/project-indicator.test.js` simulating repeat summary updates to verify zero redundant text node or class mutations occur

## 2. Scoped and Debounced MutationObserver in UI Bundle

- [x] 2.1 Update `injector/ui-bundle.js` to guard `createOrUpdateProjectBadge` assignments identically to `project-indicator.js`
- [x] 2.2 Scope the sidebar `MutationObserver` in `injector/ui-bundle.js` to `[data-testid="conversation-list-sidebar"]` or `[data-testid="sidebar-split"]` with safe fallback to `document.body`
- [x] 2.3 Introduce `requestAnimationFrame` debouncing for `mountTriggerButtons` and `mountProjectIndicators` in `injector/ui-bundle.js`
- [x] 2.4 Batch task status updates in `fetchScriptsAndRender()` to trigger a single indicator mount pass rather than per-script passes

## 3. Verification & Integration Testing

- [x] 3.1 Run full test suite (`npm test`) and verify all project tests pass cleanly
- [x] 3.2 Inject the updated bundle via CDP or test script and verify that task execution does not freeze or block the Antigravity GUI
