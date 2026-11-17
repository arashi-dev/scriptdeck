# Proposal

## Why

The plugin's background daemon currently requires manual execution (`node src/index.js` or `npm start`). When Antigravity starts or reloads, the injected script menu in the sidebar fails to connect to `http://127.0.0.1:54321/api/scripts`, showing the error `"Plugin daemon not connected. Click retry."` 

Antigravity 2.0 provides a native background sidecar mechanism that automatically spawns and supervises background services on application launch. Configuring the daemon as an automated standalone sidecar and making installation robust across Windows drive boundaries ensures the daemon starts automatically without manual user action.

## What Changes

- Add automated global sidecar provisioning in `scripts/install-plugin.js` targeting `~/.gemini/config/sidecars/antigravity-script-menu/`.
- Generate `sidecar.json` with `restart_policy: always`, absolute path execution, and auxiliary pane web UI registration pointing to `web/aux-pane.html`.
- Add clean sidecar teardown to `scripts/uninstall-plugin.js` so removing the plugin terminates the supervised process and removes sidecar configuration.
- Enhance `src/index.js` to support dynamic or fallback port configuration (`ANTIGRAVITY_SIDECAR_WEB_PORT` / 54321) and continuous CDP reconnection across IDE reloads.

## Capabilities

### New Capabilities
- `daemon-lifecycle`: Defines requirements for automated background startup, health supervision, Antigravity sidecar registration, and resilient CDP reconnection for the script menu daemon.

### Modified Capabilities
<!-- None -->

## Impact

- **Installation Scripts**: `scripts/install-plugin.js` and `scripts/uninstall-plugin.js` manage `~/.gemini/config/sidecars/antigravity-script-menu/`.
- **Runtime Daemon**: `src/index.js` adapts to Antigravity's sidecar environment and variables.
- **Sidecar Manifest**: `sidecars/runner/sidecar.json` is updated with full UI configuration and Web port support.
