/**
 * TerminalLauncher discovers Antigravity's internal command & terminal services
 * and launches native integrated terminals for running ('scriptdeck attach')
 * or stopped ('scriptdeck logs') scripts, with Option B session tracking & re-use.
 */

export function getScriptTerminalKey(scriptName, project = null) {
  return project ? `${project}::${scriptName}` : scriptName;
}

export function formatTerminalCommand(scriptName, project = null, isRunning = false) {
  const safeScript = scriptName.includes(' ') ? `"${scriptName}"` : scriptName;
  const projectArg = project ? ` --project ${project.includes(' ') ? `"${project}"` : project}` : '';

  if (isRunning) {
    return `scriptdeck attach ${safeScript}${projectArg}`;
  }
  return `scriptdeck logs ${safeScript}${projectArg}`;
}

export function discoverAntigravityServices(doc = (typeof document !== 'undefined' ? document : null)) {
  if (typeof window !== 'undefined') {
    if (window.__AGY_COMMANDS_SERVICE__ && window.__AGY_TERMINAL_SERVICE__) {
      return {
        commandsService: window.__AGY_COMMANDS_SERVICE__,
        terminalService: window.__AGY_TERMINAL_SERVICE__
      };
    }
  }

  if (!doc) {
    return { commandsService: null, terminalService: null };
  }

  let commandsService = null;
  let terminalService = null;

  // Search DOM nodes for React Fiber
  const allElements = doc.querySelectorAll ? Array.from(doc.querySelectorAll('*')) : [];
  if (doc.body && !allElements.includes(doc.body)) {
    allElements.unshift(doc.body);
  }

  for (const el of allElements) {
    const fiberKey = Object.keys(el || {}).find(k => k.startsWith('__reactFiber'));
    if (!fiberKey) continue;

    let root = el[fiberKey];
    while (root && root.return) {
      root = root.return;
    }

    if (!root) continue;

    let count = 0;
    const maxNodes = 50000;

    function walk(f) {
      if (!f || count > maxNodes || (commandsService && terminalService)) return;
      count++;

      // Check commandsService
      if (!commandsService) {
        if (f.memoizedProps?.commandsService) {
          commandsService = f.memoizedProps.commandsService;
        } else if (f.memoizedProps?.value?.commandsService) {
          commandsService = f.memoizedProps.value.commandsService;
        } else if (f.memoizedProps?.value?.core?.commandsService) {
          commandsService = f.memoizedProps.value.core.commandsService;
        } else if (f.memoizedState?.commandsService) {
          commandsService = f.memoizedState.commandsService;
        } else if (f.memoizedState?.core?.commandsService) {
          commandsService = f.memoizedState.core.commandsService;
        }
      }

      // Check terminalService (holds processesById Map or createTerminalEvents)
      if (!terminalService) {
        const val = f.memoizedProps?.value;
        if (val && (val.processesById instanceof Map || val.createTerminalEvents)) {
          terminalService = val;
        } else if (f.memoizedState?.processesById instanceof Map) {
          terminalService = f.memoizedState;
        }
      }

      let child = f.child;
      while (child) {
        walk(child);
        child = child.sibling;
      }
    }

    walk(root);
    if (commandsService || terminalService) break;
  }

  if (typeof window !== 'undefined') {
    if (commandsService) window.__AGY_COMMANDS_SERVICE__ = commandsService;
    if (terminalService) window.__AGY_TERMINAL_SERVICE__ = terminalService;
  }

  return { commandsService, terminalService };
}

export function isTerminalProcessAlive(proc) {
  if (!proc) return false;
  if (proc.isDisposed === true) return false;
  if (proc.disposed === true || (typeof proc.disposed === 'function' && proc.disposed())) return false;
  if (proc.exitCode !== undefined && proc.exitCode !== null) return false;
  if (typeof proc.isStale === 'function' && proc.isStale()) return false;
  if (proc.isStale === true) return false;
  return true;
}

export function isTerminalAlive(terminalId, terminalService) {
  if (!terminalId || !terminalService) return false;

  // 1. If focusHandlers map is present, closed tabs are unregistered from it
  if (terminalService.focusHandlers instanceof Map) {
    if (!terminalService.focusHandlers.has(terminalId)) {
      return false;
    }
  }

  // 2. Check the underlying process record in processesById
  if (terminalService.processesById instanceof Map) {
    const proc = terminalService.processesById.get(terminalId);
    if (!isTerminalProcessAlive(proc)) {
      return false;
    }
  }

  return true;
}

export class TerminalLauncher {
  constructor(options = {}) {
    this.scriptToTerminalMap = new Map();
    this.inFlightOpens = new Map();
    this.getServices = options.getServices || (() => discoverAntigravityServices());
    this.delayMs = options.delayMs !== undefined ? options.delayMs : 200;
  }

  getTrackedTerminalId(scriptName, project = null) {
    const key = getScriptTerminalKey(scriptName, project);
    return this.scriptToTerminalMap.get(key) || null;
  }

  isTerminalAlive(terminalId, terminalService) {
    return isTerminalAlive(terminalId, terminalService);
  }

  async openScriptTerminal(scriptName, project = null, isRunning = false) {
    const key = getScriptTerminalKey(scriptName, project);

    if (this.inFlightOpens.has(key)) {
      return this.inFlightOpens.get(key);
    }

    const openPromise = this._executeOpenScriptTerminal(scriptName, project, isRunning, key);
    this.inFlightOpens.set(key, openPromise);

    try {
      return await openPromise;
    } finally {
      this.inFlightOpens.delete(key);
    }
  }

  async _executeOpenScriptTerminal(scriptName, project, isRunning, key) {
    const { commandsService, terminalService } = this.getServices();

    // Option B: Check if an active terminal is already tracked for this script
    if (this.scriptToTerminalMap.has(key)) {
      const existingId = this.scriptToTerminalMap.get(key);
      const isStillAlive = this.isTerminalAlive(existingId, terminalService);

      if (isStillAlive) {
        let focused = false;
        if (typeof terminalService?.focus === 'function') {
          const res = terminalService.focus(existingId);
          focused = res !== false;
        } else {
          focused = true;
        }

        if (focused) {
          return {
            action: 'focused',
            terminalId: existingId,
            reused: true
          };
        }
      }
      // Stale or closed terminal reference
      this.scriptToTerminalMap.delete(key);
    }

    // Capture existing terminal IDs before opening a new tab
    const existingIds = new Set(terminalService?.processesById ? Array.from(terminalService.processesById.keys()) : []);

    // Open native terminal tab in Antigravity
    if (commandsService && typeof commandsService.executeCommand === 'function') {
      await commandsService.executeCommand('openNewTerminalTab');
    }

    // Wait and find the newly created terminalId
    let newTerminalId = null;
    let proc = null;
    const maxAttempts = 15;
    const pollInterval = 50;

    for (let i = 0; i < maxAttempts; i++) {
      if (terminalService?.processesById) {
        for (const [id, p] of terminalService.processesById.entries()) {
          if (!existingIds.has(id)) {
            newTerminalId = id;
            proc = p;
            break;
          }
        }
      }
      if (newTerminalId) break;
      await new Promise(r => setTimeout(r, pollInterval));
    }

    // Format command to dispatch
    const cmd = formatTerminalCommand(scriptName, project, isRunning);

    if (newTerminalId) {
      this.scriptToTerminalMap.set(key, newTerminalId);

      // Listen for process exit / tab close to immediately clean tracking map
      if (proc && typeof proc.onExit === 'function') {
        try {
          proc.onExit(() => {
            if (this.scriptToTerminalMap.get(key) === newTerminalId) {
              this.scriptToTerminalMap.delete(key);
            }
          });
        } catch {}
      }

      // Wait a tick for shell prompt initialization
      if (this.delayMs > 0) {
        await new Promise(r => setTimeout(r, this.delayMs));
      }

      if (proc && typeof proc.input === 'function') {
        await proc.input(`${cmd}\r\n`);
      }
    }

    return {
      action: 'spawned',
      terminalId: newTerminalId,
      command: cmd,
      reused: false
    };
  }
}
