# Proposal

## Why

On Windows 11, finishing or stopping a script through ScriptDeck causes multiple visible Windows Terminal / PowerShell windows to open and remain stuck open on screen. This happens because `ProcessManager` calls `ptyProcess.kill()` inside `onExit` (triggering `node-pty`'s unhidden `conpty_console_list_agent` fork, which crashes with exit code 1 on the already-exited PID), `NotificationService.sendWindowsToast` spawns `powershell.exe` without `windowsHide: true` and targets an unregistered `'ScriptDeck'` AppUserModelId, and background daemon/stop/updater spawns also omit `windowsHide: true`.

## What Changes

- Hide all background Windows child process invocations (`windowsHide: true`, plus `-WindowStyle Hidden` for PowerShell) across completion notifications, `taskkill` tree termination, detached singleton daemon launches, and self-update/bootstrap extractors and swappers.
- Eliminate `node-pty`'s unhidden `conpty_console_list_agent` helper spawn on Windows by enabling `useConptyDll: true` (using the prebuilt `conpty.dll` + `OpenConsole.exe` already bundled in `node-pty`) and skipping redundant `ptyProcess.kill()` inside natural `onExit` handlers on Windows.
- Fix Windows 11 toast notification delivery by registering the `ScriptDeck` AppUserModelId under `HKCU:\Software\Classes\AppUserModelId\ScriptDeck` (self-ensured by `sendWindowsToast` with fallback to PowerShell's built-in AUMID, and wired cleanly into `setup-agent` and `uninstall-plugin`), while keeping test runs (`NODE_ENV === 'test'`) from dispatching live OS toasts unless injected.

## Capabilities

### New Capabilities

### Modified Capabilities
- `task-notifications`: Require Windows desktop completion notifications to run invisibly without opening console/terminal windows, resolve/register a valid AppUserModelId so Windows 11 toasts reliably appear, and allow safe injection/suppression during automated tests.
- `concurrent-execution`: Require Windows PTY execution, natural exit cleanup, and process-tree termination (`taskkill`) to avoid allocating or opening visible console/terminal windows.
- `daemon-lifecycle`: Require detached daemon, self-update, and bootstrap spawns on Windows to run without visible console windows, and manage the Windows AppUserModelId registration during setup and uninstall.

## Impact

- `apps/core/src/notification-service.ts`: `sendWindowsToast`, injectable `execFileFn`, AUMID ensure/fallback, `windowsHide: true`, test-mode guard.
- `apps/core/src/pty-backend.ts` & `apps/core/src/process-manager.ts`: `useConptyDll: true` on `win32`, skip `ptyProcess.kill()` in Windows `onExit`, `windowsHide: true` on `taskkill`.
- `apps/core/src/daemon-lifecycle.ts`, `apps/cli/src/daemon-client.ts`, `apps/core/src/updater.ts`, `packages/scriptdeck-npm/src/index.ts`: add `windowsHide: true` on detached `spawn` and `powershell` `execFile` calls.
- `scripts/setup-agent.ts` & `scripts/uninstall-plugin.ts`: register/clean up `HKCU:\Software\Classes\AppUserModelId\ScriptDeck` on Windows.
- Tests in `apps/core/tests/`, `apps/cli/tests/`, and `packages/scriptdeck-npm/tests/`.
