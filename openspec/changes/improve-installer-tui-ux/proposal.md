# Proposal

## Why

The current ScriptDeck installer (`scripts/setup-agent.ts` and the outer OS/npm bootstrappers) mixes execution output with fragmented `readline` prompts, asks technical `[Y/n]` questions with jargon (such as `.scriptdeck.yaml (defaults.allowed)?`), interrupts installation midway at Step 5 for global rules, hides undetected AI tools, silently skips all prompts on `scriptdeck setup` re-runs, and loses interactivity when piped via `curl ... | sh`. Users need a clear, straightforward, TUI-like setup flow with arrow-driven choice selectors, human-friendly explanations, and consistent behavior across first installs and reconfigurations.

## What Changes

- **Inline ANSI Step Wizard (`setup-agent` & CLI `setup`)**:
  - Replace the line-by-line `readline` number-toggling and `[Y/n]` prompts with a zero-dependency inline ANSI wizard supporting arrow-key (`Up`/`Down`, `j`/`k`) navigation, `Space` multi-select toggles, `Enter` confirmation, `Backspace`/`Esc` step-back navigation, and terminal width-safe in-place redraws.
  - Consolidate all interactive questions **up front** before modifying any files or configs, then execute and stream clean sequential progress steps with a single completion block (applying immediately upon completing Step 3 with no extra confirmation screen).
- **Clearer Questions, Descriptions, and Choice Selection**:
  - **Step 1 (AI Coding Tools — multi-select)**: Show detected clients pre-checked (or restored from saved `selected_agents` on re-run) with concise capability tags (e.g., IDE plugin, daemon sidecar, MCP, skills, rules), a muted summary of undetected tools, and an `[s]` (`show all`) toggle to inspect all 9 cataloged clients and the paths checked (keeping undetected tools read-only so uninstalled tools never receive orphan directories).
  - **Step 2 (Default AI Script Permission — single-select cards)**: Replace the raw `defaults.allowed [Y/n]` prompt with descriptive single-select options explaining the difference between AI agent defaults and manual IDE/TUI runs (which always work).
  - **Step 3 (Global AI Rules — single-select cards)**: Move global rules selection upfront before file writes, explain what managed `<!-- scriptdeck:start -->` blocks modify without touching repositories, and automatically skip Step 3 when none of the selected clients support global rule files.
- **Re-run, Automation Flag, and Bootstrapper Alignment**:
  - When `~/.scriptdeck/config.yaml` already exists, always open the 3-step wizard pre-filled with saved preferences during interactive `scriptdeck setup` / installer runs, while keeping `scriptdeck update` silent (`syncStagedIntegrations()`).
  - Align `--yes` / `-y` to accept all defaults non-interactively across all steps (rather than only toggling global rules) while preserving `--global-rule`, `--no-global-rule`, `--default-allowed`, `--no-default-allowed`, `--agents`, and non-TTY safe defaults.
  - Enable `/dev/tty` fallback for piped `curl ... | sh` installs (`scripts/install.sh` / wizard input) when `stdout` is a TTY so macOS/Linux one-liner users receive the interactive wizard.
  - Register `setup-agent` as a CLI command alias for `setup` in `apps/cli/src/cli.ts` (matching `README.md`), and streamline `install.ps1`, `install.sh`, and `packages/scriptdeck-npm` logs to remove duplicate end banners and noisy raw SHA-256 hex output.

## Capabilities

### New Capabilities

- `installer-wizard`: Zero-dependency inline ANSI step wizard for interactive ScriptDeck installation and reconfiguration (`install.ps1`, `install.sh`, `npx scriptdeck`, `scriptdeck setup`), covering upfront 3-step choice selection, capability hints and `[s]` undetected-client inspection, saved-preference prefill on re-runs, `--yes`/flag automation, `/dev/tty` piped shell support, and unified progress/completion reporting.

### Modified Capabilities

<!-- None under openspec/specs/ (existing unarchived setup capabilities live in prior change deltas). -->

## Impact

- `apps/cli`: Add zero-dependency inline ANSI wizard/prompt primitives (shared/reusable by `scripts/setup-agent.ts` and future CLI prompts), register `setup-agent` alias in `src/cli.ts`, update `printHelp()`, and add unit/render/key tests.
- `scripts`: Refactor `scripts/setup-agent.ts` around the 3-step wizard + sequential apply phase + `--yes` parsing + `/dev/tty` input handling; streamline `scripts/install.sh` and `scripts/install.ps1` output and TTY forwarding; update `scripts/tests/install-scripts.test.ts` and `apps/cli/tests/installer.test.ts` (plus verify `scripts/package-release.ts` bundles any new CLI helper module).
- `packages/scriptdeck-npm`: Streamline bootstrapper progress output in `src/index.ts` and note `PATH` / `scriptdeck` invocation clearly when staged via `npx`.
- `README.md`: Align CLI/installer usage documentation (`scriptdeck setup` / `setup-agent` and `--yes` behavior).
