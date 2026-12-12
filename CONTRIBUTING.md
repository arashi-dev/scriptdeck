# Contributing to ScriptDeck

## Monorepo Layout

```text
apps/
  core/          # Background Core Daemon (HTTP/WS server, PTY runner, discovery, updater)
  cli/           # `scriptdeck` CLI, raw-ANSI TUI, MCP stdio server, 9-client rules registry
  antigravity/   # Antigravity IDE injector UI bundle, skills (/scriptdeck, /scriptdeck-setup), rules
packages/
  shared/        # Workspace config/YAML engine, JSON Schema, shared routes & helpers
  scriptdeck-npm/# Thin `npx scriptdeck` installer and CLI launcher wrapper
scripts/         # setup-agent, uninstall-plugin, install.ps1/.sh, package-release, release
```

## Development Prerequisites

- **Node.js `>= 18`** (CI runs Node 22)
- **`pnpm`** (`packageManager: pnpm@10.7.1`)
- **[Bun](https://bun.sh/)** (runs workspace tests directly on `.ts` source and helper scripts)

## Local Workflow

```bash
pnpm install
pnpm run lint      # TypeScript 7.0.2 (tsc -b tsconfig.check.json --noEmit) + oxlint --type-aware
pnpm test          # Runs workspace and script tests via bun test
pnpm run build     # Emits compiled production artifacts into dist/
```

Other workspace scripts in [package.json](package.json):

- `pnpm run typecheck` — Run `tsc -b tsconfig.check.json --noEmit`
- `pnpm run dev` — Run workspace `dev` tasks via Turborepo
- `pnpm run setup:agent` — Run local dev setup (`bun run scripts/setup-agent.ts`)

## Releasing (Maintainers)

See [docs/RELEASING.md](docs/RELEASING.md) for the release CLI (`pnpm release patch --dry-run`), GitHub Actions matrix packaging (`release.yml`), and npm OIDC publishing details.
