import { execFile } from 'node:child_process';

export interface NotificationCdpBridge {
  isConnected: boolean;
  evaluate: (script: string) => Promise<unknown>;
}

export interface NotifyPayload {
  status: string | null;
  durationMs: number | null;
  exitCode: number | null;
  project?: string | null | undefined;
}

export class NotificationService {
  cdpBridge: NotificationCdpBridge | null;
  activeViewedScript: string | null;
  activeViewedProject: string | null;
  isWindowFocused: boolean;

  constructor(cdpBridge: NotificationCdpBridge | null = null) {
    this.cdpBridge = cdpBridge;
    this.activeViewedScript = null;
    this.activeViewedProject = null;
    this.isWindowFocused = true;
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
    if (process.platform === 'win32') {
      this.sendWindowsToast(title, body);
    }

    return true;
  }

  /**
   * Sends Windows native toast notification via PowerShell.
   */
  sendWindowsToast(title: string, body: string): void {
    const psScript = `
      [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
      $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
      $textNodes = $template.GetElementsByTagName('text')
      $textNodes.Item(0).AppendChild($template.CreateTextNode('${title.replace(/'/g, "''")}')) > $null
      $textNodes.Item(1).AppendChild($template.CreateTextNode('${body.replace(/'/g, "''")}')) > $null
      $toast = [Windows.UI.Notifications.ToastNotification]::new($template)
      [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('ScriptDeck').Show($toast)
    `;

    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], () => {});
  }
}
