# Design

## Context

See `proposal.md` for motivation. On Windows 11, Antigravity launches the ScriptDeck daemon via Node.js (`sidecar.json` -> `launch-core.mjs`), and background daemon processes run detached with `stdio: 'ignore'`. When a child console binary or `fork()` helper is launched from a headless/detached parent without `windowsHide: true`, Windows 11 routes console creation to Windows Terminal (`closeOnExit: "graceful"`), which flashes visible windows and keeps any non-zero exit window permanently open.

On macOS and Linux, `NotificationService` does not invoke OS CLI tools, `node-pty` uses POSIX `openpty` (`process.kill(pid, 'SIGHUP')`), and `detached: true` runs headlessly. All terminal-popup issues are therefore Windows-specific, though keeping `windowsHide: true` on background spawns is safe across all platforms.

## Goals / Non-Goals

**Goals:**
- Ensure zero visible console or Windows Terminal windows appear when scripts exit, when scripts are stopped, when the singleton daemon auto-starts, or during self-update/bootstrap extraction and restart.
- Ensure Windows 11 desktop toast notifications display reliably under the `ScriptDeck` identity without spawning visible PowerShell windows.
- Keep automated test runs (`bun test`) from popping real desktop toast notifications while making notification command construction unit-testable.

**Non-Goals:**
- Modifying `node-pty` files inside `node_modules/`.
- Adding macOS/Linux native OS toast CLI commands (`osascript`/`notify-send`) — non-Windows desktop notifications continue to use the CDP Web Notification path.
- Implementing WinRT COM background activation handlers for clicking dismissed Windows toasts when Antigravity is closed.

## Decisions

### 1. Enable `useConptyDll: true` on Windows and skip `ptyProcess.kill()` inside `onExit`
- **Choice**: Pass `useConptyDll: true` to `node-pty` on `process.platform === 'win32'` in `apps/core/src/pty-backend.ts`, and do not call `ptyProcess.kill()` inside `ptyProcess.onExit` on Windows in `apps/core/src/process-manager.ts`. Keep `ptyProcess.kill()` in `stopScript()` alongside `taskkill /pid <pid> /T /F` (with `{ windowsHide: true }`).
- **Rationale**: With `useConptyDll: false`, `WindowsPtyAgent.kill()` always calls `fork('conpty_console_list_agent', [innerPid])` without `windowsHide: true`. When called inside `onExit`, `innerPid` is already dead so `AttachConsole(pid)` throws exit code `1` and leaves a Windows Terminal window open. `node-pty@1.1.0` already bundles `prebuilds/win32-x64/conpty/{conpty.dll,OpenConsole.exe}` and `prebuilds/win32-arm64/conpty/{conpty.dll,OpenConsole.exe}` (both preserved by `scripts/package-release.ts`), and setting `useConptyDll: true` bypasses `_getConsoleProcessList()` entirely. Skipping `kill()` inside `onExit` on Windows also prevents redundant native teardown calls after the shell has already exited.
- **Alternatives considered**:
  - Patching `node-pty` in `node_modules` -> fragile across installs and release packaging.
  - Leaving `useConptyDll: false` and only skipping `kill()` in `onExit` -> still opens a visible `conpty_console_list_agent` window during `stopScript()`/`restartScript()` and leaves `conoutSocketWorker` un-disposed.
  - Disabling ConPTY (`useConpty: false`) -> falls back to legacy WinPTY with worse Windows 11 TUI compatibility.

### 2. Enforce `windowsHide: true` on every background `spawn` and `execFile`
- **Choice**: Pass `windowsHide: true` on all non-interactive background spawns and `execFile` calls:
  - `apps/core/src/notification-service.ts`: `execFile('powershell', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', ...], { windowsHide: true }, ...)`
  - `apps/core/src/process-manager.ts`: `execFile('taskkill', ..., { windowsHide: true }, ...)`
  - `apps/core/src/daemon-lifecycle.ts`: `ensureSingletonDaemon` (`detached: true, stdio: 'ignore', windowsHide: true`)
  - `apps/cli/src/daemon-client.ts`: `ensureDaemonRunning` (`detached: true, stdio: 'ignore', windowsHide: true`)
  - `apps/core/src/updater.ts`: `execFileAsync` wrapper with `{ windowsHide: true }` for `powershell` extraction, plus `windowsHide: true` on both detached `spawn` calls (swapper process and daemon relaunch inside the generated swapper script)
  - `packages/scriptdeck-npm/src/index.ts`: `execFileAsync` wrapper with `{ windowsHide: true }` for `powershell` archive fallback
- **Rationale**: In Node.js on Windows, `windowsHide: true` passes `CREATE_NO_WINDOW` / `SW_HIDE` at `CreateProcessW` time. PowerShell's `-WindowStyle Hidden` alone still flashes/creates a Windows Terminal window before PowerShell parses its arguments.
- **Compatibility**: `updater.ts` and `packages/scriptdeck-npm/src/index.ts` accept custom 2-arg `execFileFn(file, args)` mocks in tests; wrapping the default `execFileAsync` keeps custom test hooks compatible while ensuring production calls pass `{ windowsHide: true }`.

### 3. Manage the `ScriptDeck` Windows AppUserModelId with runtime self-heal & fallback
- **Choice**:
  - Register `HKCU\Software\Classes\AppUserModelId\ScriptDeck` (`DisplayName = 'ScriptDeck'`) during Windows setup in `scripts/setup-agent.ts` and delete only that key during `scripts/uninstall-plugin.ts` (when running against the real user environment, or via injectable `registerAumidFn`/`unregisterAumidFn` hooks for tests).
  - In `NotificationService.sendWindowsToast`, encode/pass title and body safely (no unescaped interpolation issues) and in the PowerShell script ensure `HKCU:\Software\Classes\AppUserModelId\ScriptDeck` exists before calling `ToastNotificationManager.CreateToastNotifier('ScriptDeck').Show($toast)`, falling back to Windows PowerShell's built-in registered AUMID (`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`) if custom registration or notification fails.
  - Add an injectable `execFileFn` option and test-mode suppression (`process.env.NODE_ENV === 'test'` or `process.env.BUN_ENV === 'test'` unless an explicit `execFileFn` or `allowInTest: true` is provided) to `NotificationService` so existing server/daemon tests do not fire real Windows toast popups.
- **Rationale**: WinRT `CreateToastNotifier('ScriptDeck')` silently fails or errors on Windows 11 when `'ScriptDeck'` is absent from `HKCU\Software\Classes\AppUserModelId`. Self-healing inside `sendWindowsToast` guarantees dev-mode runs work without running setup first, while setup/uninstall keep Windows registry state clean.
- **Alternatives considered**:
  - Using PowerShell's built-in AUMID exclusively -> avoids registry writes, but displays "Windows PowerShell" instead of "ScriptDeck" on notifications. Keeping it as a fallback gives the best of both.
  - Bundling a third-party toast binary -> unnecessary native artifact complexity when WinRT + registered `HKCU` AUMID + `windowsHide: true` works natively.

## Risks / Trade-offs

- **`useConptyDll: true` exit timing on Windows** -> In `node-pty`, `useConptyDll: true` skips `_flushDataAndCleanUp()` and relies on `ConptyReleasePseudoConsole` closing `conout` once child processes exit. Mitigation: verify via Windows `node` + `node-pty` PTY tests (exit code, output capture, interactive prompt, resize, `stopScript`, `restartScript`) that `onExit` fires promptly and output is not truncated.
- **Live registry side effects in installer tests** -> `apps/cli/tests/installer.test.ts` runs `setupAgent` and `uninstallScriptDeck` with temporary `homeDir` paths on Windows. Mitigation: only mutate real `HKCU` when `homeDir` matches `os.homedir()` (and not `NODE_ENV === 'test'`) or when an explicit `registerAumidFn`/`unregisterAumidFn` callback is supplied.
- **Live OS toasts during `bun test`** -> `server.test.ts` and other tests instantiate `new NotificationService()` directly. Mitigation: suppress OS toast execution when `NODE_ENV === 'test'` (or `process.env.NODE_ENV === 'test'`) unless `execFileFn` is injected, and update `NotificationService` unit tests to assert command args and `{ windowsHide: true }` via `execFileFn`.
