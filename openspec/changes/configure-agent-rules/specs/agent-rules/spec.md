# Spec Delta

## Purpose

Provides configurable, reversible management of ScriptDeck AI agent instruction rules across global user environments and individual repositories, paired with proactive skill trigger guidance so agents use ScriptDeck reliably without unwanted repository clutter.

## ADDED Requirements

### Requirement: Marker-scoped agent rule injection and removal
The system SHALL manage ScriptDeck guidance inside agent instruction files using explicit `<!-- scriptdeck:start -->` and `<!-- scriptdeck:end -->` delimiters so ScriptDeck's block can be inserted, updated, and removed idempotently without altering user-authored instructions.

#### Scenario: Upserting into an existing instruction file
- **WHEN** ScriptDeck enables its rule on an instruction file that already contains user-authored markdown
- **THEN** the existing user content SHALL be preserved intact and the `<!-- scriptdeck:start -->` ... `<!-- scriptdeck:end -->` block SHALL be appended (or replaced in place if already present)

#### Scenario: Disabling removes only ScriptDeck's block when other content exists
- **WHEN** ScriptDeck disables its rule on an instruction file that contains other non-whitespace content outside the markers
- **THEN** only the `<!-- scriptdeck:start -->` ... `<!-- scriptdeck:end -->` block and adjacent separator blank lines SHALL be removed and the file SHALL remain on disk

#### Scenario: Disabling removes an instruction file left empty
- **WHEN** ScriptDeck disables its rule on an instruction file and no non-whitespace content remains outside the removed marker block
- **THEN** the empty instruction file SHALL be deleted so repositories and directories remain clean

#### Scenario: Enforcing per-client size limits
- **WHEN** ScriptDeck targets a client instruction file with a documented size ceiling (such as Windsurf `global_rules.md` at 6,000 bytes) and upserting the block would exceed that ceiling
- **THEN** ScriptDeck SHALL skip writing that target with a clear warning instead of truncating user instructions

### Requirement: Concise, behavior-directing rule content
The managed ScriptDeck rule block SHALL explicitly instruct agents when to prefer ScriptDeck tools, how to target monorepo sub-packages, and when to fall back to standard shell commands.

#### Scenario: Agent guidance covers server startup, package scripts, and boundaries
- **WHEN** the managed rule block is written to a global or project instruction file
- **THEN** it SHALL direct agents to prefer `scriptdeck` (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) over background shell daemons (`run_command` with `IsDaemon: true`) for dev servers, watchers, and matching `package.json`/manifest scripts, explain passing workspace or monorepo sub-package paths as `project`, and instruct agents to keep using standard shell commands for git, file operations, file-scoped linters, and ad-hoc commands

### Requirement: Multi-agent global target detection
When managing global rules, the system SHALL detect installed AI agent environments from their existing user configuration directories and update only detected clients without creating configuration directories for uninstalled agents.

#### Scenario: Updating only installed global agents
- **WHEN** global rules are enabled on a machine where Antigravity/Gemini (`~/.gemini`) and Codex (`~/.codex`) exist, while OpenCode (`~/.config/opencode`) and Windsurf (`~/.codeium/windsurf`) do not exist
- **THEN** ScriptDeck SHALL update `~/.gemini/GEMINI.md` and `~/.codex/AGENTS.md` and SHALL NOT create `~/.config/opencode` or `~/.codeium/windsurf`

#### Scenario: Filtering targets explicitly
- **WHEN** the user passes `--target` with specific client tokens (e.g., `gemini,codex`)
- **THEN** only the selected detected targets SHALL be modified or inspected

### Requirement: Configurable first-setup global prompt and preference persistence
The agent environment setup script SHALL ask the user on first setup whether to enable the global ScriptDeck rule, persist their decision, and respect flags and non-interactive environments.

#### Scenario: Interactive first setup prompts and saves choice
- **WHEN** the setup script runs interactively in a TTY with no saved global rule preference and no explicit rule flags
- **THEN** it SHALL prompt the user (`[Y/n]`) whether to install the global ScriptDeck rule across detected AI agents, apply the rule if accepted, and persist `globalRulesEnabled` in `~/.scriptdeck/config.json`

#### Scenario: Subsequent setup runs honor saved preference
- **WHEN** the setup script runs again without explicit rule flags after `globalRulesEnabled` has already been saved as `false` (or disabled via CLI)
- **THEN** it SHALL NOT prompt again and SHALL NOT write the global ScriptDeck rule

#### Scenario: Explicit flags override saved state and support automation
- **WHEN** the setup script runs with `--global-rule` / `-y` / `--yes` or `--no-global-rule` / `-n` / `--no`
- **THEN** it SHALL apply or remove the global rule accordingly without prompting and persist the resulting `globalRulesEnabled` preference (failing with an error if conflicting yes/no flags are combined)

#### Scenario: Non-interactive first setup without flags fails safe
- **WHEN** the setup script runs in a non-TTY environment with no saved preference and no rule flags
- **THEN** it SHALL NOT hang waiting for stdin, SHALL leave global agent rule files untouched, and SHALL log instructions on enabling global or project rules later via `scriptdeck rules`

### Requirement: CLI rule management for project and global scopes
The `scriptdeck` CLI SHALL expose a `rules` command (`scriptdeck rules <enable|disable|status>`, with `add`/`remove` aliases) allowing users to inspect, enable, or disable ScriptDeck rules at either the project level or the global level at any time.

#### Scenario: Enabling project-level rule defaults to AGENTS.md
- **WHEN** the user runs `scriptdeck rules enable` (or `scriptdeck rules add`) in a repository without `--global`
- **THEN** ScriptDeck SHALL upsert its managed rule block into `<cwd>/AGENTS.md` (or `--project <dir>/AGENTS.md`) without creating `GEMINI.md` or `CLAUDE.md` unless `--target` requests them

#### Scenario: Enabling project-level rule for specific agent files
- **WHEN** the user runs `scriptdeck rules enable --target gemini,claude`
- **THEN** ScriptDeck SHALL upsert its managed rule block into `GEMINI.md` and `CLAUDE.md` inside the target project directory

#### Scenario: Disabling project-level rule cleans up target files
- **WHEN** the user runs `scriptdeck rules disable` (or `scriptdeck rules remove`) in a repository
- **THEN** ScriptDeck SHALL strip its managed block from `AGENTS.md` (and any `GEMINI.md` / `CLAUDE.md` containing the ScriptDeck marker block when targeted), deleting files that contain no remaining content

#### Scenario: Toggling global rules via CLI updates preference and files
- **WHEN** the user runs `scriptdeck rules enable --global` or `scriptdeck rules disable --global`
- **THEN** ScriptDeck SHALL apply or remove its managed rule block across detected global agent rule files and update `globalRulesEnabled` in `~/.scriptdeck/config.json`

#### Scenario: Inspecting rule status and dry-run preview
- **WHEN** the user runs `scriptdeck rules status` (optionally with `--global`, `--project`, or `--json`) or passes `--dry-run` to `enable`/`disable`
- **THEN** `status` SHALL report configured preference and per-target presence (`installed`, `not_installed`, `client_not_detected`), and `--dry-run` SHALL report planned file actions without mutating disk

### Requirement: Proactive ScriptDeck skill trigger alignment
The ScriptDeck agent skill definition SHALL advertise both explicit script-run requests and autonomous agent verification workflows so agents discover ScriptDeck when launching dev servers or running package scripts during implementation tasks.

#### Scenario: Skill discovery during coding and browser verification
- **WHEN** an AI agent scans available skill descriptions while needing to start a dev server, launch a watcher, or run a package test/build script during an implementation or UI verification task
- **THEN** the `scriptdeck` skill `description` and recipes SHALL clearly indicate using ScriptDeck instead of background shell daemons and show how to target monorepo sub-packages directly
