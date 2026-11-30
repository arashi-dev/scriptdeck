import fs from 'fs';
import path from 'path';
import { spawn, execFile } from 'child_process';
import { EventEmitter } from 'events';
import { buildScriptCommand } from './pm-detector.js';
import { normalizeProjectKey } from './favorites-store.js';
import { canonicalizeDiskPath } from './project-resolver.js';

function isPathLike(val) {
  return typeof val === 'string' && (val.includes('/') || val.includes('\\') || val.startsWith('file:'));
}

let pty = null;
try {
  const ptyModule = await import('node-pty');
  pty = ptyModule.default || ptyModule;
} catch {}

/**
 * In-memory circular ring buffer for script logs
 */
export class RingBuffer {
  constructor(maxLines = 10000) {
    this.maxLines = maxLines;
    this.lines = [];
  }

  append(text, type = 'stdout') {
    const entry = {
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

  getEntries() {
    return this.lines;
  }

  clear() {
    this.lines = [];
  }

  getLineCount() {
    return this.lines.length;
  }
}

export class ProcessManager extends EventEmitter {
  constructor(workspaceDir = process.cwd()) {
    super();
    this.workspaceDir = canonicalizeDiskPath(path.resolve(workspaceDir)) || path.resolve(workspaceDir);
    this.scripts = new Map(); // scriptKey -> ScriptState
    this.nodePty = null;
    this._runSeq = 0;
    this.promptHooks = [
      /(?:\?|\[[yY]\/[nN]\]|\([yY]\/[nN]\)|password:|confirm:|select:|choose:)\s*$/i
    ];
  }

  /**
   * Registers a custom prompt hook (regex or function (text, state) => boolean).
   */
  addPromptHook(matcher) {
    if (typeof matcher === 'function' || matcher instanceof RegExp) {
      this.promptHooks.push(matcher);
    }
  }

  /**
   * Evaluates text chunk against prompt hooks and updates state to 'needs_interaction'.
   */
  evaluatePromptHooks(scriptName, chunkText, state, project = null) {
    if (!state || state.status !== 'running') return false;
    const clean = chunkText.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '').trimEnd();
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
        prompt: clean
      }, project);
      return true;
    }
    return false;
  }

  getScriptKey(scriptName, project = null) {
    return project ? `${project}::${scriptName}` : scriptName;
  }

  _matchesProject(state, project = null, projectDir = null, authoritativeDir = false) {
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
  findScriptState(scriptName, project = null, projectDir = null, authoritativeDir = false) {
    const exactKey = this.getScriptKey(scriptName, project);
    if (this.scripts.has(exactKey)) {
      return this.scripts.get(exactKey);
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
  getOrCreateScriptState(scriptName, project = null, projectDir = null, authoritativeDir = false) {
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
    this.scripts.set(key, {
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
      args: []
    });
    return this.scripts.get(key);
  }

  /**
   * Returns summary info for all tracked scripts, optionally filtered by project.
   */
  getAllScriptStatuses(project = null, projectDir = null, authoritativeDir = false) {
    const res = {};
    for (const [key, state] of this.scripts.entries()) {
      if ((project || projectDir) && !this._matchesProject(state, project, projectDir, authoritativeDir)) {
        continue;
      }

      const isRunning = (state.status === 'running' || state.status === 'needs_interaction');
      const duration = isRunning && state.startedAt
        ? Date.now() - state.startedAt
        : state.durationMs;

      const info = {
        name: state.name,
        project: state.project,
        dir: state.canonicalDir || state.projectDir || null,
        status: state.status,
        pid: state.pid,
        startedAt: state.startedAt,
        endedAt: state.endedAt,
        durationMs: duration,
        exitCode: state.exitCode,
        prompt: state.lastPrompt || null
      };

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
   *
   * @param {string} scriptName - Script name to run
   * @param {object} pm - Package manager info (from detectPackageManager)
   * @param {string} [customCwd] - Optional directory override
   * @param {string} [project] - Optional project identifier
   * @param {object} [options] - Optional run options (args, discoveredScript)
   */
  runScript(scriptName, pm, customCwd = null, project = null, options = {}) {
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

    let execCmd;
    if (options.discoveredScript && options.discoveredScript.command) {
      const parts = options.discoveredScript.command.split(' ');
      execCmd = {
        command: parts[0],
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
    const mergedEnv = {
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
    const shouldPty = (requestedPty !== false) && Boolean(pty);

    if (shouldPty) {
      try {
        const isWin = process.platform === 'win32';
        const file = isWin ? (process.env.COMSPEC || 'cmd.exe') : (process.env.SHELL || '/bin/sh');
        const ptyArgs = isWin
          ? ['/d', '/s', '/c', `${execCmd.command} ${execCmd.args.join(' ')}`.trim()]
          : ['-c', `${execCmd.command} ${execCmd.args.join(' ')}`.trim()];

        const ptyProcess = pty.spawn(file, ptyArgs, {
          name: 'xterm-256color',
          cols: options.cols || 120,
          rows: options.rows || 30,
          cwd: spawnCwd,
          useConpty: isWin,
          env: {
            ...mergedEnv,
            TURBO_UI: 'tui'
          }
        });

        state.pid = ptyProcess.pid;
        state.ptyProcess = ptyProcess;
        state.childProcess = ptyProcess;
        state.stdin = {
          write: (chunk, enc, cb) => {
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
          try { ptyProcess.kill(); } catch {}
          if (state.activeRunId !== runId) return;
          state.endedAt = Date.now();
          state.durationMs = state.endedAt - state.startedAt;
          state.exitCode = exitCode;
          state.ptyProcess = null;
          state.childProcess = null;
          state.stdin = null;

          if (state.status !== 'stopped') {
            state.status = exitCode === 0 ? 'success' : 'failed';
          }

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
            exitCode
          };

          this.emit('status', scriptName, statusInfo, eventProject);
          this.emit('exit', scriptName, statusInfo, eventProject);
        });

        return state;
      } catch (ptyErr) {
        console.warn(`[ProcessManager] PTY spawn failed, falling back to standard spawn:`, ptyErr.message);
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

      state.pid = child.pid;
      state.childProcess = child;
      state.stdin = child.stdin;

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        const entry = state.logBuffer.append(text, 'stdout');
        this.emit('log', scriptName, entry, eventProject);
        this.emit('pty_data', scriptName, text, eventProject);
        this.evaluatePromptHooks(scriptName, text, state, eventProject);
      });

      child.stderr.on('data', (chunk) => {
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
        state.durationMs = state.endedAt - state.startedAt;
        state.exitCode = code;
        state.childProcess = null;
        state.stdin = null;

        if (state.status !== 'stopped') {
          state.status = code === 0 ? 'success' : 'failed';
        }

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
          exitCode: code
        };

        this.emit('status', scriptName, statusInfo, eventProject);
        this.emit('exit', scriptName, statusInfo, eventProject);
      });
    } catch (err) {
      if (state.activeRunId !== runId) return state;
      state.status = 'failed';
      state.endedAt = Date.now();
      state.durationMs = state.endedAt - state.startedAt;
      const entry = state.logBuffer.append(`[antigravity-runner] Failed to launch: ${err.message}\n`, 'stderr');
      this.emit('log', scriptName, entry, eventProject);
      this.emit('status', scriptName, { name: scriptName, project: eventProject, dir: state.canonicalDir || state.projectDir || null, status: 'failed', error: err.message }, eventProject);
    }

    return state;
  }

  /**
   * Sends text input to a running script's stdin.
   *
   * @param {string} scriptName - Target script name
   * @param {string} data - Input string to write to stdin
   * @param {string} [project] - Optional project identifier
   * @param {object} [options] - Optional input options ({ raw: boolean })
   * @returns {boolean} Whether input was successfully written
   */
  sendInput(scriptName, data, project = null, options = {}) {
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
          durationMs: state.startedAt ? Date.now() - state.startedAt : 0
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

    const stdin = state.stdin || state.childProcess.stdin;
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
        durationMs: state.startedAt ? Date.now() - state.startedAt : 0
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
  resizePty(scriptName, cols, rows, project = null, projectDir = null) {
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
  stopScript(scriptName, project = null, projectDir = null, authoritativeDir = false) {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (!state || (state.status !== 'running' && state.status !== 'needs_interaction') || !state.pid) {
      return Promise.resolve(false);
    }

    state.status = 'stopped';
    const pid = state.pid;
    const isPty = Boolean(state.ptyProcess);
    const childRef = isPty ? null : state.childProcess;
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
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], (err) => {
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
  getLogs(scriptName, project = null, projectDir = null, authoritativeDir = false) {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    return state ? state.logBuffer.getEntries() : [];
  }

  /**
   * Clears logs for a script.
   */
  clearLogs(scriptName, project = null, projectDir = null, authoritativeDir = false) {
    const state = this.findScriptState(scriptName, project, projectDir, authoritativeDir);
    if (state) {
      state.logBuffer.clear();
      this.emit('clear_logs', scriptName, state.project || project);
    }
  }

  /**
   * Resets a non-running script's status back to 'idle' while preserving logs.
   */
  resetStatus(scriptName, project = null, projectDir = null, authoritativeDir = false) {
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
      prompt: null
    }, eventProject);

    return true;
  }

  /**
   * Cleanly stops a running script (if active) and restarts it with the provided options.
   */
  async restartScript(scriptName, pm, customCwd = null, project = null, options = {}) {
    const rawWorkingDir = customCwd || this.workspaceDir;
    const workingDir = canonicalizeDiskPath(path.resolve(rawWorkingDir)) || rawWorkingDir;
    const existing = this.findScriptState(scriptName, project, workingDir, Boolean(options.authoritativeDir));

    if (existing && (existing.status === 'running' || existing.status === 'needs_interaction')) {
      const exitPromise = new Promise((resolve) => {
        if (!existing.childProcess && !existing.ptyProcess) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          this.off('exit', onExit);
          resolve();
        }, 2000);
        const onExit = (name, _info, proj) => {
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
  async stopAll(project = null, projectDir = null, authoritativeDir = false) {
    const promises = [];
    const stoppedScripts = [];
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

function scriptKey(name, project) {
  return project ? `${project}::${name}` : name;
}
