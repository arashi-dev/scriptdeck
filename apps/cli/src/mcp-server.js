import readline from 'readline';
import { fileURLToPath } from 'url';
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
    description: 'List available scripts in the target project or workspace with execution status (idle, running, exited, needs_interaction) and runner.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    }
  },
  {
    name: 'scriptdeck_run_script',
    description: 'Run a package script via ScriptDeck. Set detach: true for long-running servers and watchers to return immediately (<500ms). Set detach: false (default) for builds and tests to wait for completion and receive exit code and tail logs.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'The name of the script to execute (e.g. "dev", "test", "build")'
        },
        detach: {
          type: 'boolean',
          description: 'If true, runs in background and returns immediately (<500ms). If false, waits for script completion and returns exitCode and tail output.',
          default: false
        },
        project: PROJECT_PARAM_SCHEMA,
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional additional CLI arguments to append to the script'
        },
        timeout_seconds: {
          type: 'number',
          description: 'Maximum seconds to wait when detach: false before auto-detaching (default: 45)',
          default: 45
        }
      },
      required: ['script']
    }
  },
  {
    name: 'scriptdeck_get_logs',
    description: 'Retrieve recent logs for a script. Automatically strips ANSI escape codes and limits output lines to prevent token exhaustion.',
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
          description: 'Number of recent log lines to retrieve (default: 50, max: 200)',
          default: 50
        },
        strip_ansi: {
          type: 'boolean',
          description: 'Whether to strip ANSI color escape codes to conserve context tokens (default: true)',
          default: true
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
  }
];

export async function handleListScripts(client, args = {}) {
  const project = args.project || process.cwd();
  const res = await client.getScripts(project);
  const scripts = (res.scripts || []).map(s => ({
    name: s.name,
    command: s.command,
    runner: s.runner || 'npm',
    status: s.status || 'idle',
    pid: s.pid || null,
    exitCode: s.exitCode ?? null,
    isFavorite: Boolean(s.isFavorite)
  }));

  if (scripts.length === 0 && !args._explicitProject && typeof client.getProjects === 'function') {
    try {
      const projRes = await client.getProjects();
      return {
        scripts: [],
        checkedDir: res.dir || project,
        hint: 'No scripts found in default directory. Pass the workspace absolute directory path or project name in the "project" argument.',
        knownProjects: (projRes.projects || []).slice(0, 20)
      };
    } catch {}
  }

  return { scripts };
}

export async function handleRunScript(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const detach = Boolean(args.detach);
  const extraArgs = Array.isArray(args.args) ? args.args : [];
  const timeoutSec = Math.max(1, args.timeout_seconds || 45);

  const startRes = await client.runScript(script, { args: extraArgs }, project);

  if (detach) {
    // Short wait (~200ms) to ensure process did not instantly crash on spawn
    await new Promise(r => setTimeout(r, 200));
    try {
      const statusRes = await client.getScripts(project);
      const item = (statusRes.scripts || []).find(s => s.name === script);
      const status = item?.status || startRes.status || 'running';
      const pid = item?.pid || startRes.pid || null;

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
        status: startRes.status || 'running',
        pid: startRes.pid || null,
        mode: 'detached'
      };
    }
  }

  // Synchronous wait mode (detach: false)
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

  // Timed out: return auto-detached warning
  try {
    const statusRes = await client.getScripts(project);
    const item = (statusRes.scripts || []).find(s => s.name === script);
    return {
      ok: true,
      script,
      status: item?.status || 'running',
      pid: item?.pid || startRes.pid || null,
      warning: `Script execution timed out after ${timeoutSec}s. Process continues running in the background.`,
      message: "Use scriptdeck_get_logs to check output or scriptdeck_stop_script to terminate."
    };
  } catch {
    return {
      ok: true,
      script,
      status: 'running',
      pid: startRes.pid || null,
      warning: `Script execution timed out after ${timeoutSec}s.`
    };
  }
}

export async function handleGetLogs(client, args = {}) {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const maxLines = Math.min(Math.max(1, args.lines || 50), 200);
  const shouldStripAnsi = args.strip_ansi !== false;

  const logsRes = await client.getLogs(script, project);
  const entries = Array.isArray(logsRes.logs) ? logsRes.logs : [];
  const cleaned = formatCleanLogLines(entries, maxLines, shouldStripAnsi);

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

    // Notifications (no id)
    if (msg.id === undefined || msg.id === null) {
      if (msg.method === 'notifications/initialized') {
        // Client confirmed initialization; nothing to respond
      }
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
        case 'scriptdeck_get_logs':
          result = await handleGetLogs(this.client, toolArgs);
          break;
        case 'scriptdeck_stop_script':
          result = await handleStopScript(this.client, toolArgs);
          break;
        case 'scriptdeck_send_input':
          result = await handleSendInput(this.client, toolArgs);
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

  // Warm up daemon asynchronously so MCP initialize responds immediately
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
