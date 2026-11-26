# Design

## Context

ScriptDeck currently runs strictly from a cloned monorepo checkout (`package.json`, `apps/*`, `packages/shared`, `scripts/setup-agent.js`). Installing requires `pnpm`, `bun` (for `apps/antigravity/dist/ui-bundle.js`), and `turbo`, while `scripts/setup-agent.js` points Antigravity's `sidecar.json` and all MCP configs directly into the cloned source tree. Versions (`1.0.0`) are duplicated and hardcoded in multiple manifests and `apps/cli/src/cli.js`.

See [proposal.md](proposal.md) for motivation and capability boundaries, and `specs/{standalone-installer,self-update,release-pipeline}/spec.md` for behavioral contracts.

## Goals / Non-Goals

**Goals:**
- Single-command, zero-repo-clone installation (`irm .../install.ps1 | iex`, `curl -fsSL .../install.sh | sh`, `npx -y scriptdeck setup`) targeting `~/.scriptdeck/` with Node.js `>=18` as the only end-user prerequisite.
- Rate-limit-free, non-intrusive update awareness across Antigravity UI and interactive CLI, paired with 1-click UI and 1-command CLI upgrades that avoid Windows `EBUSY` file-lock races with Antigravity's `restart_policy: always` supervisor.
- Deterministic tag-driven release pipeline (`pnpm release` -> `v*` tag -> GitHub Actions CI + cross-platform release bundles + `latest.json` + npm `scriptdeck` wrapper) and maintainer documentation (`docs/RELEASING.md`).
- Caveman-styled `README.md` backed by automated Playwright showcase screenshots (`docs/screenshots/*.png`) covering both Antigravity UI surfaces and CLI/PTY terminal output.

**Non-Goals:**
- Compiling single-file OS executables (Node SEA / `bun build --compile`) that require Apple notarization or Windows Authenticode signing to avoid OS Gatekeeper/SmartScreen blocks.
- Supporting Node.js versions older than 18 (Node 18+ provides built-in `fetch`, `AbortSignal.timeout`, and modern ESM).
- Automatic silent background upgrades without explicit user click or `scriptdeck update` command.

## Decisions

### 1. Staged `~/.scriptdeck/` Runtime Layout & Stable Launchers
- **Choice**: Extract each release into `~/.scriptdeck/versions/<version>/` alongside two tiny stable entrypoint files in `~/.scriptdeck/` (`launch-core.mjs`, `launch-cli.mjs`) and `~/.scriptdeck/current.json` (`{ "version": "X.Y.Z", "updatedAt": ... }`), plus `~/.scriptdeck/bin/scriptdeck` (`.cmd` + POSIX shell shim).
- **Rationale**:
  - `sidecar.json` (`restart_policy: "always"`) points to `~/.scriptdeck/launch-core.mjs`, and all MCP configs (`mcp_config.json`, Claude, Cursor, Codex, Gemini CLI) point to `[process.execPath, "~/.scriptdeck/launch-cli.mjs", "mcp"]`.
  - When upgrading from `1.0.0` to `1.1.0`, `versions/1.1.0/` is extracted cleanly without touching `versions/1.0.0/` (preventing Windows `EBUSY` locks on `pty.node`). Flipping `current.json` atomically before stopping the old daemon guarantees that Antigravity's supervisor immediately boots `1.1.0` on restart—and MCP clients pick up `1.1.0` automatically without rewriting every agent config on every patch bump.
  - `~/.gemini/config/plugins/scriptdeck/` continues to receive a real directory copy (never symlinks/junctions) because Antigravity's Go plugin loader skips reparse points.
- **Alternatives Considered**:
  - *Global `npm install -g` direct execution*: Rejected for core runtime because `npm` overwrites files in-place (causing Windows lock failures while daemon/MCP runs) and requires `node-gyp` build toolchains on Linux for `node-pty`.
  - *Symlink `~/.scriptdeck/current`*: Rejected as the sole switch mechanism because Windows Developer Mode / elevation restrictions frequently block directory symlinks, whereas atomic `current.json` rename works identically across all OSes.

### 2. Hybrid Entrypoints Converging on One Installer Core
- **Choice**: Maintain `install.ps1` (Windows), `install.sh` (macOS/Linux), and a minimal zero-dependency npm package `packages/scriptdeck-npm` published as `scriptdeck` (`npx -y scriptdeck setup`). All three check Node.js `>=18`, fetch `latest.json`, download and SHA-256 verify the matching platform archive (`win32-x64.zip`, `win32-arm64.zip`, `darwin-x64.tar.gz`, `darwin-arm64.tar.gz`, `linux-x64.tar.gz`, `linux-arm64.tar.gz`), extract into `~/.scriptdeck/versions/<version>/`, update `current.json` + `~/.scriptdeck/bin`, and run the staged setup entrypoint (`launch-cli.mjs setup` / `setup-agent.js`).
- **Rationale**: Users get native one-liners AND familiar `npx -y scriptdeck setup` without duplicating provisioning logic.
- **Dev Mode Coexistence**: `setup-agent.js` detects whether it runs inside a repository checkout (`dev`) or `~/.scriptdeck/versions/<version>/` (`staged`). `pnpm run setup:agent` continues linking local source for contributors.

### 3. Self-Contained Bundle Structure & `node-pty` Packaging
- **Choice**: During release packaging, build `apps/antigravity/dist/ui-bundle.js` via `bun build`, materialize a single flat runtime bundle containing `core/`, `cli/`, `shared/`, `antigravity-plugin/`, and resolved production `node_modules` (`ws` + `node-pty` with prebuilt `pty.node` for the target OS/arch).
- **Rationale**: Eliminates `workspace:*` resolution issues, removes user dependency on `pnpm`/`bun`/`turbo`, and ships compiled `pty.node` for Linux alongside `node-pty`'s built-in Windows/macOS prebuilds. Note that `ProcessManager` already degrades cleanly to `child_process.spawn` if a native PTY cannot load.
- **Alternatives Considered**: Bundling `core` + `cli` into a single JS file with `esbuild`/`bun build`. Rejected because `node-pty` uses dynamic relative `require()` calls to locate `prebuilds/<platform>-<arch>/pty.node` and `winpty` helper binaries (`conpty.node`, `winpty-agent.exe`). Keeping real `node_modules/node-pty` in the staged archive avoids brittle native addon path patching.

### 4. Version Discovery, Update Check & Lock-Safe Upgrade Flow
- **Choice**:
  - Centralize version lookup in `packages/shared` (`getRuntimeVersion()` reading packaged manifest metadata) and pass build/package version cleanly to `apps/cli`, `apps/core` (`/api/health`), and `apps/antigravity` (`plugin.json` + injected UI state).
  - Fetch static `https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json` (served via GitHub Releases CDN, avoiding `api.github.com` 60/hr rate limits) with a 6-hour TTL cached at `~/.scriptdeck/state/update-check.json`.
  - Expose `GET /api/update/status` (optional `?refresh=1`) and `POST /api/update` in `apps/core/src/server.js`.
  - **1-Click UI Update sequence**:
    1. UI reads update availability via `/api/health` / `WS_EVENT_TYPES.SYNC` / `/api/update/status` and marks `#agy-global-deck-pill` + renders a banner in Popover & Command Deck (`Update to vX.Y.Z`).
    2. If `activeCount > 0` (scripts currently `running` or `needs_interaction`), clicking **Update** opens an inline confirmation step noting active tasks will stop; when `activeCount === 0`, clicking **Update** runs immediately.
    3. `POST /api/update` verifies `installMode === 'staged'`, downloads + SHA-256 verifies `versions/<new>`, refreshes `~/.gemini/config/plugins/scriptdeck`, skills, and `launch-*.mjs`, spawns a detached swapper process, and returns `{ ok: true, targetVersion }`.
    4. Detached swapper atomically updates `current.json`, tells Antigravity Language Server `ManageSidecar(SIDECAR_ACTION_RESTART)` (falling back to daemon stop + spawn if Antigravity LS isn't reachable), and exits.
    5. `AntigravityDaemonClient` adopts the restarted port and reconnects WS; new daemon injects updated `ui-bundle.js` via CDP and displays `"ScriptDeck updated to vX.Y.Z"`.
  - **CLI Notice & `scriptdeck update`**: Interactive commands print a single stderr line when cached state shows a newer version (never printed for `--json` or `scriptdeck mcp`). `scriptdeck update` runs the same checksummed download/extract/sync/swap and restarts the daemon only if it was already running.

### 5. Tag-Driven Release Automation & Manifest Format
- **Choice**:
  - `scripts/release.js` (`pnpm release <patch|minor|major|x.y.z> [--dry-run] [--no-push]`) enforces clean git state and passing `pnpm test`, bumps all workspace `package.json` files + `packages/scriptdeck-npm/package.json` + `apps/antigravity/plugin.json`, prepends grouped commit notes to `CHANGELOG.md`, commits `chore(release): vX.Y.Z`, and creates annotated tag `vX.Y.Z`.
  - `.github/workflows/release.yml` runs on `v*` tag push (and `workflow_dispatch`): tests -> matrix artifact builds (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-15` / `macos-13`, `windows-latest`) -> `latest.json` + `SHA256SUMS.txt` assembly -> GitHub Release creation -> `npm publish` for `packages/scriptdeck-npm` (`scriptdeck`).
  - `latest.json` schema:
    ```json
    {
      "version": "1.1.0",
      "tag": "v1.1.0",
      "publishedAt": "2026-11-26T00:00:00Z",
      "notesUrl": "https://github.com/arashi-dev/scriptdeck/releases/tag/v1.1.0",
      "platforms": {
        "win32-x64": { "url": "...", "sha256": "..." },
        "win32-arm64": { "url": "...", "sha256": "..." },
        "darwin-x64": { "url": "...", "sha256": "..." },
        "darwin-arm64": { "url": "...", "sha256": "..." },
        "linux-x64": { "url": "...", "sha256": "..." },
        "linux-arm64": { "url": "...", "sha256": "..." }
      }
    }
    ```

### 6. Automated Showcase Screenshot Pipeline & Caveman Docs
- **Choice**: Add a dev-only script `scripts/capture-screenshots.mjs` using Playwright (Chromium) to render four dark-mode showcase PNGs in `docs/screenshots/`:
  1. `sidebar-popover.png` — realistic Antigravity sidebar headers + live badges + project popover rendered using the real `apps/antigravity/src/injector/{styles,project-indicator,menu-popover}.js` modules.
  2. `command-deck.png` — Global Command Deck modal + sidebar status pill + update-available banner rendered from `command-deck.js`.
  3. `cli-terminal.png` — terminal window rendering real ANSI-colored output from `apps/cli/src/formatter.js` (`scriptdeck ls`, `scriptdeck ps -a`, `scriptdeck update`) with TTY colors enabled in the harness.
  4. `terminal-attach.png` — interactive PTY/log stream view (`scriptdeck attach dev` with live build logs, prompt interaction, and `Ctrl+P, Ctrl+Q` detach status bar).
- Rewrite `README.md` following Caveman style rules (short fragments, articles/filler removed, exact commands/URLs/tables preserved, embedded `docs/screenshots/*.png`, and link to `docs/RELEASING.md`).

## Risks / Trade-offs

- **Windows PATH update visibility in already-open shells** → After `install.ps1` updates the Windows User `PATH` registry entry and broadcasts `WM_SETTINGCHANGE`, existing terminal tabs will not see `scriptdeck` until reopened (or the user uses a new shell). Mitigation: update the current PowerShell session's `$env:Path` immediately inside `install.ps1` and print a clear note for other open shells.
- **GitHub Actions `linux-arm64` / `darwin-x64` runner availability** → Standard `ubuntu-24.04-arm` or macOS Intel runner labels can change on GitHub free tiers. Mitigation: verify runner labels in CI (`ubuntu-24.04-arm` for `linux-arm64`; `macos-15-intel` or cross-arch build via `node-pty` prebuild/target flag if needed) and retain `ProcessManager`'s `child_process.spawn` fallback if a platform archive runs on an unexpected ABI.
- **npm publishing auth (`NPM_TOKEN` vs OIDC Trusted Publisher)** → Pushing a tag before configuring npm auth in `arashi-dev/scriptdeck` would fail the final publish step. Mitigation: document exact setup in `docs/RELEASING.md` and run `npm publish` as a separate final job after the GitHub Release succeeds so GitHub Release artifacts remain unaffected even if npm auth isn't configured yet.
- **Antigravity Language Server unavailable during CLI `scriptdeck update`** → User may update from terminal while Antigravity is closed or restarting. Mitigation: `scriptdeck update` falls back gracefully to checking `daemon.json` / `/api/health`, stopping the running daemon via `/api/daemon/stop`, swapping `current.json`, and respawning core cleanly only if a daemon was running prior to update.

## Migration Plan

1. Existing contributors running `pnpm run setup:agent` keep working in `installMode: "dev"` without re-installing.
2. When ready to cut the first public release (`v1.0.0` or `v1.1.0`), maintainer configures `git remote add origin https://github.com/arashi-dev/scriptdeck.git` and npm credentials, runs `pnpm release ...`, pushes branch + tag, and verifies `.github/workflows/release.yml` produces all artifacts and `latest.json`.
3. Clean-up of old `~/.scriptdeck/versions/<old>` retains at most the previous 1 rollback version and prunes older ones automatically after successful upgrade.
