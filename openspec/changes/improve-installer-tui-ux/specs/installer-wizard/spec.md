# Spec Delta

## Purpose

Defines an inline terminal wizard for interactive ScriptDeck installation and reconfiguration, providing clear descriptions, arrow-driven selection controls, upfront question collection, pre-filled re-runs, and consistent non-interactive automation across all entrypoints.

## ADDED Requirements

### Requirement: Upfront sequential setup wizard without post-choice confirmation gate
Interactive setup SHALL collect all configuration choices up front in an inline terminal wizard before writing launchers, plugin files, MCP entries, skills, or rules, support stepping back to revise earlier answers, and start installation immediately once the final choice is confirmed.

#### Scenario: Completing upfront choices triggers immediate installation
- **WHEN** a user confirms Step 1, Step 2, and Step 3 in an interactive terminal
- **THEN** setup SHALL proceed directly to applying integrations in sequential numbered steps without displaying an extra confirmation summary screen

#### Scenario: Stepping backward during the wizard
- **WHEN** a user presses `Backspace` or `Esc` on Step 2 or Step 3
- **THEN** the wizard SHALL return to the previous step with prior selections preserved

#### Scenario: Skipping global rules step when no selected client supports rules
- **WHEN** the user confirms zero clients or only clients without global rule file support in Step 1
- **THEN** setup SHALL skip Step 3 and note that global rules were skipped because no selected tool supports instruction files

### Requirement: Interactive multi-select AI client picker with capability hints and inspection toggle
Step 1 SHALL present detected AI coding clients in an inline multi-select list showing each client's integration scope and keyboard controls (`Up`/`Down`, `Space`, `a`, `Enter`), plus an `[s]` toggle to inspect undetected clients and their checked locations as read-only entries.

#### Scenario: Toggling detected clients with keyboard controls
- **WHEN** Step 1 renders in an interactive terminal with detected AI clients
- **THEN** detected clients SHALL be navigable with arrow or `j`/`k` keys, toggleable with `Space` or `a`, and annotated with the integrations they will receive

#### Scenario: Inspecting undetected clients without creating directories
- **WHEN** the user toggles `[s]` (`show all`) during Step 1
- **THEN** undetected clients SHALL appear in a read-only section displaying the detection paths checked, without allowing selection or creating directories for uninstalled tools

#### Scenario: Handling zero detected AI clients cleanly
- **WHEN** no supported AI clients are detected on the machine
- **THEN** Step 1 SHALL inform the user that no AI tools were found, continue installing the CLI and runtime, and explain how to re-run `scriptdeck setup` later

### Requirement: Descriptive single-select prompts for script permission and global rules
Steps 2 and 3 SHALL present arrow-navigable single-select option cards with plain-language explanations for AI default script permission and global MCP-first agent rules instead of raw `[Y/n]` text prompts.

#### Scenario: Choosing default AI script permission in Step 2
- **WHEN** Step 2 prompts for default AI script permission
- **THEN** the wizard SHALL let the user choose between allowing scripts by default (Recommended) and requiring an explicit allowlist, while stating that manual IDE and TUI runs always remain allowed

#### Scenario: Choosing global MCP-first rules in Step 3
- **WHEN** Step 3 prompts for global AI rules
- **THEN** the wizard SHALL let the user choose between enabling global rules (Recommended) and skipping them, while stating that managed blocks are written only to user-global client files and never modify repositories

### Requirement: Pre-filled wizard on interactive re-runs
Interactive setup (`scriptdeck setup`, `scriptdeck setup-agent`, and interactive OS or `npx` installers) SHALL always display the wizard pre-populated with any preferences already saved in `~/.scriptdeck/config.yaml`, while `scriptdeck update` SHALL continue syncing integrations silently.

#### Scenario: Re-running setup interactively with saved config
- **WHEN** a user runs `scriptdeck setup` interactively when `~/.scriptdeck/config.yaml` already contains `selected_agents`, `defaults.allowed`, and `global_rules_enabled`
- **THEN** the wizard SHALL walk all applicable steps pre-filled with the saved selections so the user can review or change them

#### Scenario: Running automated update with saved config
- **WHEN** `scriptdeck update` runs after an initial installation
- **THEN** it SHALL synchronize integrations using saved preferences without opening interactive setup prompts

### Requirement: Non-interactive automation via `--yes` and explicit flags
The `--yes` / `-y` flag SHALL accept all setup defaults non-interactively without prompting, while combining cleanly with `--agents`, `--default-allowed`, `--no-default-allowed`, `--global-rule`, and `--no-global-rule`, and non-TTY invocations SHALL apply defaults safely without hanging.

#### Scenario: Running setup with `--yes` in an interactive terminal
- **WHEN** a user executes setup with `--yes` or `-y`
- **THEN** setup SHALL skip all interactive prompts and apply defaults (all detected clients or saved `selected_agents`, `defaults.allowed: true`, and `global_rules_enabled: true`) unless overridden by specific flags

#### Scenario: Combining `--yes` with explicit policy overrides
- **WHEN** a user executes setup with `--yes --agents antigravity,claude --no-default-allowed --no-global-rule`
- **THEN** setup SHALL run non-interactively using only the specified clients, `defaults.allowed: false`, and `global_rules_enabled: false`

### Requirement: Piped shell TTY recovery, CLI alias, and unified installation output
Shell installers, the `npx` bootstrapper, and the CLI SHALL preserve interactive setup under piped `curl | sh` when a terminal is attached, expose `scriptdeck setup-agent` as an alias for `scriptdeck setup`, and emit consistent sequential progress without duplicate completion banners.

#### Scenario: Running shell installer via curl pipe in a terminal
- **WHEN** `install.sh` executes via a piped command while `stdout` is attached to a terminal and `/dev/tty` is readable
- **THEN** setup SHALL bind keyboard input to `/dev/tty` so the user can interact with the inline wizard normally

#### Scenario: Invoking scriptdeck setup-agent from the CLI
- **WHEN** a user runs `scriptdeck setup-agent`
- **THEN** the CLI SHALL route the command to the same setup workflow as `scriptdeck setup` instead of treating `setup-agent` as a project script name

#### Scenario: Presenting clean sequential apply and completion output
- **WHEN** an outer installer (`install.ps1`, `install.sh`, or `npx scriptdeck`) hands off to setup
- **THEN** output SHALL avoid raw multi-line hash noise and duplicate completion banners, ending with a single unified summary of installed version, configured tools, and next commands
