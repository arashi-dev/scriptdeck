# Configuration & Policy Reference

ScriptDeck works with zero project config files. When you want to tune defaults or exclude scripts from the 1-at-a-time runner, configure YAML files at any of the supported layers.

## Layer Precedence

Configuration resolves from lowest to highest precedence:

1. **Built-in defaults**
2. **Global:** `~/.scriptdeck/config.yaml` (auto-migrates legacy `~/.scriptdeck/config.json`)
3. **Enclosing workspace root:** `<root>/.scriptdeck.yaml` (detected via `pnpm-workspace.yaml`, `package.json` `workspaces`, or `.git`)
4. **Package:** `<project>/.scriptdeck.yaml` (`.scriptdeck.yml` read fallback)

Every generated config file includes a version-pinned JSON Schema header pointing to `packages/shared/schemas/config.schema.json` on GitHub Releases:

```yaml
# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v1.3.2/config.schema.json
schema_version: 1
enabled: true

defaults:
  allowed: true
  detach: false
  timeout_seconds: 45
  pty: true
  lines: 50
  strip_ansi: true
  args: []
  allow_args: true
  env: {}
  cwd: null

scripts:
  dev:
    allowed: true
    detach: true
    description: Start local dev server
  db:migrate:
    allowed: true
    description: Run database migrations (confirm before running)
  gen:token:
    allowed: false
    description: Non-deterministic token generator (run directly per call)
```

## Schema Fields

| Field | Default | Overridable via MCP? | Description |
| :--- | :--- | :--- | :--- |
| `schema_version` | `1` | No | Config schema version |
| `enabled` | `true` | No (locked) | Enable or disable ScriptDeck MCP/CLI runs for this project |
| `allowed` | `true` | No (locked) | Route this script through the 1-at-a-time singleton runner |
| `detach` | `false` | Yes | Return immediately instead of waiting for completion |
| `timeout_seconds` | `45` | Yes | Wait timeout (`1`–`86400`) when `detach: false` before auto-detaching |
| `pty` | `true` | Yes | Allocate an interactive PTY (`node-pty` / Bun terminal) |
| `lines` | `50` | Yes | Default tail lines (`1`–`200`) returned by `scriptdeck_get_logs` |
| `strip_ansi` | `true` | Yes | Strip ANSI escape codes from MCP log responses |
| `args` | `[]` | Appended only | Base CLI arguments prepended to invocations |
| `allow_args` | `true` | No (locked) | Allow callers to append extra runtime arguments |
| `env` | `{}` | No (locked) | Static environment variables merged into the spawned process |
| `cwd` | `null` | No (locked) | Working directory override (relative to project root or absolute) |
| `description` | — | Per script only | Human/AI summary shown to agents in `scriptdeck_list_scripts` |

`~/.scriptdeck/config.yaml` also accepts a `global` section (`selected_agents`, `global_rules_enabled`, `updated_at`) managed by `scriptdeck setup` and `scriptdeck rules`.

## Policy & Runner Model

- **1-at-a-time singleton routing (`allowed`):** `allowed` is not a security boundary — ScriptDeck tracks one active process and one shared log buffer per `(project, script)`. Keep long-running servers, builds, tests, and serialized side-effecting tasks (`deploy`, `db:migrate`, `db:reset`) at `allowed: true`. Set `allowed: false` for scripts that need concurrent invocations or fresh per-call output (such as random token, key, or certificate generators) so AI agents run them directly in shell.
- **Locked vs. overridable fields:** Locked policy fields (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) can only be changed by humans via `.scriptdeck.yaml`, TUI (`Space`/`u`), CLI (`allow`/`disallow`/`config`), or approval-gated `/scriptdeck-setup`. Runtime arguments passed to MCP for locked fields are ignored.
- **No shell hooks:** Direct commands in your terminal (`pnpm dev`, `cargo test`) are never intercepted. `enabled: false` (`PROJECT_DISABLED`) and `allowed: false` (`SCRIPT_DISALLOWED`) apply to `scriptdeck` CLI and MCP runs; manual runs from the Antigravity UI and `scriptdeck` TUI always work (`forceManual: true`).
- **UI favorites stay local:** Starred scripts are stored in sidecar storage (`apps/core/src/favorites-store.ts`), never written into `.scriptdeck.yaml`.
