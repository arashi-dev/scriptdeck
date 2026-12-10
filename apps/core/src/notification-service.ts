import { execFile, type ExecFileOptions } from 'node:child_process';

export const WINDOWS_SCRIPTDECK_AUMID = 'ScriptDeck';
export const WINDOWS_POWERSHELL_FALLBACK_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export interface NotificationCdpBridge {
  isConnected: boolean;
  evaluate: (script: string) => Promise<unknown>;
}

export type NotificationExecFileFn = (
  file: string,
  args: string[],
  options: ExecFileOptions,
  callback: () => void
) => unknown;

export interface NotificationServiceOptions {
  cdpBridge?: NotificationCdpBridge | null | undefined;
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

function isNotificationCdpBridge(
  value: NotificationCdpBridge | NotificationServiceOptions | null | undefined
): value is NotificationCdpBridge {
  return Boolean(value && typeof (value as NotificationCdpBridge).evaluate === 'function');
}

export class NotificationService {
  cdpBridge: NotificationCdpBridge | null;
  activeViewedScript: string | null;
  activeViewedProject: string | null;
  isWindowFocused: boolean;
  execFileFn: NotificationExecFileFn;
  platform: NodeJS.Platform;
  allowInTest: boolean;
  private hasCustomExecFileFn: boolean;

  constructor(
    cdpBridgeOrOptions: NotificationCdpBridge | NotificationServiceOptions | null = null,
    options: NotificationServiceOptions = {}
  ) {
    const resolvedOpts = isNotificationCdpBridge(cdpBridgeOrOptions) || cdpBridgeOrOptions === null
      ? options
      : cdpBridgeOrOptions;
    const resolvedBridge = isNotificationCdpBridge(cdpBridgeOrOptions)
      ? cdpBridgeOrOptions
      : (resolvedOpts.cdpBridge ?? null);

    this.cdpBridge = resolvedBridge;
    this.activeViewedScript = null;
    this.activeViewedProject = null;
    this.isWindowFocused = true;
    this.hasCustomExecFileFn = typeof resolvedOpts.execFileFn === 'function';
    this.execFileFn = resolvedOpts.execFileFn || (execFile as unknown as NotificationExecFileFn);
    this.platform = resolvedOpts.platform || process.platform;
    this.allowInTest = Boolean(resolvedOpts.allowInTest);
  }

  setCdpBridge(cdpBridge: NotificationCdpBridge | null): void {
    this.cdpBridge = cdpBridge;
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

    // 1. Dispatch in-app via CDP Web Notification if connected
    if (this.cdpBridge?.isConnected) {
      const escapedTitle = JSON.stringify(title);
      const escapedBody = JSON.stringify(body);
      const escapedScript = JSON.stringify(scriptName);
      const escapedProject = JSON.stringify(project ? encodeURIComponent(project) : '');
      const script = `
        try {
          if (window.Notification && Notification.permission === 'granted') {
            const notif = new Notification(${escapedTitle}, { body: ${escapedBody} });
            notif.onclick = () => {
              window.focus();
              if (window.__AGY_SCRIPTS__ && window.__AGY_SCRIPTS__.openTerminal) {
                window.__AGY_SCRIPTS__.openTerminal(${escapedScript}, ${escapedProject});
              } else if (window.__AGY_SCRIPTS__ && window.__AGY_SCRIPTS__.openLogDrawer) {
                window.__AGY_SCRIPTS__.openLogDrawer(${escapedScript}, ${escapedProject});
              }
            };
          } else if (window.Notification && Notification.permission !== 'denied') {
            Notification.requestPermission();
          }
        } catch (e) {}
      `;
      this.cdpBridge.evaluate(script).catch(() => {});
    }

    // 2. Dispatch native OS toast notification on Windows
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
