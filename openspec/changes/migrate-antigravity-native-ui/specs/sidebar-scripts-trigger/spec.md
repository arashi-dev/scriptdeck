## REMOVED Requirements

### Requirement: Native Hover Button Placement and Visibility
**Reason**: Injecting DOM trigger buttons inside Antigravity's sidebar `.absolute.right-1` action container required Chromium CDP (`DevToolsActivePort`), which Antigravity v2.41.1 removed by default.
**Migration**: Open ScriptDeck natively through the Antigravity toolbar / auxiliary side pane (`sidecar-web-ui`) or global sidebar / "+" side-pane menu (`mcp-app-ui`).

### Requirement: Visual Icon and Component Styling
**Reason**: Mirroring Antigravity's internal React `agy-button` / `agy-button-icon` classes via CDP DOM injection is retired alongside CDP injection.
**Migration**: Render script launcher controls natively inside the isolated `sidecar-web-ui` and `mcp-app-ui` documents.

### Requirement: Header Clearance for Three Action Buttons
**Reason**: Mutating inline `paddingRight` on Antigravity's `[data-testid="project-header"]` rows is no longer performed without CDP injection and conflicted with Antigravity v2.41.1's pill-rail hover transitions.
**Migration**: Antigravity manages its own project row layout natively without external DOM mutations.

### Requirement: Popover Invocation and Alignment
**Reason**: Anchoring an injected DOM popover beneath an injected `[data-testid="project-header"]` button is retired alongside CDP injection.
**Migration**: Users browse projects and launch scripts directly within the `sidecar-web-ui` and `mcp-app-ui` panels.
