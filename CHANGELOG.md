# Changelog

All notable changes to ScriptDeck are documented in this file.

## [1.5.0] - 2026-12-19

### Features

- feat(antigravity): redesign native panel UI and add clear/reset MCP tools (c10b57e)
- feat(antigravity): migrate to native UI and pin active chat project tab (742d255)

### Bug Fixes

- fix(cli): resolve staged setup and uninstall script paths (b61516e)

## [1.4.1] - 2026-12-15

### Bug Fixes

- fix(antigravity): enable real-time dropdown subscriptions and automatic recovery (cecde29)

## [1.4.0] - 2026-12-12

### Features

- feat: watch exposed ports across running script process trees (2d6c0b4)

### Other Changes

- docs: rewrite README and add LICENSE, CONTRIBUTING, CLI, and config docs (69bd004)

## [1.3.2] - 2026-12-10

### Bug Fixes

- fix(windows): hide background spawns and fix Windows 11 toast notifications (6bddde4)

## [1.3.1] - 2026-12-07

### Other Changes

- ci(release): package darwin-x64 on ubuntu-latest and prune cross-target node-pty (1360dbd)

## [1.3.0] - 2026-12-07

### Features

- feat(installer): add inline TUI setup wizard and streamline installer UX (af9d4b3)

### Bug Fixes

- fix(antigravity): restore native hover sidebar trigger button (e962769)

### Other Changes

- refactor(policy): reframe allowed policy around singleton runner fit (2b2d2cd)

## [1.2.0] - 2026-12-01

### Features

- feat!: rewrite codebase in TypeScript 7.0.2 with Bun dev/test and single root dist (9dada0b)

## [1.1.1] - 2026-12-01

### Other Changes

- ci(release): publish directly via OIDC without staging (42dc1e3)

## [1.1.0] - 2026-11-30

### Features

- feat(update): add two-phase consistent self-update with rule sync and -f confirmation (c682d9a)
- feat: add YAML policy config, interactive TUI, MCP-only control plane, and global 9-client setup (2cd43cd)
- feat(agent): add always-on plugin rules and manifest-aware enforcement hooks (7b88f3d)

### Other Changes

- ci(release): use npm stage publish for OIDC Trusted Publishing (cf6b4cb)

## [1.0.1] - 2026-11-28

### Features

- feat(daemon): persistent detached singleton runner with reload-safe sidecar bridge (8c4e38d)
- feat(release): prepare production installers, self-updater, CI/CD workflow, and docs (fb7a4a0)
- feat(cli): add configurable global and project agent rules (e00bd89)
- feat(antigravity): upgrade plugin ux and sync (91a42b8)
- feat(mcp): add agent-first MCP server, universal skills, and single-step setup (8ea114d)
- feat(logs): route script logs to integrated terminal (53104b6)
- feat(cli): add scriptdeck CLI with multi-ecosystem discovery and PTY support (b5ed368)
- feat: migrate to Turborepo monorepo with pnpm and decouple core daemon (7829b35)
- feat: add project task indicators and fix GUI freeze mutation loop (c644b84)
- feat: smart upward flip and dynamic viewport clamping for script popover (a1572d8)
- feat: persist favorites in daemon across IDE restarts and dynamic ports (45a2b26)
- feat: add favorite scripts with seamless alphanumeric top sorting (2e556b5)
- feat: add native side panel log tabs and stdin interactive input (25db149)
- feat: auto-start daemon on demand and dynamically resolve supervisor port (8d9dbcd)
- feat: relocate scripts trigger to native header action bar with terminal icon (a3cd4b9)
- feat: persist scripts menu scroll position and apply native Antigravity theme tokens (0afb451)
- feat: auto-start daemon via global sidecar (5f9d780)
- feat: add antigravity script runner and log viewer (ab935f2)

### Bug Fixes

- fix(core): scope legacy favorites fallback to default path and fix macOS server URI test (9cbaaea)
- fix(scripts): avoid Get-FileHash and Expand-Archive module loading in install.ps1 (6cfdbc0)
- fix(core): resolve cross-platform path normalization and test races (5061b7a)
- fix(core): terminate process trees cleanly on POSIX/Windows and add CI timeout (73945ed)

### Other Changes

- chore: reset manifests to 1.0.0 and clear 0.1.0 changelog ahead of v1.0.1 (d07204d)
- ci(release): enable npm OIDC Trusted Publishing with Node 24 and npm latest (2df6508)
- refactor: rebrand project to ScriptDeck (@scriptdeck/*) (82639b9)
