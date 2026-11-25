---
name: scriptdeck
description: Universal script & task runner platform for AI agents. Use when asked to run package scripts (dev, build, test, lint, start), launch background dev servers, inspect live logs, or manage workspace processes without blocking turns.
allowed-tools:
  - scriptdeck_list_scripts
  - scriptdeck_run_script
  - scriptdeck_get_logs
  - scriptdeck_stop_script
  - scriptdeck_send_input
---

# ScriptDeck Agent Skill

ScriptDeck is the supervised execution engine for package scripts and background tasks across workspace projects.

> **MCP Server Name:** `scriptdeck`
> - Call tools directly on MCP server `scriptdeck` (e.g. via `call_mcp_tool` with `ServerName: "scriptdeck"` or native `mcp_scriptdeck_*`).
> - **Always check first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"` before starting any script. If the script is already `running`, inspect it with `scriptdeck_get_logs` instead of spawning a duplicate process (or stop it first with `scriptdeck_stop_script` if restarting).
> - **CLI fallback (only if MCP server is unavailable):** `scriptdeck ls --project "<path>"`, `scriptdeck run -d <script>`, `scriptdeck ps -a --json`, `scriptdeck logs <script> --no-color`, `scriptdeck stop <script>`.

## When to Use ScriptDeck vs Raw Shell

- **USE SCRIPTDECK FOR:**
  - Launching background services (e.g. `dev`, `start`, `watch`, `serve`).
  - Executing test suites (`test`, `vitest`, `jest`) and builds (`build`, `compile`) where exit code and output tail are needed cleanly.
  - Viewing or searching script output logs without dumping thousands of lines of raw terminal text.
  - Stopping or terminating background servers cleanly without leaving orphaned zombie processes.
- **DO NOT USE SCRIPTDECK FOR:**
  - Ad-hoc file operations (e.g. `mkdir`, `git status`, `ls`, `cat`). Use standard file or shell tools for those.

---

## Tool Reference

> **Tip (`project` parameter):** Pass the active workspace absolute path (e.g. `"/path/to/repo"`) or project name as `project` whenever targeting a specific workspace or running from a global MCP session.

### 1. `scriptdeck_list_scripts`
Discover all runnable scripts in the project with their current status (`idle`, `running`, `exited`, `needs_interaction`).
```json
{
  "project": "/path/to/workspace" // optional (defaults to server working directory)
}
```

### 2. `scriptdeck_run_script`
Execute a script with explicit control over background vs synchronous execution:

- **Background Services & Dev Servers (`detach: true`)**:
  Spawns immediately in the daemon and returns in <500ms.
  ```json
  {
    "script": "dev",
    "detach": true,
    "project": "frontend"
  }
  ```

- **Builds, Tests & Linters (`detach: false`)**:
  Waits for the process to exit and returns exit code, duration, and output tail in a single response.
  ```json
  {
    "script": "test",
    "detach": false,
    "timeout_seconds": 60
  }
  ```

### 3. `scriptdeck_get_logs`
Fetch the recent output lines of a script. Output is automatically stripped of ANSI escape sequences to minimize token usage.
```json
{
  "script": "dev",
  "lines": 50,
  "strip_ansi": true
}
```

### 4. `scriptdeck_stop_script`
Terminate a running script and its entire child process tree.
```json
{
  "script": "dev"
}
```

### 5. `scriptdeck_send_input`
Deliver interactive stdin keystrokes (e.g. `"y\n"` or menu navigation) to interactive scripts.
```json
{
  "script": "setup",
  "input": "y\n"
}
```

---

## Standard Agent Workflows

### Recipe A: Launch Dev Server and Verify Ready
1. Call `scriptdeck_run_script` with `script: "dev"`, `detach: true`.
2. Wait a moment or check logs using `scriptdeck_get_logs(script="dev", lines=30)`.
3. Confirm the server printed its listening URL (e.g. `http://localhost:3000`).

### Recipe B: Run Test Suite and Handle Failures
1. Call `scriptdeck_run_script` with `script: "test"`, `detach: false`.
2. Inspect the returned `exitCode` and `outputTail`.
3. If `exitCode !== 0`, review the error details in `outputTail` and address code fixes.

### Recipe C: Multi-Project Monorepo Targeting
1. Call `scriptdeck_list_scripts` to locate available packages.
2. Pass `project: "<package-name-or-folder>"` when executing scripts.
