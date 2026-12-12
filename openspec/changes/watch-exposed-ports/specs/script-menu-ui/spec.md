# Spec Delta

## ADDED Requirements

### Requirement: Exposed endpoint display on active script rows
The scripts popover and Command Deck SHALL display a running script's exposed endpoints as a comma-separated line that wraps cleanly up to the row's compact clamp, truncates overflow with `...`, provides a full-list tooltip, and offers an inline toggle to view all endpoints without truncation.

#### Scenario: Active script renders exposed endpoints without losing scroll position
- **WHEN** a running script exposes `http://0.0.0.0:3000` and `ws://127.0.0.1:4000` while the popover is open and scrolled
- **THEN** the row updates incrementally to show `http://0.0.0.0:3000, ws://127.0.0.1:4000` while preserving the popover's vertical scroll position and search input focus

#### Scenario: Overflowing endpoints truncate with toggleable expansion
- **WHEN** a running script exposes more endpoints than fit within the clamped row width
- **THEN** the UI truncates the overflow with `...`, exposes the complete list via tooltip, and allows toggling full untruncated display inline

### Requirement: Endpoint click-to-open and click-to-copy actions
The scripts popover and Command Deck SHALL allow users to click `http://` and `https://` endpoints to open them in a browser (rewriting wildcard hosts `0.0.0.0` and `[::]` to `127.0.0.1` for navigation) and click `ws://`, `wss://`, or plain `ip:port` endpoints to copy them to the clipboard.

#### Scenario: Clicking an http endpoint bound to 0.0.0.0 opens 127.0.0.1
- **WHEN** the user clicks `http://0.0.0.0:3000` in the script row
- **THEN** the UI displays `http://0.0.0.0:3000` while opening `http://127.0.0.1:3000` in the browser

#### Scenario: Clicking a WebSocket or plain endpoint copies it
- **WHEN** the user clicks `ws://127.0.0.1:4000` or plain `127.0.0.1:8080`
- **THEN** the endpoint text is copied to the clipboard with brief visual confirmation
