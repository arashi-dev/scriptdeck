import readline from 'readline';
import { fileURLToPath } from 'url';
import {
  resolveEffectiveProjectConfig,
  applyProjectConfigPatch,
  sanitizeMcpRunOptions,
  sanitizeMcpLogOptions
} from '@scriptdeck/shared';
import { DaemonClient } from './daemon-client.js';

export const MCP_VERSION = '2024-11-05';

export function stripAnsi(str) {
  if (typeof str !== 'string') return '';
  return str
    // 1. Strip OSC sequences (e.g. terminal titles \x1b]0;...\x07 or \x1b]...\x1b\\) before CSI
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // 2. Strip CSI and Fe/Fp/nF ANSI escape sequences
    .replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]|\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '')
    // 3. Strip stray control characters (BEL, BS, etc.) while keeping \t, \n, \r
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

const TERMINAL_STATUSES = new Set(['success', 'failed', 'stopped', 'exited', 'finished', 'idle']);

export function formatCleanLogLines(entries, maxLines = 50, shouldStripAnsi = true) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { lines: [], totalLines: 0, text: '' };
  }

  const strings = entries.map(e => (typeof e === 'string' ? e : e?.text || ''));
  const hasNewlines = strings.some(s => s.includes('\n'));
  let combined = strings.join(hasNewlines ? '' : '\n');

  if (shouldStripAnsi) {
    combined = stripAnsi(combined);
  }

  const cleanedLines = [];
  for (const rawLine of combined.split(/\r?\n/)) {
    // Handle carriage return overwrites (spinners/progress bars)
    let line = rawLine;
    if (line.includes('\r')) {
      const segments = line.split('\r').filter(s => s.trim().length > 0);
      line = segments.length > 0 ? segments[segments.length - 1] : '';
    }
    line = line.trimEnd();
    if (!line.trim()) continue;
    // Skip TUI empty box-drawing padding rows (e.g. Turbo TUI empty columns)
    if (/^\s*[│|]\s*[│|]?\s*$/.test(line)) continue;
    cleanedLines.push(line);
  }

  const sliced = cleanedLines.slice(-maxLines);
  return {
    lines: sliced,
    totalLines: cleanedLines.length,
    text: sliced.join('\n')
  };
}

function uriToPath(uri) {
  if (!uri || typeof uri !== 'string') return null;
  if (uri.startsWith('file://')) {
    try {
      return fileURLToPath(uri);
    } catch {
      return decodeURIComponent(uri.replace(/^file:\/\/\/?/, ''));
    }
  }
  return uri;
}

const PROJECT_PARAM_SCHEMA = {
  type: 'string',
  description: 'Workspace absolute directory path (recommended when calling from a global MCP server) or project name/subdirectory. Defaults to server working directory.'
};

export const TOOLS = [
  {
    name: 'scriptdeck_list_scripts',
    description: 'List discovered scripts in the target project with execution status, allowance policy (`allowed`), description, and configured execution defaults.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    }
  },
  {
    name: 'scriptdeck_run_script',
    description: 'Run an allowed package script via ScriptDeck. Uses configured per-script defaults (`detach`, `timeout_seconds`, `pty`, `args`) when omitted; returns an error if the project is disabled or the script has `allowed: false`.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the script to execute (e.g. "dev", "test", "build")'
        },
        detach: {
          type: 'boolean',
          description: 'If true, runs in background and returns immediately (<500ms). Defaults to script config (`detach`) or false.'
        },
        project: PROJECT_PARAM_SCHEMA,
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional additional CLI arguments appended after configured base args (when allow_args is not false)'
        },
        timeout_seconds: {
          type: 'number',
          description: 'Maximum seconds to wait when detach is false before auto-detaching. Defaults to script config or 45.'
        },
        pty: {
          type: 'boolean',
          description: 'Override whether to allocate a PTY for this run. Defaults to script config or true.'
        }
      },
      required: ['script']
    }
  },
  {
    name: 'scriptdeck_restart_script',
    description: 'Atomically stop and restart an allowed script using configured policy and defaults.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the script to restart'
        },
        detach: {
          type: 'boolean',
          description: 'If true, restarts in background and returns immediately. Defaults to script config or false.'
        },
        project: PROJECT_PARAM_SCHEMA,
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional additional CLI arguments'
        },
        timeout_seconds: {
          type: 'number',
          description: 'Maximum seconds to wait when detach is false'
        },
        pty: {
          type: 'boolean',
          description: 'Override whether to allocate a PTY for this run'
        }
      },
      required: ['script']
    }
  },
  {
    name: 'scriptdeck_get_logs',
    description: 'Retrieve recent logs for a script. Strips ANSI escape codes and uses configured `lines`/`strip_ansi` defaults when omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the script whose logs to view'
        },
        project: PROJECT_PARAM_SCHEMA,
        lines: {
          type: 'number',
          description: 'Number of recent log lines to retrieve (max 200; defaults to script config or 50)'
        },
        strip_ansi: {
          type: 'boolean',
          description: 'Whether to strip ANSI color escape codes (defaults to script config or true)'
        }
      },
      required: ['script']
    }
  },
  {
    name: 'scriptdeck_stop_script',
    description: 'Stop a running script and terminate its entire process tree cleanly.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the running script to stop'
        },
        project: PROJECT_PARAM_SCHEMA
      },
      required: ['script']
    }
  },
  {
    name: 'scriptdeck_send_input',
    description: 'Send interactive standard input (e.g. "y\\n", password, or menu choice) to a running script PTY.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the running script'
        },
        input: {
          type: 'string',
          description: 'Text or keystrokes to deliver to the script stdin'
        },
        project: PROJECT_PARAM_SCHEMA
      },
      required: ['script', 'input']
    }
  },
  {
    name: 'scriptdeck_list_projects',
    description: 'List known ScriptDeck workspaces and currently tracked or running processes across projects.',
    inputSchema: {
      type: 'object',
      properties: {
        include_processes: {
          type: 'boolean',
          description: 'Include active and recent process statuses across all projects (default: true)',
          default: true
        }
      }
    }
  },
  {
    name: 'scriptdeck_get_config',
    description: 'Inspect the effective and raw `.scriptdeck.yaml` configuration (including inherited global/root defaults and schema metadata) for a project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    }
  },
  {
    name: 'scriptdeck_set_config',
    description: 'Write or update `.scriptdeck.yaml` using schema validation and versioned `$schema` syncing. RESTRICTED: ONLY call after explicit user approval (such as during `/scriptdeck-setup`); NEVER call autonomously to allow a disallowed script or bypass project policy.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA,
        enabled: {
          type: ['boolean', 'null'],
          description: 'Enable or disable ScriptDeck for this project (null unsets)'
        },
        defaults: {
          type: 'object',
          description: 'Project-level defaults patch (`allowed`, `detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`, `allow_args`, `env`, `cwd`)'
        },
        scripts: {
          type: 'object',
          description: 'Per-script configuration patch keyed by script name (set entry or field to null to unset)'
        },
        user_approved: {
          type: 'boolean',
          description: 'Must be true, confirming the user explicitly approved these configuration changes before writing'
        }
      },
      required: ['user_approved']
    }
  }
];

async function resolveProjectPolicyContext(client, project, scriptName) {
  let scriptsRes = null;
  if (typeof client.getScripts === 'function') {
    try {
      scriptsRes = await client.getScripts(project);
    } catch {}
  }

  const targetDir = scriptsRes?.dir || project;
  const item = (scriptsRes?.scripts || []).find((s) => s.name === scriptName) || null;
  const diskCfg = resolveEffectiveProjectConfig(targetDir);
  const diskPolicy = diskCfg.resolveScriptPolicy(scriptName);

  const enabled = typeof scriptsRes?.enabled === 'boolean' ? scriptsRes.enabled : diskCfg.enabled;
  const allowed = typeof item?.allowed === 'boolean' ? item.allowed : diskPolicy.allowed;

  return {
    enabled,
    configPath: scriptsRes?.configPath || diskCfg.configPath,
    policy: {
      ...diskPolicy,
      enabled,
      allowed,
      allowedSource: item?.allowedSource || diskPolicy.allowedSource,
      detach: typeof item?.detach === 'boolean' ? item.detach : diskPolicy.detach,
      timeout_seconds: typeof item?.timeout_seconds === 'number' ? item.timeout_seconds : diskPolicy.timeout_seconds,
      pty: typeof item?.pty === 'boolean' ? item.pty : diskPolicy.pty,
      lines: typeof item?.lines === 'number' ? item.lines : diskPolicy.lines,
      strip_ansi: typeof item?.strip_ansi === 'boolean' ? item.strip_ansi : diskPolicy.strip_ansi,
      args: Array.isArray(item?.args) ? item.args : diskPolicy.args,
      allow_args: typeof item?.allow_args === 'boolean' ? item.allow_args : diskPolicy.allow_args,
      description: item?.description ?? diskPolicy.description
    }
  };
}

function assertExecutionAllowed(ctx, script) {
  if (ctx.enabled === false) {
    throw new Error(`ScriptDeck is disabled for this project (${ctx.configPath}).`);
  }
  if (ctx.policy.allowed === false) {
    throw new Error(`Script '${script}' is not allowed in ScriptDeck configuration (${ctx.configPath}).`);
  }
}

async function waitForRunCompletion(client, { script, project, startRes, detach, timeoutSec }) {
  if (detach) {
    await new Promise(r => setTimeout(r, 200));
    try {
      const statusRes = await client.getScripts(project);
      const item = (statusRes.scripts || []).find(s => s.name === script);
      const status = item?.status || startRes?.status || 'running';
      const pid = item?.pid || startRes?.pid || null;

      if (status === 'failed' || status === 'stopped') {
        let outputTail = '';
        try {
          const logsRes = await client.getLogs(script, project);
          outputTail = formatCleanLogLines(logsRes.logs, 30, true).text;
        } catch {}
        return {
          ok: false,
          script,
          status,
          exitCode: item?.exitCode ?? 1,
          pid,
          mode: 'detached',
          outputTail,
          message: `Script '${script}' exited immediately with status '${status}'.`
        };
      }

      return {
        ok: true,
        script,
        status,
        pid,
        mode: 'detached',
        message: `Script '${script}' started in background. Use scriptdeck_get_logs to inspect or scriptdeck_stop_script to terminate.`
      };
    } catch {
      return {
        ok: true,
        script,
        status: startRes?.status || 'running',
        pid: startRes?.pid || null,
        mode: 'detached'
      };
    }
  }

  const startTime = Date.now();
  const maxWaitMs = timeoutSec * 1000;
  let finished = false;
  let finalStatus = 'exited';
  let exitCode = null;
  let durationMs = null;
  let promptText = null;

  while (Date.now() - startTime < maxWaitMs) {
    await new Promise(r => setTimeout(r, 250));
    try {
      const statusRes = await client.getScripts(project);
      const item = (statusRes.scripts || []).find(s => s.name === script);
      if (item && item.status === 'needs_interaction') {
        finished = true;
        finalStatus = 'needs_interaction';
        promptText = item.prompt || null;
        durationMs = item.durationMs || (Date.now() - startTime);
        break;
      }
      if (item && TERMINAL_STATUSES.has(item.status)) {
        finished = true;
        finalStatus = (item.status === 'failed' || item.status === 'stopped') ? item.status : 'exited';
        exitCode = item.exitCode ?? (item.status === 'failed' ? 1 : 0);
        durationMs = item.durationMs || (Date.now() - startTime);
        break;
      }
    } catch {}
  }

  if (finished) {
    let outputTail = '';
    try {
      const logsRes = await client.getLogs(script, project);
      outputTail = formatCleanLogLines(logsRes.logs, 30, true).text;
    } catch {}

    if (finalStatus === 'needs_interaction') {
      return {
        ok: false,
        script,
        status: 'needs_interaction',
        prompt: promptText,
        durationMs,
        outputTail,
        message: 'Script is waiting for interactive input. Use scriptdeck_send_input to respond or scriptdeck_stop_script to terminate.'
      };
    }

    return {
      ok: exitCode === 0 && finalStatus !== 'failed' && finalStatus !== 'stopped',
      script,
      status: finalStatus,
      exitCode,
      durationMs,
      outputTail
    };
  }

  try {
    const statusRes = await client.getScripts(project);
    const item = (statusRes.scripts || []).find(s => s.name === script);
    return {
      ok: true,
      script,
      status: item?.status || 'running',
      pid: item?.pid || startRes?.pid || null,
      warning: `Script execution timed out after ${timeoutSec}s. Process continues running in the background.`,
      message: 'Use scriptdeck_get_logs to check output or scriptdeck_stop_script to terminate.'
    };
  } catch {
    return {
      ok: true,
      script,
      status: 'running',
      pid: startRes?.pid || null,
      warning: `Script execution timed out after ${timeoutSec}s.`
    };
  }
}

export async function handleListScripts(client, args = {}) {
  const project = args.project || process.cwd();
  const res = await client.getScripts(project);
  const targetDir = res.dir || project;
  const diskCfg = resolveEffectiveProjectConfig(targetDir);

  const scripts = (res.scripts || []).map((s) => {
    const fallbackPolicy = diskCfg.resolveScriptPolicy(s.name);
    return {
      name: s.name,
      command: s.command,
      rawCommand: s.rawCommand || s.command,
      runner: s.runner || 'npm',
      source: s.source || 'package.json',
      status: s.status || 'idle',
      pid: s.pid || null,
      exitCode: s.exitCode ?? null,
      allowed: typeof s.allowed === 'boolean' ? s.allowed : fallbackPolicy.allowed,
      allowedSource: s.allowedSource || fallbackPolicy.allowedSource,
      description: s.description ?? fallbackPolicy.description,
      detach: typeof s.detach === 'boolean' ? s.detach : fallbackPolicy.detach,
      timeout_seconds: typeof s.timeout_seconds === 'number' ? s.timeout_seconds : fallbackPolicy.timeout_seconds,
      pty: typeof s.pty === 'boolean' ? s.pty : fallbackPolicy.pty,
      args: Array.isArray(s.args) ? s.args : fallbackPolicy.args
    };
  });

  const enabled = typeof res.enabled === 'boolean' ? res.enabled : diskCfg.enabled;
  const hasConfigFile = typeof res.hasConfigFile === 'boolean' ? res.hasConfigFile : diskCfg.hasConfigFile;
  const configPath = res.configPath || diskCfg.configPath;
  const defaults = res.defaults || diskCfg.defaults;

  if (scripts.length === 0 && !args._explicitProject && typeof client.getProjects === 'function') {
    try {
      const projRes = await client.getProjects();
      return {
        enabled,
        hasConfigFile,
        configPath,
        defaults,
        scripts: [],
        checkedDir: targetDir,
        hint: 'No scripts found in default directory. Pass the workspace absolute directory path or project name in the "project" argument.',
        knownProjects: (projRes.projects || []).slice(0, 20)
      };
    } catch {}
  }

  return {
    enabled,
    hasConfigFile,
    configPath,
    defaults,
    scripts
  };
}

export async function handleRunScript(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  assertExecutionAllowed(ctx, script);

  const sanitized = sanitizeMcpRunOptions(args, ctx.policy);
  if (sanitized.rejectedRuntimeArgs) {
    throw new Error(`Script '${script}' disallows extra CLI arguments (allow_args: false).`);
  }

  const startRes = await client.runScript(
    script,
    { args: sanitized.args, usePty: sanitized.usePty },
    project
  );

  return waitForRunCompletion(client, {
    script,
    project,
    startRes,
    detach: sanitized.detach,
    timeoutSec: sanitized.timeout_seconds
  });
}

export async function handleRestartScript(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  assertExecutionAllowed(ctx, script);

  const sanitized = sanitizeMcpRunOptions(args, ctx.policy);
  if (sanitized.rejectedRuntimeArgs) {
    throw new Error(`Script '${script}' disallows extra CLI arguments (allow_args: false).`);
  }

  let startRes;
  if (typeof client.restartScript === 'function') {
    startRes = await client.restartScript(
      script,
      { args: sanitized.args, usePty: sanitized.usePty },
      project
    );
  } else {
    if (typeof client.stopScript === 'function') {
      await client.stopScript(script, project).catch(() => {});
    }
    startRes = await client.runScript(
      script,
      { args: sanitized.args, usePty: sanitized.usePty },
      project
    );
  }

  return waitForRunCompletion(client, {
    script,
    project,
    startRes,
    detach: sanitized.detach,
    timeoutSec: sanitized.timeout_seconds
  });
}

export async function handleGetLogs(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  const logOpts = sanitizeMcpLogOptions(args, ctx.policy);

  const logsRes = await client.getLogs(script, project);
  const entries = Array.isArray(logsRes.logs) ? logsRes.logs : [];
  const cleaned = formatCleanLogLines(entries, logOpts.lines, logOpts.strip_ansi);

  return {
    script,
    project,
    status: logsRes.status || 'unknown',
    lineCount: cleaned.lines.length,
    totalLines: cleaned.totalLines,
    logs: cleaned.text
  };
}

export async function handleStopScript(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const res = await client.stopScript(script, project);
  return {
    ok: true,
    script,
    status: 'stopped',
    result: res
  };
}

export async function handleSendInput(client, args = {}) {
  const script = args.script;
  const input = args.input;
  if (!script) throw new Error('Missing required parameter: script');
  if (typeof input !== 'string') throw new Error('Missing required parameter: input');

  const project = args.project || process.cwd();
  const res = await client.sendInput(script, input, project);
  return {
    ok: true,
    script,
    sent: true,
    result: res
  };
}

export async function handleListProjects(client, args = {}) {
  const includeProcesses = args.include_processes !== false;
  let projects = [];
  if (typeof client.getProjects === 'function') {
    const res = await client.getProjects();
    projects = res.projects || [];
  }

  let processes = [];
  if (includeProcesses && typeof client.getPs === 'function') {
    try {
      const psRes = await client.getPs();
      processes = (psRes.scripts || []).filter((s) => s.status !== 'idle' || s.pid);
    } catch {}
  }

  return { projects, processes };
}

export async function handleGetConfig(client, args = {}) {
  const project = args.project || process.cwd();
  if (typeof client.getConfig === 'function') {
    return await client.getConfig(project);
  }
  const cfg = resolveEffectiveProjectConfig(project);
  return {
    project,
    dir: cfg.dir,
    enabled: cfg.enabled,
    hasConfigFile: cfg.hasConfigFile,
    configPath: cfg.configPath,
    rootConfigPath: cfg.rootConfigPath,
    globalConfigPath: cfg.globalConfigPath,
    schemaUrl: cfg.schemaUrl,
    parseError: cfg.parseError,
    defaults: cfg.defaults,
    scripts: cfg.scripts,
    rawTarget: cfg.rawTarget
  };
}

export async function handleSetConfig(client, args = {}) {
  if (args.user_approved !== true) {
    throw new Error('Refused: scriptdeck_set_config requires user_approved: true after explicit user confirmation.');
  }

  const project = args.project || process.cwd();
  const patch = {};
  if (args.enabled !== undefined) patch.enabled = args.enabled;
  if (args.defaults !== undefined) patch.defaults = args.defaults;
  if (args.scripts !== undefined) patch.scripts = args.scripts;

  if (Object.keys(patch).length === 0) {
    throw new Error('Nothing to update: provide at least one of enabled, defaults, or scripts.');
  }

  if (typeof client.setConfig === 'function') {
    return await client.setConfig(patch, project);
  }
  const updated = applyProjectConfigPatch(project, patch);
  return {
    ok: true,
    dir: updated.dir,
    enabled: updated.enabled,
    hasConfigFile: updated.hasConfigFile,
    configPath: updated.configPath,
    schemaUrl: updated.schemaUrl,
    defaults: updated.defaults,
    scripts: updated.scripts,
    rawTarget: updated.rawTarget
  };
}

export class McpServer {
  constructor(client, sendCallback, defaultRoot = null) {
    this.client = client;
    this.sendCallback = sendCallback;
    this.defaultRoot = defaultRoot;
  }

  async handleMessage(rawMessage) {
    let msg;
    try {
      msg = typeof rawMessage === 'string' ? JSON.parse(rawMessage) : rawMessage;
    } catch {
      this.sendError(null, -32700, 'Parse error');
      return;
    }

    if (!msg || typeof msg !== 'object') {
      this.sendError(null, -32600, 'Invalid Request');
      return;
    }

    if (msg.id === undefined || msg.id === null) {
      return;
    }

    const id = msg.id;
    const method = msg.method;
    const params = msg.params || {};

    switch (method) {
      case 'initialize': {
        const clientRoot =
          uriToPath(params.workspaceFolders?.[0]?.uri) ||
          uriToPath(params.rootUri) ||
          params.rootPath;
        if (clientRoot) {
          this.defaultRoot = clientRoot;
        }
        this.sendResult(id, {
          protocolVersion: MCP_VERSION,
          capabilities: {
            tools: {}
          },
          serverInfo: {
            name: 'scriptdeck',
            version: '1.0.0'
          }
        });
        break;
      }

      case 'ping':
        this.sendResult(id, {});
        break;

      case 'tools/list':
        this.sendResult(id, { tools: TOOLS });
        break;

      case 'tools/call':
        await this.handleToolCall(id, params);
        break;

      default:
        this.sendError(id, -32601, `Method not found: ${method}`);
        break;
    }
  }

  async handleToolCall(id, params) {
    const { name, arguments: rawArgs } = params;
    const toolArgs = {
      ...(rawArgs || {}),
      project: rawArgs?.project || this.defaultRoot || process.cwd(),
      _explicitProject: Boolean(rawArgs?.project)
    };
    try {
      let result;
      switch (name) {
        case 'scriptdeck_list_scripts':
          result = await handleListScripts(this.client, toolArgs);
          break;
        case 'scriptdeck_run_script':
          result = await handleRunScript(this.client, toolArgs);
          break;
        case 'scriptdeck_restart_script':
          result = await handleRestartScript(this.client, toolArgs);
          break;
        case 'scriptdeck_get_logs':
          result = await handleGetLogs(this.client, toolArgs);
          break;
        case 'scriptdeck_stop_script':
          result = await handleStopScript(this.client, toolArgs);
          break;
        case 'scriptdeck_send_input':
          result = await handleSendInput(this.client, toolArgs);
          break;
        case 'scriptdeck_list_projects':
          result = await handleListProjects(this.client, toolArgs);
          break;
        case 'scriptdeck_get_config':
          result = await handleGetConfig(this.client, toolArgs);
          break;
        case 'scriptdeck_set_config':
          result = await handleSetConfig(this.client, toolArgs);
          break;
        default:
          this.sendResult(id, {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true
          });
          return;
      }

      this.sendResult(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2)
          }
        ],
        isError: false
      });
    } catch (err) {
      this.sendResult(id, {
        content: [
          {
            type: 'text',
            text: `Error executing tool '${name}': ${err.message}`
          }
        ],
        isError: true
      });
    }
  }

  sendResult(id, result) {
    this.sendCallback({
      jsonrpc: '2.0',
      id,
      result
    });
  }

  sendError(id, code, message) {
    this.sendCallback({
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message
      }
    });
  }
}

export async function runMcpServer(options = {}) {
  const client = options.client || new DaemonClient(options.port);
  const inStream = options.inStream || process.stdin;
  const outStream = options.outStream || process.stdout;

  if (typeof client.ensureDaemonRunning === 'function') {
    client.ensureDaemonRunning(true).catch((err) => {
      process.stderr.write(`[scriptdeck mcp warning] Daemon warmup failed: ${err.message}\n`);
    });
  }

  const server = new McpServer(client, (response) => {
    outStream.write(JSON.stringify(response) + '\n');
  });

  const rl = readline.createInterface({
    input: inStream,
    terminal: false
  });

  const inFlight = new Set();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const p = Promise.resolve()
      .then(() => server.handleMessage(trimmed))
      .catch((err) => {
        process.stderr.write(`[scriptdeck mcp error] ${err.message}\n`);
      })
      .finally(() => {
        inFlight.delete(p);
      });
    inFlight.add(p);
  });

  return new Promise((resolve) => {
    rl.on('close', async () => {
      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight);
      }
      resolve();
    });
  });
}
