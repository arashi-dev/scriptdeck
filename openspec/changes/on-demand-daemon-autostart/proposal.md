# Proposal

## Why

When the background daemon is closed, killed, or assigned a dynamic ephemeral port by Antigravity's sidecar supervisor, the script menu in the header and sidebar fails with `"Plugin daemon not connected. Click retry."`. Clicking retry repeatedly fails because the client-side UI relies on a static port (`54321`) and lacks any on-demand port discovery or auto-start mechanism to wake up the daemon.

Enabling on-demand daemon discovery and supervisor-backed auto-start directly from the UI ensures seamless self-healing whenever the daemon terminates or restarts on a dynamic port.

## What Changes

- Add client-side dynamic port resolution in `injector/ui-bundle.js` that queries Antigravity Language Server's `GetSidecars` API upon connection failure.
- Implement on-demand daemon startup in `injector/ui-bundle.js` by calling `ManageSidecar` (`action: "SIDECAR_ACTION_ENABLE"` or `"SIDECAR_ACTION_RESTART"`) when the daemon is stopped or errored.
- Provide responsive UI states in the popover ("Starting plugin daemon...") with polling backoff while the sidecar initializes.
- Re-bind WebSocket live streaming dynamically whenever the sidecar port changes.
- Add an in-flight debounce guard (`isResolvingDaemon`) to prevent concurrent duplicate sidecar activation calls.

## Capabilities

### New Capabilities
- `daemon-autostart`: On-demand dynamic port discovery, Language Server supervisor integration, and automated recovery for the background script menu daemon.

### Modified Capabilities
<!-- None -->

## Impact

- **UI Bundle**: `injector/ui-bundle.js` gains `resolveOrStartDaemon()` logic communicating with `/exa.language_server_pb.LanguageServerService/`.
- **User Experience**: Users never get permanently stuck on "Plugin daemon not connected" when the daemon is stopped; the UI automatically revives it.
- **Port Flexibility**: The plugin seamlessly supports arbitrary dynamic ports assigned by Antigravity's supervisor.
