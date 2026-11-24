# Tasks

## 1. Integrated Terminal Launcher & Session Tracking

- [x] 1.1 Implement Antigravity `commandsService` and `terminalService` discovery helper in `apps/antigravity/src/injector/` with defensive React fiber traversal and verify unit tests pass with mock fibers
- [x] 1.2 Implement `openScriptTerminal(scriptName, project, status)` launcher helper in `apps/antigravity/src/injector/` that formats `scriptdeck attach <script>` when running and `scriptdeck logs <script>` when stopped
- [x] 1.3 Implement Option B terminal session tracking (`scriptToTerminalMap`) to focus an existing active terminal session instead of opening a duplicate tab, verifying re-use logic in unit tests

## 2. Popover Action Buttons Upgrade

- [x] 2.1 Replace text action buttons (`Run`, `Stop`, `Logs`) in `apps/antigravity/src/injector/menu-popover.js` and `index.js` with compact SVG Play/Stop and Debug/Terminal icon buttons
- [x] 2.2 Wire icon button clicks to `runScript`, `stopScript`, and `openScriptTerminal`, verifying tooltip titles and accessible labels
- [x] 2.3 Add CSS styles for compact icon buttons (hover animations, green play accent, red stop accent, debug accent) and verify list scroll position is preserved on click

## 3. Removal of Custom Log Overlays and Dead Code

- [x] 3.1 Remove `#agy-sidepanel-logs-host` overlay DOM mounting and references from `apps/antigravity/src/injector/index.js`, and remove `sidepanel-tabs.js`
- [x] 3.2 Remove `#agy-log-drawer` slideout drawer code and remove `log-drawer.js`
- [x] 3.3 Remove `ansi.js` parser and obsolete log viewer / stdin dock styling from the injector bundle
- [x] 3.4 Update injector tests in `apps/antigravity/tests/` to verify the integrated terminal launcher and icon button behavior, removing obsolete sidepanel tab tests

## 4. Verification and Validation

- [x] 4.1 Build the injector UI bundle with `pnpm --filter @scriptdeck/antigravity build` and verify `dist/ui-bundle.js` generates without error
- [x] 4.2 Run test suite across monorepo packages with `pnpm test` and verify all tests pass cleanly
- [x] 4.3 Run `openspec validate integrated-terminal-logs` and verify all change artifacts are complete and valid
