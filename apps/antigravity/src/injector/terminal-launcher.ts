import type {
  AntigravityCommandsService,
  AntigravityTerminalProcess,
  AntigravityTerminalService
} from './globals.d.ts';

export interface DiscoveredServices {
  commandsService: AntigravityCommandsService | null;
  terminalService: AntigravityTerminalService | null;
}

export interface ServiceDiscoveryDocumentLike {
  querySelectorAll: (selector: string) => ArrayLike<unknown>;
  body?: unknown;
}

interface ReactFiberNode {
  child?: ReactFiberNode | null;
  sibling?: ReactFiberNode | null;
  return?: ReactFiberNode | null;
  stateNode?: unknown;
  memoizedProps?: Record<string, unknown> | null;
  memoizedState?: unknown;
}

/**
 * Generates a deterministic key for a project + script combination.
 */
export function getScriptTerminalKey(scriptName: string, project?: string | null): string {
  return `${project || '__default__'}::${scriptName}`;
}

/**
 * Quotes an argument for shell execution if it contains spaces or special characters.
 */
function quoteShellArg(arg: string): string {
  if (!arg) return '""';
  if (/^[\w\-.:/]+$/.test(arg)) {
    return arg;
  }
  return `"${String(arg).replace(/"/g, '\\"')}"`;
}

/**
 * Formats the exact CLI command to run in the Antigravity terminal.
 */
export function formatTerminalCommand(
  scriptName: string,
  project?: string | null,
  statusOrActive: boolean | string = false
): string {
  const isAct = typeof statusOrActive === 'string'
    ? (statusOrActive === 'running' || statusOrActive === 'needs_interaction')
    : Boolean(statusOrActive);
  const subcmd = isAct ? 'attach' : 'logs';
  const nameArg = quoteShellArg(scriptName);
  const projArg = project ? ` --project ${quoteShellArg(project)}` : '';
  return `scriptdeck ${subcmd} ${nameArg}${projArg}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object');
}

/**
 * Discovers Antigravity internal `commandsService` and `terminalService`
 * from globals or by traversing React fiber contexts on the DOM.
 */
export function discoverAntigravityServices(
  doc: ServiceDiscoveryDocumentLike | null = (typeof document !== 'undefined' ? document : null),
  forceRefresh = false
): DiscoveredServices {
  if (!forceRefresh && typeof window !== 'undefined' && window.__AGY_COMMANDS_SERVICE__ && window.__AGY_TERMINAL_SERVICE__) {
    return {
      commandsService: window.__AGY_COMMANDS_SERVICE__,
      terminalService: window.__AGY_TERMINAL_SERVICE__
    };
  }

  let commandsService: AntigravityCommandsService | null = null;
  let terminalService: AntigravityTerminalService | null = null;

  if (!doc) return { commandsService, terminalService };

  const inspectObject = (obj: unknown): void => {
    if (!isObjectRecord(obj)) return;

    if (typeof obj.executeCommand === 'function' && typeof obj.hasHandler === 'function') {
      commandsService = obj as AntigravityCommandsService;
    }
    const core = obj.core;
    if (isObjectRecord(core) && isObjectRecord(core.commandsService) && typeof core.commandsService.executeCommand === 'function') {
      commandsService = core.commandsService as AntigravityCommandsService;
    }
    if (isObjectRecord(obj.commandsService) && typeof obj.commandsService.executeCommand === 'function') {
      commandsService = obj.commandsService as AntigravityCommandsService;
    }

    if (obj.processesById instanceof Map && typeof obj.focus === 'function') {
      terminalService = obj as AntigravityTerminalService;
    }
    if (isObjectRecord(obj.terminalService) && obj.terminalService.processesById instanceof Map) {
      terminalService = obj.terminalService as AntigravityTerminalService;
    }
    if (isObjectRecord(core) && isObjectRecord(core.terminalService) && core.terminalService.processesById instanceof Map) {
      terminalService = core.terminalService as AntigravityTerminalService;
    }
  };

  const visited = new Set<unknown>();
  const traverseFiber = (fiber: ReactFiberNode | null | undefined, depth = 0): void => {
    if (!fiber || depth > 250 || visited.has(fiber)) return;
    if (commandsService && terminalService) return;
    visited.add(fiber);

    const props = fiber.memoizedProps;
    if (isObjectRecord(props)) {
      if (props.value !== undefined) inspectObject(props.value);
      inspectObject(props);
    }
    if (isObjectRecord(fiber.memoizedState)) {
      inspectObject(fiber.memoizedState);
    }

    if (fiber.child) traverseFiber(fiber.child, depth + 1);
    if (fiber.sibling) traverseFiber(fiber.sibling, depth + 1);
  };

  const candidates = doc.querySelectorAll('#root, #app, [data-testid], body, main, div');
  const limit = Math.min(candidates.length, 40);

  for (let i = 0; i < limit; i++) {
    const el = candidates[i];
    if (!isObjectRecord(el)) continue;

    for (const key of Object.keys(el)) {
      if (key.startsWith('__reactFiber') || key.startsWith('__reactInternalInstance')) {
        let root = el[key] as ReactFiberNode | null | undefined;
        let climb = 0;
        while (root && root.return && climb < 50) {
          root = root.return;
          climb++;
        }
        traverseFiber(root);
        if (commandsService && terminalService) break;
      }
      if (key.startsWith('__reactContainer')) {
        const container = el[key] as { current?: ReactFiberNode } | ReactFiberNode | null;
        const start = isObjectRecord(container) && 'current' in container ? container.current : (container as ReactFiberNode | null);
        traverseFiber(start);
        if (commandsService && terminalService) break;
      }
    }
    if (commandsService && terminalService) break;
  }

  if (typeof window !== 'undefined' && commandsService && terminalService) {
    window.__AGY_COMMANDS_SERVICE__ = commandsService;
    window.__AGY_TERMINAL_SERVICE__ = terminalService;
  }

  return { commandsService, terminalService };
}

export function isTerminalProcessAlive(proc: AntigravityTerminalProcess | null | undefined): boolean {
  if (!proc) return false;
  if (proc.isDisposed === true || proc.disposed === true) return false;
  if (typeof proc.disposed === 'function' && proc.disposed()) return false;
  if (typeof proc.isDisposed === 'function' && proc.isDisposed()) return false;
  if (proc.exitCode !== undefined && proc.exitCode !== null) return false;
  if (proc.isStale === true || (typeof proc.isStale === 'function' && proc.isStale())) return false;
  return true;
}

export function isTerminalAlive(
  terminalId: string | null | undefined,
  terminalService: AntigravityTerminalService | null | undefined
): boolean {
  if (!terminalId || !terminalService) return false;

  if (terminalService.focusHandlers instanceof Map) {
    if (!terminalService.focusHandlers.has(terminalId)) {
      return false;
    }
  }

  const proc = terminalService.processesById?.get(terminalId);
  return isTerminalProcessAlive(proc);
}

export interface TerminalLauncherError {
  scriptName: string;
  project?: string | null;
  command: string;
  reason: string;
}

export interface TerminalLauncherOptions {
  getServices?: (forceRefresh?: boolean) => DiscoveredServices;
  delayMs?: number;
  onError?: (err: TerminalLauncherError) => void;
}

export interface OpenTerminalResult {
  action: 'focused' | 'spawned' | 'failed';
  terminalId?: string;
  reused?: boolean;
  command?: string;
  reason?: string;
}

/**
 * Manages Option B smart reuse of Antigravity integrated terminal tabs for scripts.
 */
export class TerminalLauncher {
  private readonly getServices: (forceRefresh?: boolean) => DiscoveredServices;
  private readonly delayMs: number;
  private readonly onError: ((err: TerminalLauncherError) => void) | null;
  readonly scriptToTerminalMap = new Map<string, string>();

  constructor(options: TerminalLauncherOptions = {}) {
    this.getServices = options.getServices || ((forceRefresh = false) => discoverAntigravityServices(undefined, forceRefresh));
    this.delayMs = typeof options.delayMs === 'number' ? options.delayMs : 120;
    this.onError = typeof options.onError === 'function' ? options.onError : null;
  }

  private _reportFailure(
    scriptName: string,
    project: string | null | undefined,
    command: string,
    reason: string
  ): OpenTerminalResult {
    this.onError?.({
      scriptName,
      command,
      reason,
      ...(project !== undefined ? { project } : {})
    });
    return { action: 'failed', command, reason };
  }

  async openScriptTerminal(
    scriptName: string,
    project: string | null | undefined,
    isRunning = false
  ): Promise<OpenTerminalResult> {
    const key = getScriptTerminalKey(scriptName, project);
    const command = formatTerminalCommand(scriptName, project, isRunning);
    let { commandsService, terminalService } = this.getServices(false);

    if (!commandsService || !terminalService) {
      ({ commandsService, terminalService } = this.getServices(true));
    }

    if (!commandsService || !terminalService) {
      return this._reportFailure(scriptName, project, command, 'Antigravity terminal service unavailable');
    }

    const existingId = this.scriptToTerminalMap.get(key);
    if (existingId && isTerminalAlive(existingId, terminalService)) {
      try {
        if (typeof terminalService.focus === 'function') {
          const focusResult = terminalService.focus(existingId);
          if (focusResult !== false) {
            return { action: 'focused', terminalId: existingId, reused: true };
          }
        }
      } catch {
        // Fall through to spawn a new terminal
      }
    }

    if (existingId) {
      this.scriptToTerminalMap.delete(key);
    }

    const beforeIds = new Set(terminalService.processesById ? terminalService.processesById.keys() : []);

    try {
      await commandsService.executeCommand?.('openNewTerminalTab');
    } catch {
      ({ commandsService, terminalService } = this.getServices(true));
      if (!commandsService || !terminalService) {
        return this._reportFailure(scriptName, project, command, 'Failed to execute openNewTerminalTab');
      }
      try {
        await commandsService.executeCommand?.('openNewTerminalTab');
      } catch (retryErr) {
        return this._reportFailure(scriptName, project, command, (retryErr as Error)?.message || 'Failed to open terminal tab');
      }
    }

    await new Promise((r) => setTimeout(r, this.delayMs));

    const processesById = terminalService.processesById;
    let newId: string | null = null;
    let newProc: AntigravityTerminalProcess | null = null;

    if (processesById instanceof Map) {
      for (const [id, proc] of processesById.entries()) {
        if (!beforeIds.has(id) && isTerminalProcessAlive(proc)) {
          newId = id;
          newProc = proc;
        }
      }
      if (!newProc && processesById.size > 0) {
        const entries = Array.from(processesById.entries());
        const lastEntry = entries[entries.length - 1];
        if (lastEntry) {
          const [lastId, lastProc] = lastEntry;
          if (!beforeIds.has(lastId)) {
            newId = lastId;
            newProc = lastProc;
          }
        }
      }
    }

    if (newId && newProc) {
      this.scriptToTerminalMap.set(key, newId);

      if (typeof newProc.onExit === 'function') {
        try {
          newProc.onExit(() => {
            if (this.scriptToTerminalMap.get(key) === newId) {
              this.scriptToTerminalMap.delete(key);
            }
          });
        } catch {}
      }

      await new Promise((r) => setTimeout(r, this.delayMs));

      const line = `${command}\r\n`;
      try {
        if (typeof newProc.input === 'function') {
          await newProc.input(line);
        } else if (typeof newProc.sendText === 'function') {
          await newProc.sendText(command, true);
        } else if (typeof newProc.write === 'function') {
          await newProc.write(line);
        } else {
          return this._reportFailure(scriptName, project, command, 'Terminal process has no input writer');
        }
      } catch (writeErr) {
        return this._reportFailure(scriptName, project, command, (writeErr as Error)?.message || 'Failed writing command to terminal');
      }

      return { action: 'spawned', terminalId: newId, reused: false, command };
    }

    return this._reportFailure(scriptName, project, command, 'Could not locate newly opened terminal');
  }

  getTrackedTerminalId(scriptName: string, project?: string | null): string | null {
    return this.scriptToTerminalMap.get(getScriptTerminalKey(scriptName, project)) || null;
  }
}
