# Tasks

## 1. Windows PTY & Process Cleanup

- [x] 1.1 Update `apps/core/src/pty-backend.ts` so `spawnPtyProcess` passes `useConptyDll: true` to `node-pty` when `process.platform === 'win32'` (and add `useConptyDll?: boolean` to `PtySpawnOptions` and `NodePtyModule`), then verify `bun test apps/core/tests/process-manager.test.ts` passes with `useConptyDll` enabled on Windows.
- [x] 1.2 Update `apps/core/src/process-manager.ts` to skip calling `ptyProcess.kill()` inside `ptyProcess.onExit` on `win32` and pass `{ windowsHide: true }` to `execFile('taskkill', ...)` in `stopScript()`, then verify `apps/core/tests/process-manager.test.ts` passes including a test verifying `onExit` and `stopScript` behavior under `win32` PTY and non-PTY modes (and verify under `node` + `node-pty` that PTY exit does not spawn `conpty_console_list_agent`).

## 2. Windows Toast Notifications & Test Suppression

- [x] 2.1 Update `apps/core/src/notification-service.ts` to accept optional `execFileFn`, `platform`, and `allowInTest` constructor/method options, suppress live OS toast execution when running in test mode (`NODE_ENV === 'test'` or `BUN_ENV === 'test'`) without an injected `execFileFn`, pass `['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ...]` with `{ windowsHide: true }`, and ensure `HKCU:\Software\Classes\AppUserModelId\ScriptDeck` (`DisplayName = 'ScriptDeck'`) before invoking `CreateToastNotifier('ScriptDeck').Show($toast)` with fallback to PowerShell's built-in AUMID (`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`).
- [x] 2.2 Add unit tests in `apps/core/tests/notification-service.test.ts` (and verify `apps/core/tests/server.test.ts`) confirming `{ windowsHide: true }`, `-WindowStyle Hidden`, `ScriptDeck` AUMID registration/fallback script construction via mocked `execFileFn`, and zero live PowerShell spawns when `NODE_ENV=test` without an injected executor; verify `bun test apps/core/tests/notification-service.test.ts apps/core/tests/server.test.ts` passes.

## 3. Windowless Detached Daemon, Updater & Bootstrap Spawns

- [x] 3.1 Pass `windowsHide: true` in `ensureSingletonDaemon` (`apps/core/src/daemon-lifecycle.ts`) and `ensureDaemonRunning` (`apps/cli/src/daemon-client.ts`), and add assertions in `apps/core/tests/daemon-lifecycle.test.ts` and `apps/cli/tests/daemon-client.test.ts` verifying `spawnFn` receives `windowsHide: true`; run `bun test apps/core/tests/daemon-lifecycle.test.ts apps/cli/tests/daemon-client.test.ts` to verify.
- [x] 3.2 Pass `{ windowsHide: true }` in `apps/core/src/updater.ts` (both for the default `powershell` `execFileAsync` extractor and both detached `spawn` calls for the swapper and singleton relaunch) and in `packages/scriptdeck-npm/src/index.ts` (default `powershell` `execFileAsync` fallback), preserving 2-arg custom `execFileFn` compatibility; add test assertions in `apps/core/tests/updater.test.ts` and `packages/scriptdeck-npm/tests/wrapper.test.ts` and verify both suites pass.

## 4. Windows AUMID Setup & Uninstall Lifecycle

- [x] 4.1 Add `ensureWindowsToastAumid` and `removeWindowsToastAumid` helpers using `{ windowsHide: true }` in `scripts/setup-agent.ts` and `scripts/uninstall-plugin.ts`, wiring them into Windows `setupAgent` / `syncStagedIntegrations` and `uninstallScriptDeck` with injectable callbacks and temp-`homeDir` gating so unit tests never mutate real `HKCU`; verify `apps/cli/tests/installer.test.ts` passes with new coverage for AUMID registration and cleanup.

## 5. Full Monorepo Verification

- [x] 5.1 Run full workspace validation (`pnpm run lint`, `pnpm run build`, and `pnpm test`) and verify zero TypeScript, lint, build, or test failures across all packages and scripts.
