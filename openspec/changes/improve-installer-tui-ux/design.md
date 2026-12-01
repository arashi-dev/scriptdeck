# Design

## Context

`scripts/setup-agent.ts` currently drives interactive setup through `node:readline/promises`, interleaving file mutations (`launchers`, plugin copy, MCP writes, skills) with three scattered prompts and skipping all prompts whenever `~/.scriptdeck/config.yaml` already exists. All runtime artifacts compile under TypeScript 7 (`tsconfig.base.json` with `strict`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`) into a single root `dist/` and are packaged by `scripts/package-release.ts`, which intentionally ships only pure/pre-bundled runtime dependencies (`ws`, `yaml`, `node-pty`). See `proposal.md` for motivation and `specs/installer-wizard/spec.md` for behavioral contracts.

## Goals / Non-Goals

**Goals:**
- Deliver a responsive, scrollback-preserving inline ANSI wizard (`apps/cli/src/inline-prompts.ts`) with zero new npm dependencies, matching the raw-mode conventions and testability of `apps/cli/src/tui.ts`.
- Collect all setup choices up front (`Step 1` clients -> `Step 2` `defaults.allowed` -> `Step 3` global rules) with back navigation (`Backspace`/`Left`/`Esc`) and immediate installation after Step 3.
- Support pre-filled interactive re-runs (`scriptdeck setup` / `scriptdeck setup-agent`) while keeping existing `setup-agent.ts` helper functions (`resolveSelectedAgents`, `resolveDefaultAllowed`, `configureGlobalAgentRules`) backward-compatible for unit callers and `scriptdeck update`.
- Ensure `curl ... | sh` stays interactive when attached to a terminal and eliminate duplicate banners across `install.ps1`, `install.sh`, `packages/scriptdeck-npm`, and `setup-agent.ts`.

**Non-Goals:**
- Switching the installer to a full-screen alternate-buffer UI (`\x1b[?1049h`) — scrollback preservation was selected instead.
- Adding third-party prompt frameworks (`@clack/prompts`, `inquirer`, `ink`) to the staged release bundle.
- Allowing users to force-create directories for undetected AI clients during Step 1 (preserves the zero-orphan-directories rule).
- Changing how `agent-catalog.ts` detects whether each of the 9 clients is installed.

## Decisions

### 1. Zero-Dependency Inline ANSI Prompt Engine in `apps/cli/src/inline-prompts.ts`
- **Choice**: Implement reusable inline raw-mode prompt primitives (`runMultiSelectPrompt`, `runSingleSelectPrompt`, plus pure `render*` / `handle*Key` state helpers and step-rail formatting) in `apps/cli/src/inline-prompts.ts`, loaded dynamically by `scripts/setup-agent.ts` via `importFirstAvailable` alongside `agent-catalog.ts` and `agent-rules.ts`.
- **Rationale**:
  - `scripts/package-release.ts` already copies all compiled `dist/apps/cli` files into staged releases, so no new packaging rules or third-party dependencies are required.
  - Keeping terminal raw-mode logic inside `apps/cli` avoids pulling TTY UI code into `@scriptdeck/shared` (which is also imported by browser/Antigravity bundles).
  - Separating pure state/render functions mirrors `apps/cli/src/tui.ts` and `apps/cli/tests/tui.test.ts`, enabling deterministic unit tests without mocking a physical terminal.
- **Alternatives considered**:
  - *Adding `@clack/prompts`*: Clean visuals, but introduces external dependency tree copying into `package-release.ts` and smoke tests, and diverges from `tui.ts`'s zero-dependency architecture.
  - *Full-screen alternate buffer (`\x1b[?1049h`)*: Would wipe download/checksum context from outer installers and feel heavier than necessary for a 3-step setup.
- **Terminal Rendering Mechanics**:
  - Track the rendered visual row count accounting for line wrapping at `stdout.columns` (stripping ANSI SGR codes before measuring visible line width).
  - On each redraw, move cursor up `renderedRows - 1` lines (`\r\x1b[<N>A\x1b[0J`) and reprint the active prompt block; on confirm, overwrite the active block with a compact 1-line summary (`[ok] AI coding tools: Antigravity, Claude Code`) and advance.
  - Always hide cursor (`\x1b[?25l`) during raw mode and restore cursor (`\x1b[?25h`) and `setRawMode(false)` in `finally` and `Ctrl+C` handlers.

### 2. Upfront 3-Step Wizard State Machine with Back Navigation & Skip Rules
- **Choice**: Refactor `setupAgent()` to resolve choices in an upfront wizard loop (`step = 0 | 1 | 2`) before performing any writes (`writeCurrentManifest`, `ensureStagedLaunchers`, `writeGlobalInstallerPrefs`, `syncStagedIntegrations`, `applyRules`):
  - **Step 1 (Multi-select)**: Populates detected clients from `buildAgentCatalog()`. Initial selection uses `--agents` flag if provided, otherwise saved `selected_agents` from `config.yaml` (when non-null), otherwise all detected clients. Each row displays capability tags derived from catalog metadata (`IDE plugin`, `daemon sidecar`, `MCP`, `skills`, `rules`). Pressing `s` toggles a read-only `"Not detected"` section listing remaining clients and their checked `detectHint` paths. If `0` clients are detected, Step 1 displays a clear informational note and proceeds cleanly to CLI/runtime setup without hanging.
  - **Step 2 (Single-select)**: Presents two descriptive radio cards for `defaults.allowed` (`Allow scripts by default (Recommended)` vs `Require explicit allowlist (Stricter)`), explicitly noting that manual IDE and TUI runs always work regardless of this setting.
  - **Step 3 (Single-select)**: Presents two descriptive radio cards for `global.global_rules_enabled` (`Enable global rules (Recommended)` vs `Skip global rules`), explaining that changes only touch user-global client files (`<!-- scriptdeck:start -->`) and never repositories. If `selectedAgents.length === 0` or no chosen detected client has `rule !== null`, Step 3 is skipped automatically with a single status line.
- **Back Navigation**: Pressing `Backspace`, `Left` (`\x1b[D`), or bare `Esc` (`\x1b`) on Step 2 or Step 3 returns to the prior active step (jumping back over skipped Step 3 is unnecessary since execution begins right after confirming the last active step) while preserving current wizard selections.
- **Compatibility with Existing Helper APIs**:
  - `setupAgent()` sets `forcePrompt: true` automatically when running interactively without `--yes` (so `scriptdeck setup` always walks the pre-filled wizard), while individual helper exports (`resolveSelectedAgents`, `resolveDefaultAllowed`, `configureGlobalAgentRules`) retain their existing saved-config reuse semantics when called standalone without `forcePrompt: true` (preserving existing unit tests and `syncStagedIntegrations()` behavior during `scriptdeck update`).

### 3. `--yes` Semantics, `setup-agent` Alias, and `/dev/tty` Piped Shell Support
- **Choice**:
  - **`parseSetupArgs` (`--yes` / `-y`)**: Add `yes: boolean` to the parsed result. When `yes` is `true`, `setupAgent()` runs non-interactively using defaults (or saved/explicitly overridden flags), and `globalRule` continues defaulting to `true` when neither `--global-rule` nor `--no-global-rule` is specified (preserving existing tests expecting `-y` to enable global rules).
  - **`setup-agent` CLI alias**: Add `'setup-agent'` alongside `'setup'` in `RESERVED_COMMANDS` and the command `switch` inside `apps/cli/src/cli.ts`, avoiding accidental project-script lookup when users run `scriptdeck setup-agent` from `README.md`.
  - **`/dev/tty` Recovery**: In `scripts/install.sh`, reattach `< /dev/tty` when running `setup-agent.js` if `stdin` is not a TTY (`[ ! -t 0 ]`), `stdout` is a TTY (`[ -t 1 ]`), and `/dev/tty` is readable (`[ -r /dev/tty ]`). Additionally, in `apps/cli/src/inline-prompts.ts` (POSIX only), if `!process.stdin.isTTY && process.stdout.isTTY`, attempt to open `/dev/tty` via `fs.openSync('/dev/tty', 'r')` + `new tty.ReadStream(fd)` and close the descriptor cleanly on exit, falling back silently to non-interactive defaults in headless environments.

### 4. Unified Bootstrapper Handoff & Sequential Apply Progress
- **Choice**: Pass lightweight context environment variables (`SCRIPTDECK_INSTALLER_SOURCE=ps1|sh|npm`, `SCRIPTDECK_PATH_UPDATED=1|0`) from `install.ps1`, `install.sh`, and `packages/scriptdeck-npm/src/index.ts` into `setup-agent.js`:
  - Outer bootstrappers emit concise download + SHA-256 verification status (omitting full 64-char hashes on normal success) and drop their duplicate trailing `Installed v...` banners.
  - `setup-agent.js` runs all apply mutations in a deterministic sequential list (only numbering/rendering steps that actually run, e.g., omitting Antigravity plugin/sidecar lines cleanly when Antigravity is not selected) and finishes with one unified completion summary tailored to how the user installed (`PATH` reload note when `SCRIPTDECK_PATH_UPDATED=1` or `npx` usage note when run via `npm`).

## Risks / Trade-offs

- **ANSI Cursor-Up Wrapping Drift on Narrow Terminals** → Measure wrapped physical row counts against `stdout.columns` (clamped safely) after stripping ANSI escape codes, and truncate long hint lines to terminal width before printing.
- **Leaked Raw Mode or Hidden Cursor on Ctrl+C / Errors** → Wrap every interactive prompt in `try / finally` restoring `setRawMode(false)` and `\x1b[?25h`, and handle `\x03` (`Ctrl+C`) explicitly in raw mode to restore terminal state before exiting.
- **Unreadable `/dev/tty` in Non-Interactive CI Containers** → Guard `/dev/tty` probing in both `install.sh` (`[ -r /dev/tty ]`) and Node (`try { fs.openSync('/dev/tty', 'r') } catch`) so headless runs immediately fall back to non-TTY defaults without throwing.
- **Staged Mock Tests Out of Sync with New CLI Module** → Update `scripts/tests/install-scripts.test.ts` to transpile `apps/cli/src/inline-prompts.ts` into its mock payload alongside `agent-rules.ts` and `agent-catalog.ts`, and verify `scripts/package-release.ts` out-of-repo smoke check imports `setup-agent.js` cleanly.
