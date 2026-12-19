## MODIFIED Requirements

### Requirement: Automated Sidecar Startup
The system SHALL register the daemon as an automated Antigravity sidecar with native web UI configuration (`has_web_ui: true`) so that it starts automatically when Antigravity launches or opens the ScriptDeck panel without CDP or manual terminal execution.

#### Scenario: Application startup launches daemon
- **WHEN** Antigravity launches or refreshes
- **THEN** Antigravity's sidecar supervisor starts the script menu daemon sidecar bridge bound to `webPort` and attaches to or launches the singleton daemon

#### Scenario: Live hub signaling avoids stale descriptors
- **WHEN** the setup script registers the sidecar while Antigravity is running
- **THEN** setup inspects live hub PIDs and sends `ManageSidecar` activation only to active Language Server hub instances

## REMOVED Requirements

### Requirement: Resilient CDP Connection
**Reason**: Antigravity v2.41.1 removed default `--remote-debugging-port` flags and deletes stale `DevToolsActivePort` files on startup, making CDP browser attachment unreliable and unnecessary with native Antigravity plugin UI surfaces.
**Migration**: Remove `CdpBridge` / `DevToolsActivePort` polling and render UI through Antigravity's native `sidecar-web-ui` (`plugin://`) and `mcp-app-ui` (`ui://`) integrations.
