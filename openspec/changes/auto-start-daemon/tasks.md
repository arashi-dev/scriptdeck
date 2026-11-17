# Tasks

## 1. Global Sidecar Provisioning in Tooling

- [x] 1.1 Update `scripts/install-plugin.js` to create `~/.gemini/config/sidecars/antigravity-script-menu/` and generate `sidecar.json` with absolute paths, `restart_policy: always`, and `ui_config` for the auxiliary log viewer; verify directory and manifest generation.
- [x] 1.2 Update `scripts/uninstall-plugin.js` to remove `~/.gemini/config/sidecars/antigravity-script-menu/` alongside the plugin link; verify sidecar directory removal upon uninstallation.

## 2. Daemon Configuration & Resilience

- [x] 2.1 Update `src/index.js` to support port assignment via `process.env.ANTIGRAVITY_SIDECAR_WEB_PORT` with fallback to `54321`, logging active port; verify server starts and responds to health and scripts endpoints.
- [x] 2.2 Enhance `src/cdp-bridge.js` reconnection loop to continuously discover `DevToolsActivePort` across Antigravity restarts and re-inject `ui-bundle.js`; verify reconnection behavior.

## 3. Integration & Verification

- [x] 3.1 Execute `node scripts/install-plugin.js` and verify via Antigravity's `GetSidecars` RPC and process list that the sidecar daemon is actively supervised and running.
- [x] 3.2 Verify the script menu in Antigravity connects to the running daemon without displaying "Plugin daemon not connected".
