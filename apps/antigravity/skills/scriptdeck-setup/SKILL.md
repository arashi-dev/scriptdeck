---
name: scriptdeck-setup
description: Interactive project setup command (`/scriptdeck-setup`) that discovers workspace scripts via ScriptDeck MCP, explains/asks about unclear or risky scripts, proposes `.scriptdeck.yaml` rules and defaults, waits for user approval, and applies them via MCP.
allowed-tools:
  - scriptdeck_list_scripts
  - scriptdeck_get_config
  - scriptdeck_set_config
---

# ScriptDeck Project Setup (`/scriptdeck-setup`)

Configure `.scriptdeck.yaml` for the current project safely and collaboratively using **ScriptDeck MCP tools only** (never CLI commands).

## Workflow

### 1. Discover Scripts and Existing Config (MCP Only)
1. Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"`.
2. Call `scriptdeck_get_config` with `project: "<workspace-absolute-path>"` to inspect existing `.scriptdeck.yaml`, inherited global `defaults.allowed`, and enclosing monorepo config (if any).
3. If the project is a monorepo with sub-packages, check whether the user wants root-level config, sub-package config, or both.

### 2. Analyze Discovered Scripts
Evaluate each discovered script's `name`, `rawCommand`, `runner`, and `source`:
- **Clear & typically safe for AI automation** (e.g., `dev`, `test`, `lint`, `check`, `typecheck`, `build`, `format`):
  - Recommend `allowed: true` (or omit when inherited `defaults.allowed` is already `true` unless explicit clarity helps).
  - Recommend sensible operational defaults:
    - Long-running servers/watchers (`dev`, `start`, `watch`, `serve`): `detach: true`
    - Slow test/build/e2e scripts: appropriate `timeout_seconds` (e.g., `120`–`300`)
    - Add a concise `description` if helpful.
- **Potentially destructive, external, or environment-sensitive** (e.g., `deploy*`, `release*`, `publish*`, `db:reset`, `db:push`, `migrate:prod`, `clean:all`):
  - Recommend `allowed: false` so AI cannot trigger them accidentally, while humans can still run them manually in `scriptdeck` TUI or Antigravity UI.
- **Unclear or custom scripts** whose purpose or side effects cannot be inferred safely from `rawCommand` / repository context:
  - Do **NOT** guess silently. Ask the user to explain their purpose, whether AI should be allowed to run them (`allowed: true/false`), and whether special settings (`detach`, `timeout_seconds`, `env`, `cwd`, `allow_args`) are needed.

### 3. Propose Configuration & Wait for User Approval
Present a clear summary table showing:
- Any project-level settings (`enabled`, `defaults.allowed`, shared `defaults`).
- Proposed `scripts.<name>` entries (`allowed`, `detach`, `timeout_seconds`, `description`, etc.).
- Specific questions for any unclear scripts.

**CRITICAL:** Stop and wait for the user's explicit confirmation or adjustments before calling `scriptdeck_set_config`.

### 4. Apply Approved Configuration
Once the user confirms (incorporating any requested changes):
1. Call `scriptdeck_set_config` with `project: "<workspace-absolute-path>"`, the approved `enabled` / `defaults` / `scripts` fields, and `user_approved: true`.
2. Report the saved `.scriptdeck.yaml` path and summarize the applied policy.
