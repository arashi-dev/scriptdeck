## REMOVED Requirements

### Requirement: Sidebar trigger button injection
**Reason**: Injecting an action button directly into `[data-testid="project-header"]` inside Antigravity's Electron DOM depended on CDP browser attachment removed in Antigravity v2.41.1.
**Migration**: Open ScriptDeck via Antigravity's native `sidecar-web-ui` toolbar/auxiliary pane or `mcp-app-ui` `global` sidebar / `aux_pane` entrypoints.

### Requirement: Scripts dropdown menu
**Reason**: Rendering an in-DOM floating dropdown menu in the Antigravity Hub renderer depended on `ui-bundle.js` CDP injection.
**Migration**: Interact with the same project/script list, run/stop controls, status badges, and log viewers inside `sidecar-web-ui` and `mcp-app-ui`.
