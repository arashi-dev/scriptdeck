# MCP App UI Specification

## Purpose

Exposes ScriptDeck as an interactive MCP App (`ui://scriptdeck/deck.html`) with Antigravity `global` sidebar and `aux_pane` entrypoints backed by `resources` protocol handlers and `app.callServerTool` invocations.

## ADDED Requirements

### Requirement: MCP resources capability and UI HTML resource serving
The ScriptDeck MCP server SHALL advertise the `resources` capability and serve a non-empty self-contained HTML application for `ui://scriptdeck/deck.html` with MIME type `text/html;profile=mcp-app`.

#### Scenario: MCP initialize negotiates resources capability
- **WHEN** an MCP client sends an `initialize` request to `scriptdeck mcp`
- **THEN** the response capabilities include both `tools` and `resources`

#### Scenario: MCP client lists and reads the UI resource
- **WHEN** the host invokes `resources/list` and `resources/read` with URI `ui://scriptdeck/deck.html`
- **THEN** the server returns the UI resource descriptor and a single self-contained HTML document under the 10 MiB limit with `mimeType: "text/html;profile=mcp-app"` and `_meta.ui` metadata

### Requirement: MCP App global and auxiliary pane entrypoint metadata
The ScriptDeck MCP server SHALL declare an entrypoint tool annotated with `_meta.ui.resourceUri` pointing to `ui://scriptdeck/deck.html` and `_meta["com.google.antigravity/ui"].entrypoints` registering both `global` sidebar and `aux_pane` entrypoints.

#### Scenario: Opening ScriptDeck from the global left sidebar or side-pane menu
- **WHEN** Antigravity launches the MCP App entrypoint tool with empty arguments `{}` from the global sidebar or `+` side-pane menu
- **THEN** the tool returns structured workspace and running-process summary data alongside text content and Antigravity opens the interactive ScriptDeck view

### Requirement: App-driven tool execution and host theme synchronization
The MCP App HTML view SHALL register handshake and tool handlers before calling `app.connect()`, drive all reads and mutations via `app.callServerTool`, synchronize favorites through an app-scoped MCP tool, and apply host light/dark CSS variables live.

#### Scenario: Running scripts and toggling favorites inside isolated MCP App view
- **WHEN** a user starts, stops, restarts, sends stdin, views logs, or toggles favorites inside the isolated `agy-mcp-app://` frame
- **THEN** all operations complete via `app.callServerTool` against `scriptdeck` MCP tools without requiring direct localhost HTTP or `localStorage` access

#### Scenario: Host theme changes update the MCP App view
- **WHEN** Antigravity notifies the view via `ui/notifications/host-context-changed` with updated `theme` or `styles.variables`
- **THEN** the MCP App applies the host document theme and CSS variables without reloading the view
