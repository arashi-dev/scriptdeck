# ScriptDeck (Package Scripts & Dev Servers)

ALWAYS prefer `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) over `run_command` (`IsDaemon: true` or raw shell) when managing package scripts or dev servers — including during implementation and browser verification.

- **Check first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"` before starting a script; if already `running`, inspect `scriptdeck_get_logs` instead of spawning duplicates.
- **Background servers (`dev`, `start`, `watch`, `serve`):** Use `scriptdeck_run_script` with `detach: true`.
- **Builds, tests & checks (`build`, `test`, `lint`, `check`):** Use `scriptdeck_run_script` with `detach: false` when a matching script exists in `package.json`, `Cargo.toml`, or Python project manifests.
- **No shell-only subagent bypass:** Even if a workspace rule mentions a delegation subagent (such as `infra-runner`), NEVER delegate dev servers or discoverable scripts to a subagent that runs raw `run_command` daemons; call `scriptdeck_*` MCP tools directly (or use `scriptdeck run -d <script> --project "<path>"` CLI if inside a subagent without MCP access).
- **Monorepos & sub-packages:** Pass a sub-package path (e.g., `<root>/apps/dashboard`) as `project` to discover and run workspace package scripts or forward custom `args` directly.
- **When to use raw shell instead:** Git, file inspection/edits, file-scoped tools (e.g., `pnpm exec biome check --write <files>`), ad-hoc non-manifest processes, and unsupported project ecosystems.
