# Tasks

## 1. LanguageServer Supervisor Client in UI Bundle

- [x] 1.1 Implement `resolveOrStartDaemon()` in `injector/ui-bundle.js` to query `/exa.language_server_pb.LanguageServerService/GetSidecars` using `window.__APP_CONFIG__.csrfToken` and extract the dynamic `webPort`
- [x] 1.2 Implement sidecar auto-start in `injector/ui-bundle.js` via `/exa.language_server_pb.LanguageServerService/ManageSidecar` (`SIDECAR_ACTION_ENABLE` / `SIDECAR_ACTION_RESTART`) with 500ms polling when the daemon status is stopped or errored
- [x] 1.3 Add transient popover loading feedback ("Starting plugin daemon...") and an `isResolvingDaemon` in-flight debounce flag to avoid redundant activation calls

## 2. UI State Integration and Stream Reconnection

- [x] 2.1 Integrate `resolveOrStartDaemon()` into `fetchScriptsAndRender()` so connection failures trigger automatic recovery before displaying an error
- [x] 2.2 Update WebSocket connection management in `injector/ui-bundle.js` to automatically re-bind `window.__AGY_SCRIPTS_WS__` whenever the port is resolved or changed

## 3. Verification & End-to-End Testing

- [x] 3.1 Create an automated verification script that verifies dynamic port resolution when `window.__AGY_SCRIPTS_PORT__` is intentionally misconfigured or points to an inactive port
- [x] 3.2 Verify live in Antigravity that closing or restarting the daemon allows the script menu to autonomously revive the sidecar and populate scripts without manual user intervention
