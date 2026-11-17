# Design

## Context

See [proposal.md](file:///e:/arash/dev/projects/antigravity-script-menu/openspec/changes/auto-start-daemon/proposal.md) for background and motivation.

Antigravity 2.0's Language Server (`language_server.exe`) includes a `SidecarManager` that discovers and supervises background processes. It monitors two directories:
1. `~/.gemini/config/sidecars/<sidecar-id>/sidecar.json`: Standalone global sidecars.
2. `~/.gemini/config/plugins/<plugin>/sidecars/<sidecar-id>/sidecar.json`: Plugin-bundled sidecars.

Because development happens on `E:\...` and `~/.gemini/config/plugins/antigravity-script-menu` is linked via an NTFS Junction, the Go Language Server skips the cross-volume reparse point during plugin discovery. By provisioning the daemon as a standalone sidecar in `~/.gemini/config/sidecars/antigravity-script-menu/`, Antigravity detects, spawns, and supervises the Node.js daemon directly on IDE startup.

## Goals / Non-Goals

**Goals:**
- Automatically start the script menu daemon when Antigravity launches.
- Keep the daemon alive with `restart_policy: always`.
- Support hot-reload and window re-attach via continuous CDP discovery.
- Expose the auxiliary log panel tab (`web/aux-pane.html`) in Antigravity's side pane.
- Maintain single-command installation (`node scripts/install-plugin.js`) and uninstallation (`node scripts/uninstall-plugin.js`).

**Non-Goals:**
- Creating Windows Scheduled Tasks or OS-level Windows Services outside Antigravity.
- Copying the entire repository into `~/.gemini` (preserves instant local development in `E:\...`).

## Decisions

### 1. Standalone Sidecar over Plugin Sidecar
- **Choice**: Provision `~/.gemini/config/sidecars/antigravity-script-menu/sidecar.json` pointing directly to the workspace's `src/index.js`.
- **Rationale**: Standalone sidecars under `~/.gemini/config/sidecars/` are monitored natively by Antigravity's file watcher, bypass plugin junction scanning limitations, and start automatically without extra `config.json` registration.
- **Alternatives considered**:
  - *Full directory copy to `~/.gemini/config/plugins/`*: Would require running the install script after every code change, breaking the local development workflow.
  - *Windows Startup folder shortcut*: Fragile, platform-specific, and not managed by the Antigravity lifecycle.

### 2. Sidecar Manifest Structure
The generated `sidecar.json` in `~/.gemini/config/sidecars/antigravity-script-menu/sidecar.json` will contain:
```json
{
  "command": "node",
  "args": ["<absolute-path-to-src/index.js>"],
  "restart_policy": "always",
  "display_name": "Antigravity Script Menu Daemon",
  "description": "Background script runner, package watcher, and sidebar menu for Antigravity 2.0.",
  "has_web_ui": true,
  "ui_config": {
    "display_name": "Script Logs",
    "views": [
      {
        "path": "web/aux-pane.html",
        "entrypoint": "SIDECAR_UI_ENTRYPOINT_AUX_PANE",
        "title": "Script Logs"
      }
    ]
  }
}
```

### 3. Installer Automation
- `scripts/install-plugin.js`:
  1. Ensures `~/.gemini/config/plugins/antigravity-script-menu` junction exists for plugin discovery.
  2. Creates `~/.gemini/config/sidecars/antigravity-script-menu/`.
  3. Writes the absolute-path `sidecar.json`.
  4. Triggers immediate hot-reload if Antigravity is open.
- `scripts/uninstall-plugin.js`:
  1. Removes `~/.gemini/config/plugins/antigravity-script-menu`.
  2. Removes `~/.gemini/config/sidecars/antigravity-script-menu/` (which prompts Antigravity to kill the running sidecar process).

### 4. Daemon Resiliency in `src/index.js`
- Port handling: Uses `process.env.ANTIGRAVITY_SIDECAR_WEB_PORT` if provided by Antigravity, defaulting to `54321`.
- CDP Reconnection: `CdpBridge` maintains a non-fatal reconnection loop so if Antigravity is restarted or the developer reloads the window, the daemon automatically re-detects the DevTools port and re-injects the UI bundle.

## Risks / Trade-offs

- **[Risk] Port 54321 collision with another local process**
  → *Mitigation*: Allow environment variable `PORT` override and log port assignment.
- **[Risk] Node executable path on Windows**
  → *Mitigation*: Sidecar `command: "node"` uses system PATH or Antigravity's bundled `agy-node`.
- **[Risk] Stale sidecar remaining after manual deletion**
  → *Mitigation*: `scripts/uninstall-plugin.js` explicitly deletes the sidecar folder.
