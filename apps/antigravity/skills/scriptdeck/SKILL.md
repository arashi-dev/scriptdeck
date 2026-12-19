---
name: scriptdeck
description: Universal script & task runner platform for AI agents. Use via scriptdeck MCP tools INSTEAD OF run_command(IsDaemon=true) or raw shell whenever launching allowed background dev servers/watchers (including for browser verification), running matching package scripts (dev, build, test, lint, check, start), inspecting live logs, or managing workspace processes without blocking turns.
allowed-tools:
  - scriptdeck_list_scripts
  - scriptdeck_run_script
  - scriptdeck_restart_script
  - scriptdeck_get_logs
  - scriptdeck_stop_script
  - scriptdeck_send_input
  - scriptdeck_list_projects
  - scriptdeck_get_config
---

# ScriptDeck Agent Skill

ScriptDeck is the supervised execution engine for package scripts and background tasks across workspace projects.

> **MCP-Only Control Plane (`scriptdeck`):**
> - Always use `scriptdeck_*` MCP tools directly (e.g., via `call_mcp_tool` with `ServerName: "scriptdeck"` or native `mcp_scriptdeck_*`). Do NOT run `scriptdeck` CLI commands as an AI agent.
> - **Check policy & status first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"` before starting any script.
>   - If `enabled === false`: ScriptDeck is disabled for this project; fall back to standard tools.
>   - If `allowed === false`: This script is excluded from ScriptDeck's 1-at-a-time singleton runner (e.g., non-deterministic or multi-instance utilities). Run it directly in raw shell when needed; do NOT run via ScriptDeck or call `scriptdeck_set_config` autonomously to change it.
>   - `allowed: true` selects ScriptDeck as the runner rather than waiving normal user confirmation before running side-effecting scripts (e.g., `deploy`, `db:reset`).
>   - If `status === "running"`: Inspect with `scriptdeck_get_logs` instead of spawning duplicates (or use `scriptdeck_restart_script` / `scriptdeck_stop_script`).

## When to Use ScriptDeck vs Raw Shell

- **USE SCRIPTDECK MCP FOR (when `enabled !== false` and `allowed !== false`):**
  - Launching background services and dev servers (`dev`, `start`, `watch`, `serve`) — `scriptdeck_run_script` inherits `detach` from `.scriptdeck.yaml` (or pass `detach: true`).
  - Executing package test suites, builds, and linters (`test`, `build`, `lint`, `check`).
  - Viewing stripped, bounded script output via `scriptdeck_get_logs` without flooding context.
  - Restarting (`scriptdeck_restart_script`) or stopping (`scriptdeck_stop_script`) process trees cleanly.
  - Checking active cross-workspace processes via `scriptdeck_list_projects`.
- **DO NOT USE SCRIPTDECK FOR:**
  - Ad-hoc file operations and VCS commands (`mkdir`, `git status`, `rg`).
  - File-scoped invocations not defined as package scripts (e.g., `biome check --write <files>`).
  - Projects with `enabled: false` or scripts with `allowed: false` in `.scriptdeck.yaml` (run those directly in raw shell when needed).

---

## Tool Reference

> **Tip (`project` parameter):** Pass the active workspace absolute path (e.g., `"/path/to/repo"` or `"/path/to/repo/apps/web"`) as `project`.

### 1. `scriptdeck_list_scripts`
Discover scripts with execution status, singleton-runner policy (`allowed`, `allowedSource`), `description`, and effective defaults (`detach`, `timeout_seconds`, `pty`, `args`).

### 2. `scriptdeck_run_script` & `scriptdeck_restart_script`
Execute or restart an allowed script. Omitted `detach`, `timeout_seconds`, and `pty` inherit from `.scriptdeck.yaml` -> `~/.scriptdeck/config.yaml`. Locked configuration fields (`allowed`, `enabled`, `env`, `cwd`, `allow_args`) cannot be overridden at call time.

### 3. `scriptdeck_get_logs`
Fetch recent output lines (`lines` and `strip_ansi` inherit from config when omitted).

### 4. `scriptdeck_stop_script` & `scriptdeck_send_input`
Terminate a running process tree or send interactive stdin (`"y\n"`, prompt answers).

### 5. `scriptdeck_list_projects` & `scriptdeck_get_config`
List known projects / active processes across workspaces (`scriptdeck_list_projects`) or inspect effective and raw `.scriptdeck.yaml` settings (`scriptdeck_get_config`).

### 6. Native Antigravity UI (`sidecar://scriptdeck/` & `scriptdeck_command_deck`)
When the user asks to open or view the ScriptDeck UI in Antigravity, you can link to `[ScriptDeck](sidecar://scriptdeck/)` (opens the native Sidecar Aux Pane, automatically pinning the active chat's project when Antigravity passes `conversationId`), link directly to a specific project via `[ScriptDeck](sidecar://scriptdeck/?project=<workspace-absolute-path>)` (pins that workspace as the sticky first tab), or invoke `scriptdeck_command_deck` (renders the interactive MCP App deck in the Antigravity sidebar or aux pane).
