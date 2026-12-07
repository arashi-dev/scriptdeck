---
name: scriptdeck-setup
description: Interactive project setup command (`/scriptdeck-setup`) that discovers workspace scripts via ScriptDeck MCP, classifies them by 1-at-a-time singleton fit (excluding non-deterministic or multi-instance utilities), proposes `.scriptdeck.yaml` rules and defaults, waits for user approval, and applies them via MCP.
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

### 2. Analyze Discovered Scripts (Singleton-Fit Policy)
ScriptDeck tracks **at most one active instance and one shared log buffer per script**. `allowed` controls whether a script should run through ScriptDeck's 1-at-a-time singleton runner (`allowed: true`) or directly outside ScriptDeck (`allowed: false`) — it is **not** a security gate.

Evaluate each discovered script's `name`, `rawCommand`, `runner`, and `source`:
- **Fits 1-at-a-time singleton execution (`allowed: true` — or omit when inherited `defaults.allowed` is `true`):**
  - **Long-running servers/watchers** (`dev`, `start`, `watch`, `serve`): recommend `detach: true` and a concise `description`.
  - **Shared workspace tasks** (`test`, `lint`, `check`, `typecheck`, `build`, `format`, `codegen`): recommend `detach: false` and appropriate `timeout_seconds` (e.g., `120`–`300`) for slow test/build/e2e runs.
  - **Serialized side-effecting or deployment tasks** (`deploy*`, `release*`, `publish*`, `db:migrate`, `db:reset`, `clean:all`): keep `allowed: true` so runs are serialized one at a time rather than racing in concurrent shells, and record a clear `description` noting side effects and confirmation expectations (e.g., `"Destructive DB reset — confirm before running"`).
- **Does NOT fit 1-at-a-time singleton execution (`allowed: false`):**
  - **Non-deterministic or fresh-output-per-run generators** (scripts returning random values, tokens, secrets, certificates, keys, UUIDs, or salts — e.g., `gen:token`, `gen:cert`, `gen:secret`, `keygen`, `uuid`, `random`): each invocation needs isolated output rather than a shared single-instance slot or shared log tail.
  - **Concurrent or per-invocation parameterized utilities** (ad-hoc lookups/queries, converters, or per-caller utilities meant to run repeatedly or simultaneously with varying arguments where coalescing into an active run would lose arguments or mix logs).
- **Unclear or custom scripts** whose execution model cannot be inferred safely from `rawCommand` / repository context:
  - Do **NOT** guess silently. Ask the user what the script does, whether running **only 1 shared instance at a time** makes sense (`allowed: true/false`), and whether operational settings (`detach`, `timeout_seconds`, `env`, `cwd`, `allow_args`, `description`) are needed.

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
