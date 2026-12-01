# Tasks

## 1. Inline ANSI Prompt Engine & Catalog Hints

- [x] 1.1 Create `apps/cli/src/inline-prompts.ts` with zero-dependency inline raw-mode prompt primitives (`runMultiSelectPrompt`, `runSingleSelectPrompt`, pure `render*` / `handle*Key` state helpers, terminal width-aware physical line wrapping, step-rail formatting, `Backspace`/`Left`/`Esc` back signals, `Ctrl+C` cleanup, and POSIX `/dev/tty` fallback) and verify all unit/render/key/wrap assertions pass via `bun test apps/cli/tests/inline-prompts.test.ts`.
- [x] 1.2 Add `detectHint` paths and integration-scope helper metadata to `apps/cli/src/agent-catalog.ts` so Step 1 can show per-client capabilities and checked paths when `[s] show all` is toggled, and verify existing catalog/rules/installer tests remain green via `bun test apps/cli/tests/agent-rules.test.ts apps/cli/tests/installer.test.ts`.

## 2. Installer Setup Wizard & CLI Integration

- [x] 2.1 Update `parseSetupArgs` in `scripts/setup-agent.ts` so `-y` / `--yes` sets `yes: true` to bypass interactive prompts while combining cleanly with explicit policy/agent flags (`--agents`, `--default-allowed`, `--no-default-allowed`, `--global-rule`, `--no-global-rule`), and verify updated argument parsing tests pass in `bun test apps/cli/tests/installer.test.ts`.
- [x] 2.2 Refactor `setupAgent()` in `scripts/setup-agent.ts` to run the upfront 3-step inline wizard (pre-filled from saved `~/.scriptdeck/config.yaml` on interactive re-runs, `[s]` read-only undetected inspection, zero-client handling, descriptive Step 2 & Step 3 option cards, Step 3 auto-skip when no selected client supports rules, `Backspace`/`Esc` back navigation, immediate execution after Step 3, sequential step progress, and single unified completion summary) while preserving helper compatibility for `syncStagedIntegrations()` and standalone calls; verify with new wizard flow, re-run prefill, `--yes`, and non-TTY tests via `bun test apps/cli/tests/installer.test.ts`.
- [x] 2.3 Register `'setup-agent'` as an alias for `'setup'` in `apps/cli/src/cli.ts` (`RESERVED_COMMANDS`, command dispatch, and `printHelp()`) and add a routing assertion in `apps/cli/tests/cli.test.ts`, verified via `bun test apps/cli/tests/cli.test.ts`.

## 3. Outer Installers, `npx` Bootstrapper, & Documentation

- [x] 3.1 Update `scripts/install.sh` to reattach `/dev/tty` when piped (`[ ! -t 0 ] && [ -t 1 ] && [ -r /dev/tty ]`), export `SCRIPTDECK_INSTALLER_SOURCE=sh` and `SCRIPTDECK_PATH_UPDATED`, streamline download/checksum logs, and remove the duplicate trailing completion block; verify syntax cleanly and confirm handoff matches `setup-agent.ts`.
- [x] 3.2 Update `scripts/install.ps1` and `packages/scriptdeck-npm/src/index.ts` to pass installer context (`SCRIPTDECK_INSTALLER_SOURCE`, `SCRIPTDECK_PATH_UPDATED`), remove noisy raw SHA-256 hex and duplicate completion banners, and update `scripts/tests/install-scripts.test.ts` (transpiling `apps/cli/src/inline-prompts.ts` into the mock release archive) and `packages/scriptdeck-npm/tests/wrapper.test.ts`; verify via `bun test scripts/tests/install-scripts.test.ts packages/scriptdeck-npm/tests/wrapper.test.ts`.
- [x] 3.3 Update `README.md` to document `scriptdeck setup` / `scriptdeck setup-agent`, the 3-step interactive inline wizard, `[s]` undetected-tool inspection, and `--yes` non-interactive behavior, verifying documented commands and flags match `apps/cli/src/cli.ts` and `scripts/setup-agent.ts`.

## 4. Cross-Package Verification & Release Packaging

- [x] 4.1 Run `pnpm run lint`, `pnpm test`, `pnpm run build`, and `bun run scripts/package-release.ts --skip-build` to confirm zero TypeScript/lint errors, passing workspace tests, clean single-root `dist/` build, and passing out-of-repo smoke check of `scripts/setup-agent.js` with `apps/cli/dist/src/inline-prompts.js`.
