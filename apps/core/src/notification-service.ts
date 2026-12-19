import { execFile, type ExecFileOptions } from 'node:child_process';

export const WINDOWS_SCRIPTDECK_AUMID = 'ScriptDeck';
export const WINDOWS_POWERSHELL_FALLBACK_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export type NotificationExecFileFn = (
  file: string,
  args: string[],
  options: ExecFileOptions,
  callback: () => void
) => unknown;

export interface NotificationServiceOptions {
  execFileFn?: NotificationExecFileFn | undefined;
  platform?: NodeJS.Platform | undefined;
  allowInTest?: boolean | undefined;
}

export interface NotifyPayload {
  status: string | null;
  durationMs: number | null;
  exitCode: number | null;
  project?: string | null | undefined;
}

export class NotificationService {
  activeViewedScript: string | null;
  activeViewedProject: string | null;
  isWindowFocused: boolean;
  execFileFn: NotificationExecFileFn;
  platform: NodeJS.Platform;
  allowInTest: boolean;
  private hasCustomExecFileFn: boolean;

  constructor(options: NotificationServiceOptions = {}) {
    this.activeViewedScript = null;
    this.activeViewedProject = null;
    this.isWindowFocused = true;
    this.hasCustomExecFileFn = typeof options.execFileFn === 'function';
    this.execFileFn = options.execFileFn || (execFile as unknown as NotificationExecFileFn);
    this.platform = options.platform || process.platform;
    this.allowInTest = Boolean(options.allowInTest);
  }

  setActiveViewedScript(scriptName: string | null, project: string | null = null): void {
    this.activeViewedScript = scriptName;
    this.activeViewedProject = project;
  }

  setWindowFocused(focused: boolean): void {
    this.isWindowFocused = Boolean(focused);
  }

  /**
   * Evaluates whether a completion notification should be sent.
   * Notifications are sent ONLY when the user is not actively viewing that script's logs
   * and when the script did not exit from an intentional manual stop.
   */
  shouldNotify(
    scriptName: string,
    project: string | null = null,
    status: string | null = null
  ): boolean {
    if (status === 'stopped') return false;
    if (!this.isWindowFocused) return true;
    if (!this.activeViewedScript) return true;
    if (this.activeViewedScript !== scriptName) return true;
    if (project && this.activeViewedProject && this.activeViewedProject !== project) return true;
    return false;
  }

  /**
   * Formats duration in human-readable string (e.g. 1.2s, 45s, 2m 15s).
   */
  formatDuration(ms: number | null | undefined): string {
    if (!ms || ms < 1000) return `${ms || 0}ms`;
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    const remSec = sec % 60;
    return `${min}m ${remSec}s`;
  }

  /**
   * Dispatches a notification if the condition is met.
   */
  notify(scriptName: string, { status, durationMs, exitCode, project = null }: NotifyPayload): boolean {
    if (!this.shouldNotify(scriptName, project, status)) {
      return false;
    }

    const durationStr = this.formatDuration(durationMs);
    const isSuccess = status === 'success' || exitCode === 0;
    const projectPrefix = project ? `[${project}] ` : '';
    const title = isSuccess
      ? `${projectPrefix}Script '${scriptName}' Completed`
      : `${projectPrefix}Script '${scriptName}' Failed`;
    const body = isSuccess
      ? `Finished successfully in ${durationStr}.`
      : `Exited with code ${exitCode} after ${durationStr}.`;

    // Dispatch native OS toast notification on Windows
    if (this.platform === 'win32') {
      this.sendWindowsToast(title, body);
    }

    return true;
  }

  /**
   * Sends Windows native toast notification via hidden PowerShell with AUMID self-heal and fallback.
   */
  sendWindowsToast(title: string, body: string): void {
    const isTestEnv = process.env.NODE_ENV === 'test' || process.env.BUN_ENV === 'test';
    if (isTestEnv && !this.allowInTest && !this.hasCustomExecFileFn) {
      return;
    }

    const escapedTitle = title.replace(/'/g, "''");
    const escapedBody = body.replace(/'/g, "''");
    const escapedAumid = WINDOWS_SCRIPTDECK_AUMID.replace(/'/g, "''");
    const escapedFallbackAumid = WINDOWS_POWERSHELL_FALLBACK_AUMID.replace(/'/g, "''");

    const psScript = `
      try {
        $regPath = 'HKCU:\\Software\\Classes\\AppUserModelId\\${escapedAumid}'
        if (-not (Test-Path $regPath)) {
          New-Item -Path $regPath -Force | Out-Null
        }
        $existing = Get-ItemProperty -Path $regPath -Name 'DisplayName' -ErrorAction SilentlyContinue
        if (-not $existing -or $existing.DisplayName -ne '${escapedAumid}') {
          New-ItemProperty -Path $regPath -Name 'DisplayName' -Value '${escapedAumid}' -PropertyType String -Force | Out-Null
        }
      } catch {}
      [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
      $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
      $textNodes = $template.GetElementsByTagName('text')
      $textNodes.Item(0).AppendChild($template.CreateTextNode('${escapedTitle}')) > $null
      $textNodes.Item(1).AppendChild($template.CreateTextNode('${escapedBody}')) > $null
      $toast = [Windows.UI.Notifications.ToastNotification]::new($template)
      try {
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${escapedAumid}').Show($toast)
      } catch {
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${escapedFallbackAumid}').Show($toast)
      }
    `;

    this.execFileFn(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      { windowsHide: true },
      () => {}
    );
  }
}
