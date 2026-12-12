import path from 'node:path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { Writable } from 'node:stream';
import type { ExposedEndpoint, ResolvedScriptPolicy, ScriptStatus } from '@scriptdeck/shared';
import { buildScriptCommand, type PackageManagerInfo } from './pm-detector.ts';
import { normalizeProjectKey } from './favorites-store.ts';
import { canonicalizeDiskPath } from './project-resolver.ts';
import { isPtyBackendAvailable, spawnPtyProcess, type PtyHandle } from './pty-backend.ts';
import { PortMonitor, type PortMonitorCollectorDeps } from './port-monitor.ts';

function isPathLike(val: unknown): val is string {
  return typeof val === 'string' && (val.includes('/') || val.includes('\\') || val.startsWith('file:'));
}

export interface LogEntry {
  text: string;
  type: 'stdout' | 'stderr' | 'stdin' | 'system';
  time: number;
}

export interface ScriptProcessState {
  key: string;
  name: string;
  project: string | null;
  projectDir: string | null;
  canonicalDir: string | null;
  status: ScriptStatus;
  pid: number | null;
  childProcess: ChildProcessWithoutNullStreams | PtyHandle | null;
  ptyProcess: PtyHandle | null;
  isPty: boolean;
  stdin: Writable | { write: (chunk: string, enc?: string | (() => void), cb?: () => void) => boolean; writable: boolean; end: () => void; destroy?: () => void } | null;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
  exitCode: number | null;
  lastPrompt: string | null;
  activeRunId: number;
  logBuffer: RingBuffer;
  command: string | null;
  args: string[];
  ports: ExposedEndpoint[];
}

export interface RunScriptOptions {
  args?: string[] | undefined;
  discoveredScript?: { command?: string | undefined } | undefined;
  policy?: Partial<ResolvedScriptPolicy> | null | undefined;
  usePty?: boolean | undefined;
  cols?: number | undefined;
  rows?: number | undefined;
  authoritativeDir?: boolean | undefined;
}

export interface ScriptStatusSummary {
  name: string;
  project: string | null;
  dir: string | null;
  status: ScriptStatus;
  pid: number | null;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
  exitCode: number | null;
  prompt: string | null;
  ports?: ExposedEndpoint[] | undefined;
}

export type PromptHookMatcher = RegExp | ((text: string, state: ScriptProcessState) => boolean);

/**
 * In-memory circular ring buffer for script logs
 */
export class RingBuffer {
  maxLines: number;
  lines: LogEntry[];

  constructor(maxLines = 10000) {
    this.maxLines = maxLines;
    this.lines = [];
  }

  append(text: string, type: LogEntry['type'] = 'stdout'): LogEntry {
    const entry: LogEntry = {
      text,
      type,
      time: Date.now()
    };
    this.lines.push(entry);
    if (this.lines.length > this.maxLines) {
      this.lines.shift();
    }
    return entry;
  }

  getEntries(): LogEntry[] {
    return this.lines;
  }

  clear(): void {
    this.lines = [];
  }

  getLineCount(): number {
    return this.lines.length;
  }
}

export class ProcessManager extends EventEmitter {
  workspaceDir: string;
  scripts: Map<string, ScriptProcessState>;
  nodePty: unknown;
  _runSeq: number;
  promptHooks: PromptHookMatcher[];
  portMonitor: PortMonitor;

  constructor(workspaceDir: string = process.cwd(), portMonitorDeps: PortMonitorCollectorDeps = {}) {
    super();
    this.workspaceDir = canonicalizeDiskPath(path.resolve(workspaceDir)) || path.resolve(workspaceDir);
    this.scripts = new Map(); // scriptKey -> ScriptState
    this.nodePty = null;
    this._runSeq = 0;
    this.promptHooks = [
      /(?:\?|\[[yY]\/[nN]\]|\([yY]\/[nN]\)|password:|confirm:|select:|choose:)\s*$/i
    ];
    this.portMonitor = new PortMonitor(
      () => this._getMonitoredScripts(),
      (key, ports) => {
        const state = this.scripts.get(key);
        if (!state || (state.status !== 'running' && state.status !== 'needs_interaction')) {
          return;
        }
        state.ports = ports;
        const eventProject = state.project || null;
        this.emit('status', state.name, this._buildStatusSummary(state), eventProject);
      },
      portMonitorDeps
    );
  }

  private _getMonitoredScripts() {
    const active: Array<{
      key: string;
      pid: number;
      activeRunId: number;
      logEntries: ReturnType<RingBuffer['getEntries']>;
      currentPorts: ExposedEndpoint[];
    }> = [];
    for (const state of this.scripts.values()) {
      if ((state.status === 'running' || state.status === 'needs_interaction') && state.pid) {
        active.push({
          key: state.key,
          pid: state.pid,
          activeRunId: state.activeRunId,
          logEntries: state.logBuffer.getEntries(),
          currentPorts: state.ports
        });
      }
    }
    return active;
  }

  private _buildStatusSummary(state: ScriptProcessState): ScriptStatusSummary {
    const isRunning = state.status === 'running' || state.status === 'needs_interaction';
    const duration = isRunning && state.startedAt
      ? Date.now() - state.startedAt
      : state.durationMs;
    return {
      name: state.name,
      project: state.project,
      dir: state.canonicalDir || state.projectDir || null,
      status: state.status,
      pid: state.pid,
      startedAt: state.startedAt,
      endedAt: state.endedAt,
      durationMs: duration,
      exitCode: state.exitCode,
      prompt: state.lastPrompt || null,
      ports: [...state.ports]
    };
  }

  refreshPorts(): Promise<void> {
    return this.portMonitor.pollOnce();
  }

  /**
   * Registers a custom prompt hook (regex or function (text, state) => boolean).
   */
  addPromptHook(matcher: PromptHookMatcher): void {
    if (typeof matcher === 'function' || matcher instanceof RegExp) {
      this.promptHooks.push(matcher);
    }
  }

  /**
   * Evaluates text chunk against prompt hooks and updates state to 'needs_interaction'.
   */
  evaluatePromptHooks(
    scriptName: string,
    chunkText: string,
    state: ScriptProcessState,
    project: string | null = null
  ): boolean {
    if (!state || state.status !== 'running') return false;
    const ansiRegex = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, 'g');
    const clean = chunkText.replace(ansiRegex, '').trimEnd();
    if (!clean) return false;

    let matched = false;
    for (const hook of this.promptHooks) {
      if (typeof hook === 'function') {
        if (hook(clean, state)) {
          matched = true;
          break;
        }
      } else if (hook instanceof RegExp) {
        if (hook.test(clean)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      state.status = 'needs_interaction';
      state.lastPrompt = clean;
      this.emit('status', scriptName, {
        name: scriptName,
        project,
        dir: state.canonicalDir || state.projectDir || null,
        status: 'needs_interaction',
        startedAt: state.startedAt,
        durationMs: state.startedAt ? Date.now() - state.startedAt : 0,
        prompt: clean,
        ports: [...state.ports]
      }, project);
      return true;
    }
    return false;
  }

  getScriptKey(scriptName: string, project: string | null = null): string {
    return project ? `${project}::${scriptName}` : scriptName;
  }

  _matchesProject(
    state: ScriptProcessState,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): boolean {
    if (!project && !projectDir) return true;
    if (project && state.project === project) return true;

    const normProj = project ? normalizeProjectKey(project) : null;
    const normDir = projectDir ? normalizeProjectKey(projectDir) : null;

    if (normProj && state.project && normalizeProjectKey(state.project) === normProj) {
      return true;
    }

    if (normDir && state.projectDir && state.projectDir === normDir) {
      if (authoritativeDir) return true;
      const dirBase = path.basename(normDir).toLowerCase();
      const stateIsAlias = !state.project || isPathLike(state.project) || normalizeProjectKey(state.project) === dirBase;
      const queryIsAlias = !project || isPathLike(project) || normProj === dirBase;
      if (stateIsAlias && queryIsAlias) {
        return true;
      }
    }

    if (normProj && state.projectDir && state.projectDir === normProj) {
      return true;
    }

    return false;
  }

  /**
   * Finds an existing ScriptState matching scriptName and project/projectDir aliases.
   */
  findScriptState(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): ScriptProcessState | null {
    const exactKey = this.getScriptKey(scriptName, project);
    const exact = this.scripts.get(exactKey);
    if (exact) {
      return exact;
    }

    if (project || projectDir) {
      for (const state of this.scripts.values()) {
        if (state.name === scriptName && this._matchesProject(state, project, projectDir, authoritativeDir)) {
          return state;
        }
      }
    }

    const fallback = this.scripts.get(scriptName);
    if (fallback && (!project || !fallback.project)) {
      return fallback;
    }
    return null;
  }

  /**
   * Initializes or gets the state object for a script.
   */
  getOrCreateScriptState(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): ScriptProcessState {
    const existing = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (existing) {
      if (projectDir && !existing.projectDir) {
        existing.projectDir = normalizeProjectKey(projectDir);
      }
      if (projectDir && !existing.canonicalDir) {
        existing.canonicalDir = canonicalizeDiskPath(path.resolve(projectDir)) || projectDir;
      }
      return existing;
    }

    const key = this.getScriptKey(scriptName, project);
    const created: ScriptProcessState = {
      key,
      name: scriptName,
      project: project || null,
      projectDir: projectDir ? normalizeProjectKey(projectDir) : null,
      canonicalDir: projectDir ? (canonicalizeDiskPath(path.resolve(projectDir)) || projectDir) : null,
      status: 'idle',
      pid: null,
      childProcess: null,
      ptyProcess: null,
      isPty: false,
      stdin: null,
      startedAt: null,
      endedAt: null,
      durationMs: null,
      exitCode: null,
      lastPrompt: null,
      activeRunId: 0,
      logBuffer: new RingBuffer(10000),
      command: null,
      args: [],
      ports: []
    };
    this.scripts.set(key, created);
    return created;
  }

  /**
   * Returns summary info for all tracked scripts, optionally filtered by project.
   */
  getAllScriptStatuses(
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): Record<string, ScriptStatusSummary> {
    const res: Record<string, ScriptStatusSummary> = {};
    for (const [key, state] of this.scripts.entries()) {
      if ((project || projectDir) && !this._matchesProject(state, project, projectDir, authoritativeDir)) {
        continue;
      }

      const info = this._buildStatusSummary(state);

      if (project || projectDir) {
        res[state.name] = info;
      } else {
        res[key] = info;
      }
    }
    return res;
  }

  /**
   * Runs a script concurrently.
   */
  runScript(
    scriptName: string,
    pm: PackageManagerInfo | null | undefined,
    customCwd: string | null = null,
    project: string | null = null,
    options: RunScriptOptions = {}
  ): ScriptProcessState {
    const rawWorkingDir = customCwd || this.workspaceDir;
    const workingDir = canonicalizeDiskPath(path.resolve(rawWorkingDir)) || rawWorkingDir;
    const policy = options.policy || null;
    const spawnCwd = policy?.cwd
      ? (canonicalizeDiskPath(path.resolve(workingDir, policy.cwd)) || path.resolve(workingDir, policy.cwd))
      : workingDir;
    const state = this.getOrCreateScriptState(scriptName, project, workingDir, Boolean(options.authoritativeDir));

    // If already running, do not re-spawn
    if ((state.status === 'running' || state.status === 'needs_interaction') && (state.childProcess || state.ptyProcess)) {
      return state;
    }

    const eventProject = state.project || project;

    let execCmd: { command: string; args: string[] };
    if (options.discoveredScript && options.discoveredScript.command) {
      const parts = options.discoveredScript.command.split(' ');
      execCmd = {
        command: parts[0] || '',
        args: parts.slice(1)
      };
    } else {
      execCmd = buildScriptCommand(pm, scriptName);
    }

    const policyArgs = Array.isArray(policy?.args) ? policy.args.map(String) : [];
    const runtimeArgs = (policy?.allow_args !== false && Array.isArray(options.args))
      ? options.args.map(String)
      : [];
    const extraArgs = [...policyArgs, ...runtimeArgs];
    if (extraArgs.length > 0) {
      execCmd.args = [...execCmd.args, ...extraArgs];
    }
    const mergedEnv: Record<string, string | undefined> = {
      ...process.env,
      ...(policy?.env && typeof policy.env === 'object' ? policy.env : {}),
      FORCE_COLOR: '1',
      TERM: 'xterm-256color'
    };
    state.command = execCmd.command;
    state.args = execCmd.args;
    state.status = 'running';
    state.startedAt = Date.now();
    state.endedAt = null;
    state.durationMs = 0;
    state.exitCode = null;
    state.lastPrompt = null;
    state.ports = [];
    const runId = ++this._runSeq;
    state.activeRunId = runId;

    // Append system start message to logs
    const startNotice = state.logBuffer.append(
      `[antigravity-runner] Starting '${scriptName}'${eventProject ? ` (${eventProject})` : ''} via '${execCmd.command} ${execCmd.args.join(' ')}' in ${spawnCwd}\n`,
      'system'
    );
    this.emit('log', scriptName, startNotice, eventProject);

    this.emit('status', scriptName, {
      name: scriptName,
      project: eventProject,
      dir: state.canonicalDir || state.projectDir || null,
      status: 'running',
      startedAt: state.startedAt,
      durationMs: 0
    }, eventProject);

    const requestedPty = options.usePty !== undefined ? options.usePty : policy?.pty;
    const shouldPty = (requestedPty !== false) && isPtyBackendAvailable();

    if (shouldPty) {
      try {
        const isWin = process.platform === 'win32';
        const file = isWin ? (process.env.COMSPEC || 'cmd.exe') : (process.env.SHELL || '/bin/sh');
        const ptyArgs = isWin
          ? ['/d', '/s', '/c', `${execCmd.command} ${execCmd.args.join(' ')}`.trim()]
          : ['-c', `${execCmd.command} ${execCmd.args.join(' ')}`.trim()];

        const ptyProcess = spawnPtyProcess(file, ptyArgs, {
          name: 'xterm-256color',
          cols: options.cols || 120,
          rows: options.rows || 30,
          cwd: spawnCwd,
          useConpty: isWin,
          useConptyDll: isWin,
          env: {
            ...mergedEnv,
            TURBO_UI: 'tui'
          }
        });

        state.pid = ptyProcess.pid;
        state.ptyProcess = ptyProcess;
        state.childProcess = ptyProcess;
        this.portMonitor.notifyScriptStarted();
        state.stdin = {
          write: (chunk: string, enc?: string | (() => void), cb?: () => void) => {
            ptyProcess.write(chunk);
            if (typeof enc === 'function') enc();
            else if (typeof cb === 'function') cb();
            return true;
          },
          writable: true,
          end: () => {}
        };
        state.isPty = true;

        ptyProcess.onData((data) => {
          const text = data.toString();
          const entry = state.logBuffer.append(text, 'stdout');
          this.emit('log', scriptName, entry, eventProject);
          this.emit('pty_data', scriptName, text, eventProject);
          this.evaluatePromptHooks(scriptName, text, state, eventProject);
        });

        ptyProcess.onExit(({ exitCode }) => {
          if (!isWin) {
            try { ptyProcess.kill(); } catch {}
          }
          if (state.activeRunId !== runId) return;
          state.endedAt = Date.now();
          state.durationMs = state.endedAt - (state.startedAt || state.endedAt);
          state.exitCode = exitCode;
          state.ptyProcess = null;
          state.childProcess = null;
          state.stdin = null;
          state.ports = [];

          if (state.status !== 'stopped') {
            state.status = exitCode === 0 ? 'success' : 'failed';
          }
          this.portMonitor.notifyScriptEnded(state.key);

          const endNotice = state.logBuffer.append(
            `[antigravity-runner] Process finished with exit code ${exitCode} (${(state.durationMs / 1000).toFixed(1)}s)\n`,
            'system'
          );
          this.emit('log', scriptName, endNotice, eventProject);

          const statusInfo = {
            name: scriptName,
            project: eventProject,
            dir: state.canonicalDir || state.projectDir || null,
            status: state.status,
            startedAt: state.startedAt,
            endedAt: state.endedAt,
            durationMs: state.durationMs,
            exitCode,
            ports: []
          };

          this.emit('status', scriptName, statusInfo, eventProject);
          this.emit('exit', scriptName, statusInfo, eventProject);
        });

        return state;
      } catch (ptyErr) {
        const msg = ptyErr instanceof Error ? ptyErr.message : String(ptyErr);
        console.warn('[ProcessManager] PTY spawn failed, falling back to standard spawn:', msg);
      }
    }

    try {
      const child = spawn(execCmd.command, execCmd.args, {
        cwd: spawnCwd,
        shell: true,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: mergedEnv
      });

      state.pid = child.pid ?? null;
      state.childProcess = child;
      state.stdin = child.stdin;
      this.portMonitor.notifyScriptStarted();

      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        const entry = state.logBuffer.append(text, 'stdout');
        this.emit('log', scriptName, entry, eventProject);
        this.emit('pty_data', scriptName, text, eventProject);
        this.evaluatePromptHooks(scriptName, text, state, eventProject);
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        const entry = state.logBuffer.append(text, 'stderr');
        this.emit('log', scriptName, entry, eventProject);
        this.emit('pty_data', scriptName, text, eventProject);
        this.evaluatePromptHooks(scriptName, text, state, eventProject);
      });

      child.on('error', (err) => {
        const entry = state.logBuffer.append(`[antigravity-runner] Spawn error: ${err.message}\n`, 'stderr');
        this.emit('log', scriptName, entry, eventProject);
      });

      child.on('close', (code) => {
        if (state.activeRunId !== runId) return;
        state.endedAt = Date.now();
        state.durationMs = state.endedAt - (state.startedAt || state.endedAt);
        state.exitCode = code;
        state.childProcess = null;
        state.stdin = null;
        state.ports = [];

        if (state.status !== 'stopped') {
          state.status = code === 0 ? 'success' : 'failed';
        }
        this.portMonitor.notifyScriptEnded(state.key);

        const endNotice = state.logBuffer.append(
          `[antigravity-runner] Process finished with exit code ${code} (${(state.durationMs / 1000).toFixed(1)}s)\n`,
          'system'
        );
        this.emit('log', scriptName, endNotice, eventProject);

        const statusInfo = {
          name: scriptName,
          project: eventProject,
          dir: state.canonicalDir || state.projectDir || null,
          status: state.status,
          startedAt: state.startedAt,
          endedAt: state.endedAt,
          durationMs: state.durationMs,
          exitCode: code,
          ports: []
        };

        this.emit('status', scriptName, statusInfo, eventProject);
        this.emit('exit', scriptName, statusInfo, eventProject);
      });
    } catch (err) {
      if (state.activeRunId !== runId) return state;
      const msg = err instanceof Error ? err.message : String(err);
      state.status = 'failed';
      state.endedAt = Date.now();
      state.durationMs = state.endedAt - (state.startedAt || state.endedAt);
      const entry = state.logBuffer.append(`[antigravity-runner] Failed to launch: ${msg}\n`, 'stderr');
      this.emit('log', scriptName, entry, eventProject);
      this.emit('status', scriptName, {
        name: scriptName,
        project: eventProject,
        dir: state.canonicalDir || state.projectDir || null,
        status: 'failed',
        error: msg
      }, eventProject);
    }

    return state;
  }

  /**
   * Sends text input to a running script's stdin.
   */
  sendInput(
    scriptName: string,
    data: string,
    project: string | null = null,
    options: { raw?: boolean | undefined; projectDir?: string | null | undefined; authoritativeDir?: boolean | undefined } = {}
  ): boolean {
    if (typeof data !== 'string') {
      throw new TypeError('Input data must be a string');
    }

    const state = this.findScriptState(scriptName, project, options.projectDir || null, Boolean(options.authoritativeDir));

    if (!state || (state.status !== 'running' && state.status !== 'needs_interaction') || (!state.childProcess && !state.ptyProcess)) {
      throw new Error(`Cannot send input: script '${scriptName}' is not running`);
    }

    const isRaw = Boolean(options.raw);
    const eventProject = state.project || project;

    if (state.ptyProcess) {
      const formattedData = isRaw
        ? data
        : (data.endsWith('\r\n') || data.endsWith('\n') || data.endsWith('\r') ? data : `${data}\r\n`);
      state.ptyProcess.write(formattedData);

      if (state.status === 'needs_interaction') {
        state.status = 'running';
        state.lastPrompt = null;
        this.emit('status', scriptName, {
          name: scriptName,
          project: eventProject,
          dir: state.canonicalDir || state.projectDir || null,
          status: 'running',
          startedAt: state.startedAt,
          durationMs: state.startedAt ? Date.now() - state.startedAt : 0,
          ports: [...state.ports]
        }, eventProject);
      }

      // In interactive terminal sessions, raw keystrokes are echoed by the shell/TUI itself;
      // only record line-based form inputs to the log buffer for audit trail
      if (!isRaw) {
        const entry = state.logBuffer.append(`❯ ${data.trimEnd()}\n`, 'stdin');
        const inputEvent = { text: formattedData, raw: data, timestamp: Date.now() };
        this.emit('input', scriptName, inputEvent, eventProject);
        this.emit('log', scriptName, entry, eventProject);
      }
      return true;
    }

    const childProcess = state.childProcess as ChildProcessWithoutNullStreams | null;
    const stdin = state.stdin || childProcess?.stdin;
    if (!stdin || !stdin.writable) {
      throw new Error(`Cannot send input: stdin for script '${scriptName}' is not writable`);
    }

    const formattedData = isRaw ? data : (data.endsWith('\n') ? data : `${data}\n`);
    stdin.write(formattedData, 'utf-8');

    if (state.status === 'needs_interaction') {
      state.status = 'running';
      state.lastPrompt = null;
      this.emit('status', scriptName, {
        name: scriptName,
        project: eventProject,
        dir: state.canonicalDir || state.projectDir || null,
        status: 'running',
        startedAt: state.startedAt,
        durationMs: state.startedAt ? Date.now() - state.startedAt : 0,
        ports: [...state.ports]
      }, eventProject);
    }

    if (!isRaw) {
      const inputEvent = {
        text: formattedData,
        raw: data,
        timestamp: Date.now()
      };

      const entry = state.logBuffer.append(`❯ ${data.trimEnd()}\n`, 'stdin');
      this.emit('input', scriptName, inputEvent, eventProject);
      this.emit('log', scriptName, entry, eventProject);
    }

    return true;
  }

  /**
   * Resizes a running PTY session.
   */
  resizePty(
    scriptName: string,
    cols: number,
    rows: number,
    project: string | null = null,
    projectDir: string | null = null
  ): boolean {
    const state = this.findScriptState(scriptName, project, projectDir);
    if (state && state.ptyProcess && typeof state.ptyProcess.resize === 'function') {
      try {
        state.ptyProcess.resize(Number(cols) || 80, Number(rows) || 24);
        return true;
      } catch {}
    }
    return false;
  }

  /**
   * Terminates a running script and its full process tree.
   */
  stopScript(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): Promise<boolean> {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (!state || (state.status !== 'running' && state.status !== 'needs_interaction') || !state.pid) {
      return Promise.resolve(false);
    }

    state.status = 'stopped';
    state.ports = [];
    this.portMonitor.notifyScriptEnded(state.key);
    const pid = state.pid;
    const isPty = Boolean(state.ptyProcess);
    const childRef = isPty ? null : (state.childProcess as ChildProcessWithoutNullStreams | null);
    if (state.ptyProcess) {
      try { state.ptyProcess.kill(); } catch {}
      state.ptyProcess = null;
    }

    const destroyChildPipes = () => {
      if (!childRef) return;
      try { childRef.stdin?.destroy(); } catch {}
      try { childRef.stdout?.destroy(); } catch {}
      try { childRef.stderr?.destroy(); } catch {}
    };

    return new Promise((resolve) => {
      if (process.platform === 'win32') {
        // Windows process tree kill
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
          if (err) {
            try {
              (childRef || state.childProcess)?.kill('SIGKILL');
            } catch {}
          }
          destroyChildPipes();
          resolve(true);
        });
      } else {
        // POSIX process-group termination
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          try {
            (childRef || state.childProcess)?.kill('SIGTERM');
          } catch {}
        }

        if (!childRef || childRef.exitCode !== null || childRef.signalCode !== null) {
          destroyChildPipes();
          resolve(true);
          return;
        }

        const forceTimer = setTimeout(() => {
          try { process.kill(-pid, 'SIGKILL'); } catch {}
          destroyChildPipes();
          resolve(true);
        }, 300);
        forceTimer.unref();

        childRef.once('close', () => {
          clearTimeout(forceTimer);
          destroyChildPipes();
          resolve(true);
        });
      }
    });
  }

  /**
   * Retrieves log entries for a script.
   */
  getLogs(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): LogEntry[] {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    return state ? state.logBuffer.getEntries() : [];
  }

  /**
   * Clears logs for a script.
   */
  clearLogs(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): void {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (state) {
      state.logBuffer.clear();
      this.emit('clear_logs', scriptName, state.project || project);
    }
  }

  /**
   * Resets a non-running script's status back to 'idle' while preserving logs.
   */
  resetStatus(
    scriptName: string,
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): boolean {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (!state) return false;
    if ((state.status === 'running' || state.status === 'needs_interaction') && (state.childProcess || state.ptyProcess)) {
      return false;
    }

    state.status = 'idle';
    state.pid = null;
    state.startedAt = null;
    state.endedAt = null;
    state.durationMs = null;
    state.exitCode = null;
    state.lastPrompt = null;
    state.ports = [];
    this.portMonitor.notifyScriptEnded(state.key);

    const eventProject = state.project || project;
    this.emit('status', scriptName, {
      name: state.name,
      project: eventProject,
      dir: state.canonicalDir || state.projectDir || null,
      status: 'idle',
      startedAt: null,
      endedAt: null,
      durationMs: null,
      exitCode: null,
      prompt: null,
      ports: []
    }, eventProject);

    return true;
  }

  /**
   * Cleanly stops a running script (if active) and restarts it with the provided options.
   */
  async restartScript(
    scriptName: string,
    pm: PackageManagerInfo | null | undefined,
    customCwd: string | null = null,
    project: string | null = null,
    options: RunScriptOptions = {}
  ): Promise<ScriptProcessState> {
    const rawWorkingDir = customCwd || this.workspaceDir;
    const workingDir = canonicalizeDiskPath(path.resolve(rawWorkingDir)) || rawWorkingDir;
    const existing = this.findScriptState(scriptName, project, workingDir, Boolean(options.authoritativeDir));

    if (existing && (existing.status === 'running' || existing.status === 'needs_interaction')) {
      const exitPromise = new Promise<void>((resolve) => {
        if (!existing.childProcess && !existing.ptyProcess) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          this.off('exit', onExit);
          resolve();
        }, 2000);
        const onExit = (name: string, _info: unknown, proj?: string | null) => {
          if (name === existing.name && (!existing.project || !proj || proj === existing.project)) {
            clearTimeout(timer);
            this.off('exit', onExit);
            resolve();
          }
        };
        this.on('exit', onExit);
      });

      await this.stopScript(scriptName, project, workingDir, Boolean(options.authoritativeDir));
      await exitPromise;
      // Clear stale handle in case timeout elapsed before OS handle closed
      existing.ptyProcess = null;
      existing.childProcess = null;
      existing.stdin = null;
    }

    return this.runScript(scriptName, pm, customCwd, project, options);
  }

  /**
   * Stops all running processes (optionally scoped to a project).
   * Returns the array of script names that were signaled to stop.
   */
  async stopAll(
    project: string | null = null,
    projectDir: string | null = null,
    authoritativeDir = false
  ): Promise<string[]> {
    const promises: Array<Promise<boolean>> = [];
    const stoppedScripts: string[] = [];
    for (const [_key, state] of this.scripts.entries()) {
      if ((project || projectDir) && !this._matchesProject(state, project, projectDir, authoritativeDir)) {
        continue;
      }
      if (state.status === 'running' || state.status === 'needs_interaction') {
        stoppedScripts.push(state.name);
        promises.push(this.stopScript(state.name, state.project, state.canonicalDir || state.projectDir, Boolean(authoritativeDir)));
      }
    }
    await Promise.all(promises);
    return stoppedScripts;
  }
}
