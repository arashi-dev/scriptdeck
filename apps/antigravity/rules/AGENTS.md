# ScriptDeck (Package Scripts & Dev Servers)

ALWAYS prefer `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_restart_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`, `scriptdeck_send_input`, `scriptdeck_list_projects`) over `run_command` (`IsDaemon: true` or raw shell) when managing allowed package scripts or dev servers — including during implementation and browser verification.

- **MCP only (no CLI):** Interact with ScriptDeck exclusively via `scriptdeck_*` MCP tools. Never invoke `scriptdeck` CLI commands as a substitute for MCP.
- **Check policy first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"`.
  - If `enabled: false` in `.scriptdeck.yaml`: ScriptDeck is disabled for this project; use standard shell tools instead.
  - If a script has `allowed: false`: do NOT run it through ScriptDeck or change `.scriptdeck.yaml` on your own; run directly in shell only when appropriate and permitted by the user.
  - If a script is already `running`, inspect `scriptdeck_get_logs` instead of spawning duplicates.
- **Config defaults & overrides:** `scriptdeck_run_script` applies per-script config defaults (`detach`, `timeout_seconds`, `pty`, `args`). Override `detach` (`true` for servers/watchers, `false` for builds/tests) only when needed. Never invoke `scriptdeck_set_config` autonomously unless explicitly executing user-approved setup (such as `/scriptdeck-setup`).
- **Monorepos & sub-packages:** Pass a sub-package path (e.g., `<root>/apps/dashboard`) as `project` to target sub-package scripts directly.
- **When to use raw shell instead:** Git, file inspection/edits, file-scoped tools, ad-hoc non-manifest commands, and projects/scripts marked `enabled: false` or `allowed: false`.
