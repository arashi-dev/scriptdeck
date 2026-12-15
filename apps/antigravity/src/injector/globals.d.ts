import type { deriveProjectStatusSummary } from './project-indicator.ts';

export interface AgyScriptsGlobalApi {
  runScript: (name: string, project?: string | null) => Promise<void>;
  stopScript: (name: string, project?: string | null) => Promise<void>;
  restartScript: (name: string, project?: string | null) => Promise<void>;
  resetScript: (name: string, project?: string | null) => Promise<void>;
  stopAll: (project?: string | null) => Promise<void>;
  sendInput: (name: string, input: string, project?: string | null) => Promise<void>;
  openTerminal: (name: string, project?: string | null) => Promise<unknown>;
  openTab: (name: string, project?: string | null) => Promise<unknown>;
  openLogDrawer: (name: string, project?: string | null) => Promise<unknown>;
  closeTab: () => void;
  closeLogDrawer: () => void;
  toggleFavorite: (name: string, project?: string | null, event?: Event) => Promise<void>;
  refresh: () => Promise<void>;
  getStreamStatus: () => string;
  openCommandDeck: () => void;
  closeCommandDeck: () => void;
  toggleCommandDeck: () => void;
  resolveOrStartDaemon: () => Promise<boolean>;
  updateDaemonPort: (port: number) => void;
  computePopoverPlacement: (
    anchorRect: { top: number; bottom: number; left: number; right: number },
    viewportWidth?: number,
    viewportHeight?: number,
    popoverWidth?: number
  ) => { isFlipped: boolean; top: string; bottom: string; left: string; maxHeight: string };
  mountProjectIndicators: () => unknown[];
  deriveProjectStatusSummary: typeof deriveProjectStatusSummary;
  projectTasksMap: Map<string, unknown>;
  state: unknown;
  terminalLauncher: unknown;
}

export interface AntigravityAppConfig {
  csrfToken?: string;
}

export interface AntigravityCommandsService {
  executeCommand?: (command: string, ...args: unknown[]) => Promise<unknown>;
  hasHandler?: (command: string) => boolean;
}

export interface AntigravityTerminalProcess {
  title?: string;
  isDisposed?: boolean | (() => boolean);
  disposed?: boolean | (() => boolean);
  isStale?: boolean | (() => boolean);
  exitCode?: number | null;
  input?: (text: string) => Promise<unknown> | void;
  sendText?: (text: string, shouldExecute?: boolean) => Promise<unknown> | void;
  write?: (text: string) => Promise<unknown> | void;
  onExit?: (cb: (code: number) => void) => void;
}

export interface AntigravityTerminalService {
  processesById?: Map<string, AntigravityTerminalProcess>;
  focusHandlers?: Map<string, unknown>;
  focus?: (id: string) => boolean | void;
}

declare global {
  interface Window {
    __AGY_SCRIPTS_PORT__?: number;
    __AGY_SCRIPTS_WS__?: WebSocket | null;
    __AGY_SCRIPTS_LOADED__?: boolean;
    __AGY_SCRIPTS_CLEANUP__?: () => void;
    __AGY_SCRIPTS_OBSERVER__?: MutationObserver | null;
    __AGY_SCRIPTS_TAB_MGR__?: { destroy: () => void } | null;
    __AGY_SCRIPTS_TERMINAL_LAUNCHER__?: unknown;
    __AGY_SCRIPTS__?: AgyScriptsGlobalApi;
    __AGY_COMMANDS_SERVICE__?: AntigravityCommandsService;
    __AGY_TERMINAL_SERVICE__?: AntigravityTerminalService;
    __SCRIPTDECK_VERSION__?: string;
    __SCRIPTDECK_INSTALL_MODE__?: string;
    __APP_CONFIG__?: AntigravityAppConfig;
  }

  interface HTMLElement {
    __bannerHtml__?: string;
    __sig__?: string;
    __onToggleDeck__?: () => void;
    __deckCtx__?: unknown;
    __deckListenersBound__?: boolean;
    __mode__?: string;
    __currentOptions__?: unknown;
    __delegatedBound__?: boolean;
    __renderSignature__?: string;
    __connectionHtml__?: string;
    __scrollTrackBound__?: boolean;
    __actionClickBound__?: boolean;
    __onBadgeAction__?: (action: string, scriptName: string, projectLabel: string) => void;
    __onBadgeClick__?: (projectLabel: string, badgeEl: HTMLElement) => void;
    __currentSummary__?: unknown;
    __projectLabel__?: string;
  }
}
