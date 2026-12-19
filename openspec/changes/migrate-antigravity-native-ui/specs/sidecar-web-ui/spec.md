# Sidecar Web UI Specification

## Purpose

Delivers a native, CDP-free Command Deck and real-time log inspection panel inside Antigravity using a sidecar-hosted web UI rendered through Antigravity's `plugin://` custom protocol.

## ADDED Requirements

### Requirement: Sidecar Web UI registration and auxiliary pane entrypoint
The system SHALL register the Antigravity sidecar manifest with `has_web_ui: true` and an auxiliary pane view entrypoint so Antigravity exposes the ScriptDeck panel in the toolbar, "+" side-pane menu, and `sidecar://` links without remote debugging flags.

#### Scenario: Sidecar manifest exposes native UI configuration
- **WHEN** `scriptdeck` configures the Antigravity sidecar at `~/.gemini/config/sidecars/scriptdeck/sidecar.json`
- **THEN** the manifest sets `has_web_ui` to `true`, provides `ui_config.display_name`, and declares a root view with `entrypoint` set to `SIDECAR_UI_ENTRYPOINT_AUX_PANE` and `show_in_toolbar` enabled

#### Scenario: Plugin discovery via sidecar link
- **WHEN** Antigravity renders a `sidecar://scriptdeck/` link or toolbar action while the sidecar is enabled
- **THEN** Antigravity opens the ScriptDeck panel inside the auxiliary side pane backed by the sidecar bridge HTTP port

### Requirement: Static Command Deck asset serving on the sidecar bridge
The sidecar HTTP bridge SHALL serve the self-contained Sidecar Web UI assets using relative asset and API paths while continuing to forward `/api/*` and `/api/stream` traffic to the singleton daemon.

#### Scenario: Sidecar root page served through plugin proxy
- **WHEN** Antigravity requests `GET /` on the sidecar bridge via `plugin://<authority>/`
- **THEN** the sidecar bridge responds with HTTP `200`, `Content-Type: text/html; charset=utf-8`, and valid self-contained markup that fetches `/api/*` using relative same-origin URLs

#### Scenario: Upstream API proxying remains transparent
- **WHEN** the Sidecar Web UI requests `/api/projects`, `/api/scripts`, `/api/ps`, `/api/config`, or `/api/favorites`
- **THEN** the sidecar bridge proxies the requests to the active singleton daemon and returns the singleton JSON responses intact

### Requirement: Real-time Server-Sent Events stream over plugin proxy
The system SHALL expose a `GET /api/events` Server-Sent Events (SSE) endpoint through the singleton server and sidecar bridge so live status updates, config/project changes, favorites changes, and script log output stream over HTTP inside Antigravity's `plugin://` iframe.

#### Scenario: SSE client receives live script status and log events
- **WHEN** the Sidecar Web UI opens an `EventSource` connection to `/api/events`
- **THEN** the server streams `status`, `log`, `pty_data`, `input_echo`, `needs_interaction`, `scripts_changed`, `projects_changed`, `favorites_changed`, `config_changed`, and `update_status` events with keep-alive heartbeats

#### Scenario: SSE reconnects seamlessly after singleton restart
- **WHEN** the singleton daemon restarts onto a new dynamic port while the Sidecar Web UI is open
- **THEN** the sidecar bridge recovers the new singleton port and subsequent `/api/events` reconnects resume streaming without restarting Antigravity

### Requirement: Sidecar Web UI interactive project, script, and update controls
The Sidecar Web UI SHALL render workspace switching, search/filtering, favorites starring, Start/Stop/Restart/Stop-All script controls, inline log tabs with ANSI rendering and stdin submission, exposed endpoint links, and update status controls inside the auxiliary pane.

#### Scenario: Running and inspecting a script inside the Sidecar Web UI
- **WHEN** a user selects a project and clicks Run or Logs for a script in the Sidecar Web UI
- **THEN** the panel dispatches the REST action to the daemon, displays live formatted output and detected listening ports in the log view, and allows interactive stdin transmission when running
