# Tasks

## 1. Multi-Ecosystem Discovery Providers (@scriptdeck/core)

- [x] 1.1 Refactor script discovery into a modular provider registry (`ScriptDiscoveryRegistry`) and verify existing Node.js tests continue to pass
- [x] 1.2 Implement `CargoProvider` to parse `Cargo.toml` and `.cargo/config.toml` aliases, and verify with unit tests
- [x] 1.3 Implement `PythonProvider` to parse `pyproject.toml` and `requirements.txt`, and verify with unit tests
- [x] 1.4 Expose aggregated multi-ecosystem scripts over `GET /api/scripts` and verify response schema includes runner, source, and command metadata

## 2. Core Daemon PTY & Process Tree Lifecycle (@scriptdeck/core)

- [x] 2.1 Add `node-pty` dependency and update `ProcessManager` to allocate master pseudo-terminals for running scripts
- [x] 2.2 Implement WebSocket terminal streaming channel for raw PTY data and resize events, verified with integration tests
- [x] 2.3 Implement robust recursive process-tree termination (`tree-kill`) for `stop` command, verified by terminating processes with spawned children
- [x] 2.4 Add `GET /api/health` and `POST /api/daemon/stop` endpoints to `@scriptdeck/core` for daemon lifecycle management

## 3. CLI Package Scaffolding & Daemon Auto-Start (apps/cli)

- [x] 3.1 Initialize `apps/cli` package with `package.json`, bin entry (`bin/scriptdeck.js`), and workspace dependencies, verifying package builds with turbo
- [x] 3.2 Implement daemon health check and background auto-spawner that launches `@scriptdeck/core` if inactive, verified via CLI probe
- [x] 3.3 Implement `scriptdeck daemon [status|stop]` commands and verify manual stop behavior

## 4. CLI Discovery and Process Monitoring Commands

- [x] 4.1 Implement `scriptdeck ls` with ASCII table output and `--json` flag, verifying output against test fixtures
- [x] 4.2 Implement `scriptdeck ps` with directory filtering, colored statuses, and `-a` multi-project mode displaying absolute directory paths in the first column
- [x] 4.3 Add `--json` flag to `scriptdeck ps` verifying machine-readable schema for AI agents
- [x] 4.4 Implement `scriptdeck logs <script>` with buffered ring-buffer display, `-f` live tailing, and `--no-color` ANSI stripping

## 5. CLI Execution & Interactive Terminal Control

- [x] 5.1 Implement `scriptdeck run [-d] <script> [args...]` and shortcut `scriptdeck <script> [args...]` with transparent argument forwarding, verified by running test scripts
- [x] 5.2 Implement `scriptdeck attach <script>` with raw terminal mode, PTY IO forwarding, window resize propagation, and `Ctrl+P, Ctrl+Q` detach handling
- [x] 5.3 Implement `scriptdeck exec <script> <command...>` to run one-off commands inside the script's directory and environment
- [x] 5.4 Implement `scriptdeck send <script> "<input>"` and `scriptdeck stop <script> [-f]`, verified by driving interactive prompts headlessly

## 6. End-to-End Verification

- [x] 6.1 Run full monorepo lint and tests (`pnpm test`) across core, cli, and shared packages
- [x] 6.2 Execute end-to-end integration scenarios verifying multi-project discovery, background execution, log tailing, attach/detach, and daemon shutdown
