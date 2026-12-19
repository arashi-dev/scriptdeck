import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  getRuntimeVersion,
  resolveEffectiveProjectConfig,
  applyProjectConfigPatch,
  sanitizeMcpRunOptions,
  sanitizeMcpLogOptions,
  type ExposedEndpoint,
  type ProjectConfigPatch,
  type ResolvedScriptPolicy,
  type ScriptPolicyDefaults
} from '@scriptdeck/shared';
import { DaemonClient } from './daemon-client.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MCP_VERSION = '2024-11-05';

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI_C1 = String.fromCharCode(0x9b);
const OSC_ANSI_RE = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const CSI_ANSI_RE = new RegExp(
  `[${ESC}${CSI_C1}][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]|${ESC}(?:[@-Z\\\\-_]|\\[[0-?]*[ -/]*[@-~])`,
  'g'
);
const CTRL_CHAR_RE = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}${String.fromCharCode(12)}${String.fromCharCode(14)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  'g'
);

export function stripAnsi(str: string | null | undefined): string {
  if (typeof str !== 'string') return '';
  return str.replace(OSC_ANSI_RE, '').replace(CSI_ANSI_RE, '').replace(CTRL_CHAR_RE, '');
}

const TERMINAL_STATUSES = new Set(['success', 'failed', 'stopped', 'exited', 'finished', 'idle']);

export type LogEntryLike = string | { text?: string | undefined };

export function formatCleanLogLines(
  entries: LogEntryLike[] | null | undefined,
  maxLines = 50,
  shouldStripAnsi = true
): { lines: string[]; totalLines: number; text: string } {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { lines: [], totalLines: 0, text: '' };
  }

  const strings = entries.map((e) => (typeof e === 'string' ? e : e?.text || ''));
  const hasNewlines = strings.some((s) => s.includes('\n'));
  let combined = strings.join(hasNewlines ? '' : '\n');

  if (shouldStripAnsi) {
    combined = stripAnsi(combined);
  }

  const cleanedLines: string[] = [];
  for (const rawLine of combined.split(/\r?\n/)) {
    // Handle carriage return overwrites (spinners/progress bars)
    let line = rawLine;
    if (line.includes('\r')) {
      const segments = line.split('\r').filter((s) => s.trim().length > 0);
      line = segments.length > 0 ? segments[segments.length - 1] || '' : '';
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

function uriToPath(uri: unknown): string | null {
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
  description:
    'Workspace absolute directory path (recommended when calling from a global MCP server) or project name/subdirectory. Defaults to server working directory.'
};

export function resolveMcpAppHtmlPath(): string | null {
  const candidates = [
    process.env.SCRIPTDECK_MCP_APP_HTML,
    path.resolve(__dirname, '..', '..', '..', 'dist', 'apps', 'antigravity', 'mcp-app.html'),
    path.resolve(__dirname, '..', '..', 'antigravity', 'dist', 'mcp-app.html'),
    path.resolve(__dirname, '..', '..', 'antigravity', 'mcp-app.html')
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => fs.existsSync(p)) || candidates[0] || null;
}

export function readMcpAppHtml(htmlPath: string | null = resolveMcpAppHtmlPath()): string | null {
  if (!htmlPath || !fs.existsSync(htmlPath)) return null;
  try {
    return fs.readFileSync(htmlPath, 'utf8');
  } catch {
    return null;
  }
}

export const TOOLS = [
  {
    name: 'scriptdeck_command_deck',
    title: 'ScriptDeck',
    description:
      'Open the interactive ScriptDeck Command Deck UI view to browse workspaces, manage favorites, run/stop scripts, and stream logs.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    },
    _meta: {
      ui: {
        resourceUri: MCP_APP_RESOURCE_URI
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'ScriptDeck' },
          { type: 'aux_pane', title: 'ScriptDeck', hideFloatingComposer: true }
        ]
      }
    }
  },
  {
    name: 'scriptdeck_toggle_favorite',
    description: 'Toggle favorite pinning for a project script from the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'Script name' },
        project: PROJECT_PARAM_SCHEMA
      },
      required: ['script']
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_stop_all',
    description: 'Stop all running scripts globally or within a project from the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_clear_logs',
    description: 'Clear buffered logs for a script from the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'Script name' },
        project: PROJECT_PARAM_SCHEMA
      },
      required: ['script']
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_reset_script',
    description: 'Reset a non-running script status back to idle from the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'Script name' },
        project: PROJECT_PARAM_SCHEMA
      },
      required: ['script']
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_set_view_state',
    description: 'Report active focused log viewing state to suppress background notifications cleanly.',
    inputSchema: {
      type: 'object',
      properties: {
        activeScript: { type: ['string', 'null'] },
        project: { type: ['string', 'null'] },
        isFocused: { type: 'boolean' }
      }
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_get_update_status',
    description: 'Retrieve ScriptDeck update status for the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean' }
      }
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_apply_update',
    description: 'Trigger a staged ScriptDeck self-update from the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        force: { type: 'boolean' }
      }
    },
    _meta: {
      ui: {
        visibility: ['app']
      }
    }
  },
  {
    name: 'scriptdeck_list_scripts',
    description:
      'List discovered scripts in the target project with execution status, singleton-runner policy (`allowed`), description, and configured execution defaults.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    }
  },
  {
    name: 'scriptdeck_run_script',
    description:
      'Run a script allowed in ScriptDeck\'s 1-at-a-time runner. Uses configured per-script defaults (`detach`, `timeout_seconds`, `pty`, `args`) when omitted; returns an error if the project is disabled or `allowed: false` (run `allowed: false` scripts directly in shell).',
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
    description: 'Atomically stop and restart an allowed script using configured singleton-runner policy and defaults.',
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
    description:
      'Retrieve recent logs for a script. Strips ANSI escape codes and uses configured `lines`/`strip_ansi` defaults when omitted.',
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
    description:
      'Inspect the effective and raw `.scriptdeck.yaml` configuration (including inherited global/root defaults and schema metadata) for a project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PARAM_SCHEMA
      }
    }
  },
  {
    name: 'scriptdeck_set_config',
    description:
      'Write or update `.scriptdeck.yaml` using schema validation and versioned `$schema` syncing. RESTRICTED: ONLY call after explicit user approval (such as during `/scriptdeck-setup`); NEVER call autonomously to alter runner policy or bypass project config.',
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
          description:
            'Project-level defaults patch (`allowed`, `detach`, `timeout_seconds`, `pty`, `lines`, `strip_ansi`, `args`, `allow_args`, `env`, `cwd`)'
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

export interface McpScriptInfo {
  name: string;
  command?: string | null | undefined;
  rawCommand?: string | null | undefined;
  runner?: string | null | undefined;
  source?: string | null | undefined;
  status?: string | null | undefined;
  pid?: number | null | undefined;
  exitCode?: number | null | undefined;
  startedAt?: number | null | undefined;
  durationMs?: number | null | undefined;
  prompt?: string | null | undefined;
  ports?: ExposedEndpoint[] | undefined;
  isFavorite?: boolean | undefined;
  allowed?: boolean | undefined;
  allowedSource?: string | null | undefined;
  description?: string | null | undefined;
  detach?: boolean | undefined;
  timeout_seconds?: number | undefined;
  pty?: boolean | undefined;
  lines?: number | undefined;
  strip_ansi?: boolean | undefined;
  args?: string[] | undefined;
  allow_args?: boolean | undefined;
}

export interface McpScriptsResponse {
  dir?: string | undefined;
  labels?: string[] | undefined;
  packageManager?: string | { name?: string } | undefined;
  enabled?: boolean | undefined;
  hasConfigFile?: boolean | undefined;
  configPath?: string | undefined;
  defaults?: Partial<ScriptPolicyDefaults> | Record<string, unknown> | undefined;
  scripts?: McpScriptInfo[] | undefined;
}

export interface McpClientLike {
  ensureDaemonRunning?: ((silent?: boolean) => Promise<unknown>) | undefined;
  getScripts?: ((project?: string | null) => Promise<McpScriptsResponse>) | undefined;
  runScript?: ((script: string, options?: Record<string, unknown>, project?: string | null) => Promise<{ status?: string | undefined; pid?: number | null | undefined }>) | undefined;
  restartScript?: ((script: string, options?: Record<string, unknown>, project?: string | null) => Promise<{ status?: string | undefined; pid?: number | null | undefined }>) | undefined;
  stopScript?: ((script: string, project?: string | null) => Promise<unknown>) | undefined;
  getLogs?: ((script: string, project?: string | null) => Promise<{ status?: string | undefined; logs?: LogEntryLike[] | undefined }>) | undefined;
  sendInput?: ((script: string, input: string, project?: string | null) => Promise<unknown>) | undefined;
  getProjects?: (() => Promise<{ projects?: Array<Record<string, unknown>> | undefined; lastActiveProject?: Record<string, unknown> | null | undefined }>) | undefined;
  getPs?: (() => Promise<{ scripts?: Array<{ status?: string | null | undefined; pid?: number | null | undefined } & Record<string, unknown>> | undefined }>) | undefined;
  getConfig?: ((project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  setConfig?: ((patch: ProjectConfigPatch | Record<string, unknown>, project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  toggleFavorite?: ((script: string, project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  stopAll?: ((project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  clearLogs?: ((script: string, project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  resetScript?: ((script: string, project?: string | null) => Promise<Record<string, unknown>>) | undefined;
  setViewState?: ((patch: { activeScript?: string | null | undefined; project?: string | null | undefined; isFocused?: boolean | undefined }) => Promise<Record<string, unknown>>) | undefined;
  getUpdateStatus?: ((refresh?: boolean) => Promise<Record<string, unknown>>) | undefined;
  applyUpdate?: ((force?: boolean) => Promise<Record<string, unknown>>) | undefined;
}

async function resolveProjectPolicyContext(
  client: McpClientLike,
  project: string,
  scriptName: string
): Promise<{ enabled: boolean; configPath: string; policy: ResolvedScriptPolicy & { enabled: boolean } }> {
  let scriptsRes: McpScriptsResponse | null = null;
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
      allowedSource:
        item?.allowedSource === 'explicit' || item?.allowedSource === 'default'
          ? item.allowedSource
          : diskPolicy.allowedSource,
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

function assertExecutionAllowed(
  ctx: { enabled: boolean; configPath: string; policy: { allowed: boolean } },
  script: string
): void {
  if (ctx.enabled === false) {
    throw new Error(`ScriptDeck is disabled for this project (${ctx.configPath}).`);
  }
  if (ctx.policy.allowed === false) {
    throw new Error(`Script '${script}' is not allowed in ScriptDeck configuration (${ctx.configPath}).`);
  }
}

export interface McpRunCompletionResult {
  ok: boolean;
  script: string;
  status: string;
  exitCode?: number | null | undefined;
  pid?: number | null | undefined;
  mode?: string | undefined;
  startedAt?: number | null | undefined;
  durationMs?: number | null | undefined;
  prompt?: string | null | undefined;
  ports?: ExposedEndpoint[] | undefined;
  isFavorite?: boolean | undefined;
  outputTail?: string | undefined;
  warning?: string | undefined;
  message?: string | undefined;
}

export interface McpLogsResult {
  script: string;
  project: string;
  status: string;
  lineCount: number;
  totalLines: number;
  logs: string;
}

async function waitForRunCompletion(
  client: McpClientLike,
  {
    script,
    project,
    startRes,
    detach,
    timeoutSec
  }: {
    script: string;
    project: string;
    startRes: { status?: string | undefined; pid?: number | null | undefined };
    detach: boolean;
    timeoutSec: number;
  }
): Promise<McpRunCompletionResult> {
  if (detach) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const statusRes = await client.getScripts?.(project);
      const item = (statusRes?.scripts || []).find((s) => s.name === script);
      const status = item?.status || startRes?.status || 'running';
      const pid = item?.pid || startRes?.pid || null;

      if (status === 'failed' || status === 'stopped') {
        let outputTail = '';
        try {
          const logsRes = await client.getLogs?.(script, project);
          outputTail = formatCleanLogLines(logsRes?.logs, 30, true).text;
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
        ports: Array.isArray(item?.ports) ? item.ports : [],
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
  let exitCode: number | null = null;
  let durationMs: number | null = null;
  let promptText: string | null = null;

  while (Date.now() - startTime < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const statusRes = await client.getScripts?.(project);
      const item = (statusRes?.scripts || []).find((s) => s.name === script);
      if (item && item.status === 'needs_interaction') {
        finished = true;
        finalStatus = 'needs_interaction';
        promptText = item.prompt || null;
        durationMs = item.durationMs || Date.now() - startTime;
        break;
      }
      if (item && item.status && TERMINAL_STATUSES.has(item.status)) {
        finished = true;
        finalStatus = item.status === 'failed' || item.status === 'stopped' ? item.status : 'exited';
        exitCode = item.exitCode ?? (item.status === 'failed' ? 1 : 0);
        durationMs = item.durationMs || Date.now() - startTime;
        break;
      }
    } catch {}
  }

  if (finished) {
    let outputTail = '';
    try {
      const logsRes = await client.getLogs?.(script, project);
      outputTail = formatCleanLogLines(logsRes?.logs, 30, true).text;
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
    const statusRes = await client.getScripts?.(project);
    const item = (statusRes?.scripts || []).find((s) => s.name === script);
    return {
      ok: true,
      script,
      status: item?.status || 'running',
      pid: item?.pid || startRes?.pid || null,
      ports: Array.isArray(item?.ports) ? item.ports : [],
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

export async function handleListScripts(
  client: McpClientLike,
  args: { project?: string | undefined; _explicitProject?: boolean | undefined } = {}
): Promise<Record<string, unknown>> {
  const project = args.project || process.cwd();
  const res = (await client.getScripts?.(project)) || {};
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
      startedAt: s.startedAt ?? null,
      durationMs: s.durationMs ?? null,
      ports: Array.isArray(s.ports) ? s.ports : [],
      ...(typeof s.isFavorite === 'boolean' ? { isFavorite: s.isFavorite } : {}),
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
    ...(res.dir ? { dir: res.dir } : {}),
    ...(Array.isArray(res.labels) ? { labels: res.labels } : {}),
    ...(res.packageManager ? { packageManager: res.packageManager } : {}),
    enabled,
    hasConfigFile,
    configPath,
    defaults,
    scripts
  };
}

export async function handleCommandDeck(
  client: McpClientLike,
  args: { project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  const { projects, processes, lastActiveProject } = await handleListProjects(client, { include_processes: true });
  return {
    projects,
    processes,
    ...(lastActiveProject !== undefined ? { lastActiveProject } : {}),
    ...(args.project ? { activeProject: args.project } : {})
  };
}

export async function handleToggleFavorite(
  client: McpClientLike,
  args: { script?: string | undefined; project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  if (!args.script) throw new Error('Missing required parameter: script');
  const project = args.project || process.cwd();
  return (await client.toggleFavorite?.(args.script, project)) || { ok: false };
}

export async function handleStopAll(
  client: McpClientLike,
  args: { project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  return (await client.stopAll?.(args.project || null)) || { ok: true, stoppedScripts: [] };
}

export async function handleClearLogs(
  client: McpClientLike,
  args: { script?: string | undefined; project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  if (!args.script) throw new Error('Missing required parameter: script');
  const project = args.project || process.cwd();
  return (await client.clearLogs?.(args.script, project)) || { ok: false };
}

export async function handleResetScript(
  client: McpClientLike,
  args: { script?: string | undefined; project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  if (!args.script) throw new Error('Missing required parameter: script');
  const project = args.project || process.cwd();
  return (await client.resetScript?.(args.script, project)) || { ok: false };
}

export async function handleRunScript(
  client: McpClientLike,
  args: {
    script?: string | undefined;
    project?: string | undefined;
    detach?: boolean | undefined;
    args?: unknown[] | undefined;
    timeout_seconds?: number | undefined;
    pty?: boolean | undefined;
  } = {}
): Promise<McpRunCompletionResult> {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  assertExecutionAllowed(ctx, script);

  const sanitized = sanitizeMcpRunOptions(args, ctx.policy);
  if (sanitized.rejectedRuntimeArgs) {
    throw new Error(`Script '${script}' disallows extra CLI arguments (allow_args: false).`);
  }

  const startRes = (await client.runScript?.(script, { args: sanitized.args, usePty: sanitized.usePty }, project)) || {};

  return waitForRunCompletion(client, {
    script,
    project,
    startRes,
    detach: sanitized.detach,
    timeoutSec: sanitized.timeout_seconds
  });
}

export async function handleRestartScript(
  client: McpClientLike,
  args: {
    script?: string | undefined;
    project?: string | undefined;
    detach?: boolean | undefined;
    args?: unknown[] | undefined;
    timeout_seconds?: number | undefined;
    pty?: boolean | undefined;
  } = {}
): Promise<McpRunCompletionResult> {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  assertExecutionAllowed(ctx, script);

  const sanitized = sanitizeMcpRunOptions(args, ctx.policy);
  if (sanitized.rejectedRuntimeArgs) {
    throw new Error(`Script '${script}' disallows extra CLI arguments (allow_args: false).`);
  }

  let startRes: { status?: string | undefined; pid?: number | null | undefined };
  if (typeof client.restartScript === 'function') {
    startRes = await client.restartScript(script, { args: sanitized.args, usePty: sanitized.usePty }, project);
  } else {
    if (typeof client.stopScript === 'function') {
      await client.stopScript(script, project).catch(() => {});
    }
    startRes = (await client.runScript?.(script, { args: sanitized.args, usePty: sanitized.usePty }, project)) || {};
  }

  return waitForRunCompletion(client, {
    script,
    project,
    startRes,
    detach: sanitized.detach,
    timeoutSec: sanitized.timeout_seconds
  });
}

export async function handleGetLogs(
  client: McpClientLike,
  args: {
    script?: string | undefined;
    project?: string | undefined;
    lines?: number | undefined;
    strip_ansi?: boolean | undefined;
  } = {}
): Promise<McpLogsResult> {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const ctx = await resolveProjectPolicyContext(client, project, script);
  const logOpts = sanitizeMcpLogOptions(args, ctx.policy);

  const logsRes = (await client.getLogs?.(script, project)) || {};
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

export async function handleStopScript(
  client: McpClientLike,
  args: { script?: string | undefined; project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  const script = args.script;
  if (!script) throw new Error('Missing required parameter: script');

  const project = args.project || process.cwd();
  const res = await client.stopScript?.(script, project);
  return {
    ok: true,
    script,
    status: 'stopped',
    result: res
  };
}

export async function handleSendInput(
  client: McpClientLike,
  args: { script?: string | undefined; input?: string | undefined; project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
  const script = args.script;
  const input = args.input;
  if (!script) throw new Error('Missing required parameter: script');
  if (typeof input !== 'string') throw new Error('Missing required parameter: input');

  const project = args.project || process.cwd();
  const res = await client.sendInput?.(script, input, project);
  return {
    ok: true,
    script,
    sent: true,
    result: res
  };
}

export async function handleListProjects(
  client: McpClientLike,
  args: { include_processes?: boolean | undefined } = {}
): Promise<{
  projects: Array<Record<string, unknown>>;
  processes: Array<Record<string, unknown>>;
  lastActiveProject?: Record<string, unknown> | null | undefined;
}> {
  const includeProcesses = args.include_processes !== false;
  let projects: Array<Record<string, unknown>> = [];
  let lastActiveProject: Record<string, unknown> | null | undefined = undefined;
  if (typeof client.getProjects === 'function') {
    const res = await client.getProjects();
    projects = res.projects || [];
    if (res.lastActiveProject !== undefined) {
      lastActiveProject = res.lastActiveProject;
    }
  }

  let processes: Array<Record<string, unknown>> = [];
  if (includeProcesses && typeof client.getPs === 'function') {
    try {
      const psRes = await client.getPs();
      processes = (psRes.scripts || []).filter((s) => s.status !== 'idle' || s.pid);
    } catch {}
  }

  return {
    projects,
    processes,
    ...(lastActiveProject !== undefined ? { lastActiveProject } : {})
  };
}

export async function handleGetConfig(
  client: McpClientLike,
  args: { project?: string | undefined } = {}
): Promise<Record<string, unknown>> {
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

export async function handleSetConfig(
  client: McpClientLike,
  args: {
    project?: string | undefined;
    user_approved?: boolean | undefined;
    enabled?: boolean | null | undefined;
    defaults?: ProjectConfigPatch['defaults'];
    scripts?: ProjectConfigPatch['scripts'];
  } = {}
): Promise<Record<string, unknown>> {
  if (args.user_approved !== true) {
    throw new Error('Refused: scriptdeck_set_config requires user_approved: true after explicit user confirmation.');
  }

  const project = args.project || process.cwd();
  const patch: ProjectConfigPatch = {};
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

interface JsonRpcRequest {
  id?: string | number | null | undefined;
  method?: string | undefined;
  params?: {
    uri?: string | undefined;
    workspaceFolders?: Array<{ uri?: string }> | undefined;
    rootUri?: string | undefined;
    rootPath?: string | undefined;
    name?: string | undefined;
    arguments?: Record<string, unknown> | undefined;
  } | undefined;
}

export class McpServer {
  client: McpClientLike;
  sendCallback: (msg: Record<string, unknown>) => void;
  defaultRoot: string | null;
  mcpAppHtmlPath: string | null | undefined;

  constructor(
    client: McpClientLike,
    sendCallback: (msg: Record<string, unknown>) => void,
    defaultRoot: string | null = null,
    mcpAppHtmlPath?: string | null
  ) {
    this.client = client;
    this.sendCallback = sendCallback;
    this.defaultRoot = defaultRoot;
    this.mcpAppHtmlPath = mcpAppHtmlPath;
  }

  async handleMessage(rawMessage: string | Record<string, unknown>): Promise<void> {
    let msg: JsonRpcRequest | null = null;
    try {
      msg = (typeof rawMessage === 'string' ? JSON.parse(rawMessage) : rawMessage) as JsonRpcRequest | null;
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
          (typeof params.rootPath === 'string' ? params.rootPath : null);
        if (clientRoot) {
          this.defaultRoot = clientRoot;
        }
        this.sendResult(id, {
          protocolVersion: MCP_VERSION,
          capabilities: {
            tools: {},
            resources: {}
          },
          serverInfo: {
            name: 'scriptdeck',
            version: getRuntimeVersion({ fromDir: __dirname })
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

      case 'resources/list':
        this.sendResult(id, {
          resources: [
            {
              uri: MCP_APP_RESOURCE_URI,
              name: 'ScriptDeck Command Deck',
              description: 'Interactive Antigravity Command Deck UI for managing workspaces, scripts, and logs.',
              mimeType: MCP_APP_MIME_TYPE,
              _meta: {
                ui: {
                  prefersBorder: false
                }
              }
            }
          ]
        });
        break;

      case 'resources/read': {
        const uri = params.uri;
        if (uri !== MCP_APP_RESOURCE_URI) {
          this.sendError(id, -32602, `Unknown resource URI: ${String(uri)}`);
          break;
        }
        const html = readMcpAppHtml(this.mcpAppHtmlPath ?? resolveMcpAppHtmlPath());
        if (!html) {
          this.sendError(id, -32603, 'MCP App HTML bundle is not available on disk');
          break;
        }
        this.sendResult(id, {
          contents: [
            {
              uri: MCP_APP_RESOURCE_URI,
              mimeType: MCP_APP_MIME_TYPE,
              text: html,
              _meta: {
                ui: {
                  prefersBorder: false
                }
              }
            }
          ]
        });
        break;
      }

      case 'tools/call':
        await this.handleToolCall(id, params);
        break;

      default:
        this.sendError(id, -32601, `Method not found: ${String(method)}`);
        break;
    }
  }

  async handleToolCall(
    id: string | number,
    params: { name?: string | undefined; arguments?: Record<string, unknown> | undefined }
  ): Promise<void> {
    const { name, arguments: rawArgs } = params;
    const rawProject = typeof rawArgs?.project === 'string' ? rawArgs.project : undefined;
    const toolArgs: Record<string, unknown> = {
      ...rawArgs,
      project: rawProject || this.defaultRoot || process.cwd(),
      _explicitProject: Boolean(rawProject)
    };
    try {
      let result: unknown;
      switch (name) {
        case 'scriptdeck_command_deck':
          result = await handleCommandDeck(this.client, toolArgs as Parameters<typeof handleCommandDeck>[1]);
          break;
        case 'scriptdeck_toggle_favorite':
          result = await handleToggleFavorite(this.client, toolArgs as Parameters<typeof handleToggleFavorite>[1]);
          break;
        case 'scriptdeck_stop_all':
          result = await handleStopAll(this.client, toolArgs as Parameters<typeof handleStopAll>[1]);
          break;
        case 'scriptdeck_clear_logs':
          result = await handleClearLogs(this.client, toolArgs as Parameters<typeof handleClearLogs>[1]);
          break;
        case 'scriptdeck_reset_script':
          result = await handleResetScript(this.client, toolArgs as Parameters<typeof handleResetScript>[1]);
          break;
        case 'scriptdeck_set_view_state':
          result = (await this.client.setViewState?.(
            toolArgs as { activeScript?: string | null; project?: string | null; isFocused?: boolean }
          )) || { ok: true };
          break;
        case 'scriptdeck_get_update_status':
          result = (await this.client.getUpdateStatus?.(Boolean(toolArgs.refresh))) || { updateAvailable: false };
          break;
        case 'scriptdeck_apply_update':
          result = (await this.client.applyUpdate?.(Boolean(toolArgs.force))) || { ok: false };
          break;
        case 'scriptdeck_list_scripts':
          result = await handleListScripts(this.client, toolArgs as Parameters<typeof handleListScripts>[1]);
          break;
        case 'scriptdeck_run_script':
          result = await handleRunScript(this.client, toolArgs as Parameters<typeof handleRunScript>[1]);
          break;
        case 'scriptdeck_restart_script':
          result = await handleRestartScript(this.client, toolArgs as Parameters<typeof handleRestartScript>[1]);
          break;
        case 'scriptdeck_get_logs':
          result = await handleGetLogs(this.client, toolArgs as Parameters<typeof handleGetLogs>[1]);
          break;
        case 'scriptdeck_stop_script':
          result = await handleStopScript(this.client, toolArgs as Parameters<typeof handleStopScript>[1]);
          break;
        case 'scriptdeck_send_input':
          result = await handleSendInput(this.client, toolArgs as Parameters<typeof handleSendInput>[1]);
          break;
        case 'scriptdeck_list_projects':
          result = await handleListProjects(this.client, toolArgs as Parameters<typeof handleListProjects>[1]);
          break;
        case 'scriptdeck_get_config':
          result = await handleGetConfig(this.client, toolArgs as Parameters<typeof handleGetConfig>[1]);
          break;
        case 'scriptdeck_set_config':
          result = await handleSetConfig(this.client, toolArgs as Parameters<typeof handleSetConfig>[1]);
          break;
        default:
          this.sendResult(id, {
            content: [{ type: 'text', text: `Unknown tool: ${String(name)}` }],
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
        structuredContent: result,
        isError: false
      });
    } catch (err) {
      this.sendResult(id, {
        content: [
          {
            type: 'text',
            text: `Error executing tool '${String(name)}': ${(err as Error).message}`
          }
        ],
        isError: true
      });
    }
  }

  sendResult(id: string | number, result: unknown): void {
    this.sendCallback({
      jsonrpc: '2.0',
      id,
      result
    });
  }

  sendError(id: string | number | null, code: number, message: string): void {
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

export async function runMcpServer(
  options: {
    client?: McpClientLike | undefined;
    port?: number | null | undefined;
    inStream?: NodeJS.ReadableStream | undefined;
    outStream?: NodeJS.WritableStream | undefined;
  } = {}
): Promise<void> {
  const client: McpClientLike = options.client || new DaemonClient(options.port ?? null);
  const inStream = options.inStream || process.stdin;
  const outStream = options.outStream || process.stdout;

  if (typeof client.ensureDaemonRunning === 'function') {
    client.ensureDaemonRunning(true).catch((err) => {
      process.stderr.write(`[scriptdeck mcp warning] Daemon warmup failed: ${(err as Error).message}\n`);
    });
  }

  const server = new McpServer(client, (response) => {
    outStream.write(JSON.stringify(response) + '\n');
  });

  const rl = readline.createInterface({
    input: inStream,
    terminal: false
  });

  const inFlight = new Set<Promise<void>>();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const p = Promise.resolve()
      .then(() => server.handleMessage(trimmed))
      .catch((err) => {
        process.stderr.write(`[scriptdeck mcp error] ${(err as Error).message}\n`);
      })
      .finally(() => {
        inFlight.delete(p);
      });
    inFlight.add(p);
  });

  return new Promise((resolve) => {
    rl.on('close', () => {
      void (async () => {
        if (inFlight.size > 0) {
          await Promise.allSettled(inFlight);
        }
        resolve();
      })();
    });
  });
}
