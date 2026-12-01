import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { WebSocket, type RawData } from 'ws';
import {
  DEFAULT_PORT,
  getWsStreamUrl,
  resolveEffectiveProjectConfig,
  updateProjectConfigDocument,
  type ConfigOptions,
  type ProjectConfigPatch,
  type ScriptPolicyDefaults
} from '@scriptdeck/shared';

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

export interface TuiScriptItem {
  name: string;
  runner?: string | undefined;
  command?: string | undefined;
  rawCommand?: string | undefined;
  description?: string | null | undefined;
  status?: string | undefined;
  exitCode?: number | null | undefined;
  allowed?: boolean | undefined;
  allowedSource?: string | undefined;
  detach?: boolean | undefined;
  timeout_seconds?: number | undefined;
  pty?: boolean | undefined;
}

export interface TuiState {
  dir: string;
  project: string;
  enabled: boolean;
  hasConfigFile: boolean;
  configPath: string;
  defaults: Partial<ScriptPolicyDefaults>;
  scripts: TuiScriptItem[];
  selectedIndex: number;
  filterQuery: string;
  isFiltering: boolean;
  statusMessage: string;
}

export interface TuiClientLike {
  port?: number | undefined;
  resolvePort?: (() => number) | undefined;
  getScripts: (project?: string | null) => Promise<{
    dir?: string | undefined;
    enabled?: boolean | undefined;
    hasConfigFile?: boolean | undefined;
    configPath?: string | undefined;
    defaults?: Partial<ScriptPolicyDefaults> | undefined;
    scripts?: TuiScriptItem[] | undefined;
  }>;
  runScript: (name: string, options?: Record<string, unknown>, project?: string | null) => Promise<{ pid?: number | null | undefined }>;
  stopScript: (name: string, project?: string | null) => Promise<unknown>;
  setConfig?: ((payload: ProjectConfigPatch | Record<string, unknown>, project?: string | null) => Promise<Record<string, unknown>>) | undefined;
}

export interface TuiActions {
  onToggleAllow?: ((script: TuiScriptItem) => Promise<void> | void) | undefined;
  onUnsetAllow?: ((script: TuiScriptItem) => Promise<void> | void) | undefined;
  onRun?: ((script: TuiScriptItem, opts: { detach: boolean }) => Promise<void> | void) | undefined;
  onStop?: ((script: TuiScriptItem) => Promise<void> | void) | undefined;
  onLogs?: ((script: TuiScriptItem) => Promise<void> | void) | undefined;
  onEditConfig?: (() => Promise<void> | void) | undefined;
}

export interface RunTuiOptions {
  project?: string | undefined;
  stdin?: NodeJS.ReadStream | undefined;
  stdout?: NodeJS.WriteStream | undefined;
  runtimeOptions?: ConfigOptions | undefined;
  attachFn?: ((scriptName: string, project: string) => Promise<void>) | undefined;
  logsFn?: ((script: TuiScriptItem, project: string) => Promise<void>) | undefined;
}

function truncateText(text: string | null | undefined, maxLen: number): string {
  const s = String(text || '');
  if (maxLen <= 0) return '';
  if (s.length <= maxLen) return s;
  if (maxLen <= 1) return s.slice(0, maxLen);
  return `${s.slice(0, maxLen - 1)}…`;
}

export function formatAllowedLabel(script: Pick<TuiScriptItem, 'allowed' | 'allowedSource'> | null | undefined): string {
  const allowed = script?.allowed !== false;
  const isDefault = script?.allowedSource !== 'explicit';
  if (allowed) {
    return isDefault ? 'yes (default)' : 'yes';
  }
  return isDefault ? 'no (default)' : 'no';
}

export function createTuiState(initial: Partial<TuiState> = {}): TuiState {
  return {
    dir: initial.dir || process.cwd(),
    project: initial.project || initial.dir || process.cwd(),
    enabled: initial.enabled !== false,
    hasConfigFile: Boolean(initial.hasConfigFile),
    configPath: initial.configPath || '',
    defaults: initial.defaults || { allowed: true, detach: false, timeout_seconds: 45 },
    scripts: Array.isArray(initial.scripts) ? initial.scripts : [],
    selectedIndex: 0,
    filterQuery: '',
    isFiltering: false,
    statusMessage: ''
  };
}

export function getVisibleTuiScripts(state: TuiState | null | undefined): TuiScriptItem[] {
  const list = Array.isArray(state?.scripts) ? state.scripts : [];
  const q = String(state?.filterQuery || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (s) =>
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.command || '').toLowerCase().includes(q) ||
      String(s.runner || '').toLowerCase().includes(q) ||
      String(s.description || '').toLowerCase().includes(q)
  );
}

export function clampTuiSelection(state: TuiState): TuiScriptItem[] {
  const visible = getVisibleTuiScripts(state);
  if (visible.length === 0) {
    state.selectedIndex = 0;
  } else if (state.selectedIndex >= visible.length) {
    state.selectedIndex = visible.length - 1;
  } else if (state.selectedIndex < 0) {
    state.selectedIndex = 0;
  }
  return visible;
}

function formatTuiStatusCell(s: TuiScriptItem | null | undefined): string {
  const st = s?.status || 'idle';
  if (st === 'failed') return `failed (${s?.exitCode ?? 1})`;
  if (st === 'success' || st === 'finished') return `finished (${s?.exitCode ?? 0})`;
  if (st === 'needs_interaction') return 'needs input';
  return st;
}

/**
 * Renders the full-screen ScriptDeck TUI frame for the given terminal dimensions.
 */
export function renderTuiFrame(
  state: TuiState,
  { cols = 100, rows = 28, noColor = false }: { cols?: number; rows?: number; noColor?: boolean } = {}
): string {
  const c = (code: string, text: string) => (noColor ? text : `${code}${text}\x1b[0m`);
  const visible = clampTuiSelection(state);
  const width = Math.max(60, cols);
  const lines: string[] = [];

  const title = `ScriptDeck  ${state.dir}`;
  const policyTag = state.enabled === false ? c('\x1b[31m', '[DISABLED]') : c('\x1b[32m', '[enabled]');
  const defTag = `defaults.allowed: ${state.defaults?.allowed !== false}`;
  lines.push(`${c('\x1b[1m\x1b[36m', truncateText(title, width - 35))}  ${defTag}  ${policyTag}`);
  lines.push(c('\x1b[90m', '-'.repeat(Math.min(width, 120))));

  if (state.isFiltering || state.filterQuery) {
    const cursor = state.isFiltering ? '_' : '';
    lines.push(c('\x1b[33m', `Filter: ${state.filterQuery}${cursor}`));
  }

  const colScript = Math.max(18, Math.min(28, Math.floor(width * 0.28)));
  const colAllowed = 15;
  const colStatus = 15;
  const colDetach = 8;
  const colTimeout = 9;

  const headerRow =
    '  ' +
    'SCRIPT'.padEnd(colScript) +
    'ALLOWED'.padEnd(colAllowed) +
    'STATUS'.padEnd(colStatus) +
    'DETACH'.padEnd(colDetach) +
    'TIMEOUT'.padEnd(colTimeout) +
    'COMMAND';
  lines.push(c('\x1b[1m', truncateText(headerRow, width)));

  const reservedLines = 6 + (state.isFiltering || state.filterQuery ? 1 : 0);
  const maxRows = Math.max(3, rows - reservedLines);

  if (visible.length === 0) {
    lines.push('');
    const emptyMsg =
      state.scripts.length === 0
        ? '  No supported script manifests found in this directory. Press q to quit.'
        : '  No scripts match current filter. Press Esc to clear.';
    lines.push(c('\x1b[90m', emptyMsg));
  } else {
    let startIdx = 0;
    if (state.selectedIndex >= maxRows) {
      startIdx = state.selectedIndex - maxRows + 1;
    }
    const slice = visible.slice(startIdx, startIdx + maxRows);

    slice.forEach((s, idx) => {
      const actualIdx = startIdx + idx;
      const isSelected = actualIdx === state.selectedIndex;
      const prefix = isSelected ? '> ' : '  ';
      const label = s.runner ? `${s.runner} ${s.name}` : s.name;
      const allowedRaw = formatAllowedLabel(s);
      const statusRaw = formatTuiStatusCell(s);
      const detachRaw = s.detach ? 'yes' : 'no';
      const timeoutRaw = `${s.timeout_seconds ?? 45}s`;
      const cmdRaw = s.rawCommand || s.command || '';

      const scriptCell = truncateText(label, colScript - 1).padEnd(colScript);
      const allowedPad = allowedRaw.padEnd(colAllowed);
      const statusPad = truncateText(statusRaw, colStatus - 1).padEnd(colStatus);
      const detachPad = detachRaw.padEnd(colDetach);
      const timeoutPad = timeoutRaw.padEnd(colTimeout);

      const allowedStyled =
        s.allowed === false
          ? c('\x1b[31m', allowedPad)
          : s.allowedSource === 'explicit'
            ? c('\x1b[32m', allowedPad)
            : c('\x1b[36m', allowedPad);

      let statusStyled = c('\x1b[90m', statusPad);
      if (s.status === 'running') statusStyled = c('\x1b[32m', statusPad);
      else if (s.status === 'failed') statusStyled = c('\x1b[31m', statusPad);
      else if (s.status === 'needs_interaction') statusStyled = c('\x1b[33m', statusPad);
      else if (s.status === 'success') statusStyled = c('\x1b[36m', statusPad);

      const used = 2 + colScript + colAllowed + colStatus + colDetach + colTimeout;
      const cmdCell = truncateText(cmdRaw, Math.max(8, width - used));

      const rowBody = `${prefix}${isSelected ? c('\x1b[1m\x1b[7m', scriptCell) : scriptCell}${allowedStyled}${statusStyled}${detachPad}${timeoutPad}${cmdCell}`;
      lines.push(rowBody);
    });
  }

  while (lines.length < Math.max(lines.length, rows - 3)) {
    lines.push('');
  }

  lines.push(c('\x1b[90m', '-'.repeat(Math.min(width, 120))));
  lines.push(
    c(
      '\x1b[36m',
      '[Space] allow/disallow  [u] default  [Enter/r] run  [d] detach  [x] stop  [l] logs  [e] edit  [/] filter  [q] quit'
    )
  );
  if (state.statusMessage) {
    lines.push(c('\x1b[33m', truncateText(state.statusMessage, width)));
  }

  return lines.join('\n');
}

/**
 * Processes a single raw stdin keystroke against TUI state and invokes action callbacks.
 */
export async function handleTuiKey(
  state: TuiState,
  keyStr: string,
  actions: TuiActions = {}
): Promise<{ exit?: boolean; render?: boolean }> {
  const visible = clampTuiSelection(state);
  const selected = visible[state.selectedIndex] || null;

  if (keyStr === '\x03') {
    return { exit: true };
  }

  if (state.isFiltering) {
    if (keyStr === '\x1b' || keyStr === '\r' || keyStr === '\n') {
      state.isFiltering = false;
      if (keyStr === '\x1b') {
        state.filterQuery = '';
      }
      clampTuiSelection(state);
      return { render: true };
    }
    if (keyStr === '\x7f' || keyStr === '\b') {
      state.filterQuery = state.filterQuery.slice(0, -1);
      clampTuiSelection(state);
      return { render: true };
    }
    if (keyStr.length === 1 && keyStr >= ' ') {
      state.filterQuery += keyStr;
      clampTuiSelection(state);
      return { render: true };
    }
    return { render: false };
  }

  if (keyStr === 'q' || keyStr === 'Q') {
    return { exit: true };
  }
  if (keyStr === '\x1b' && state.filterQuery) {
    state.filterQuery = '';
    clampTuiSelection(state);
    return { render: true };
  }
  if (keyStr === '/') {
    state.isFiltering = true;
    return { render: true };
  }
  if (keyStr === '\x1b[A' || keyStr === 'k') {
    if (visible.length > 0) {
      state.selectedIndex = (state.selectedIndex - 1 + visible.length) % visible.length;
    }
    return { render: true };
  }
  if (keyStr === '\x1b[B' || keyStr === 'j') {
    if (visible.length > 0) {
      state.selectedIndex = (state.selectedIndex + 1) % visible.length;
    }
    return { render: true };
  }

  if (keyStr === 'e') {
    await actions.onEditConfig?.();
    return { render: true };
  }

  if (!selected) {
    return { render: false };
  }

  if (keyStr === ' ') {
    await actions.onToggleAllow?.(selected);
    return { render: true };
  }
  if (keyStr === 'u') {
    await actions.onUnsetAllow?.(selected);
    return { render: true };
  }
  if (keyStr === 'r' || keyStr === '\r' || keyStr === '\n') {
    await actions.onRun?.(selected, { detach: false });
    return { render: true };
  }
  if (keyStr === 'd') {
    await actions.onRun?.(selected, { detach: true });
    return { render: true };
  }
  if (keyStr === 'x') {
    await actions.onStop?.(selected);
    return { render: true };
  }
  if (keyStr === 'l') {
    await actions.onLogs?.(selected);
    return { render: true };
  }

  return { render: false };
}

function getClientPort(client: TuiClientLike): number {
  if (typeof client?.resolvePort === 'function') {
    return client.resolvePort();
  }
  return client?.port || DEFAULT_PORT;
}

/**
 * Launches the interactive ScriptDeck TUI in an alternate-screen TTY session.
 */
export async function runTui(client: TuiClientLike, options: RunTuiOptions = {}): Promise<void> {
  const project = options.project || process.cwd();
  const inStream = options.stdin || process.stdin;
  const outStream = options.stdout || process.stdout;
  const runtimeOptions = options.runtimeOptions || {};

  const loadSnapshot = async (): Promise<Partial<TuiState>> => {
    const res = await client.getScripts(project);
    const dir = res.dir || project;
    const cfg = resolveEffectiveProjectConfig(dir, runtimeOptions);
    return {
      dir,
      project,
      enabled: typeof res.enabled === 'boolean' ? res.enabled : cfg.enabled,
      hasConfigFile: typeof res.hasConfigFile === 'boolean' ? res.hasConfigFile : cfg.hasConfigFile,
      configPath: res.configPath || cfg.configPath,
      defaults: res.defaults || cfg.defaults,
      scripts: res.scripts || []
    };
  };

  const initial = await loadSnapshot();
  const state = createTuiState(initial);

  const refresh = async () => {
    try {
      const next = await loadSnapshot();
      state.dir = next.dir || state.dir;
      state.enabled = next.enabled ?? state.enabled;
      state.hasConfigFile = next.hasConfigFile ?? state.hasConfigFile;
      state.configPath = next.configPath ?? state.configPath;
      state.defaults = next.defaults || state.defaults;
      state.scripts = next.scripts || [];
      clampTuiSelection(state);
    } catch (err) {
      state.statusMessage = `Refresh error: ${(err as Error).message}`;
    }
  };

  const draw = () => {
    const cols = outStream.columns || 100;
    const rows = outStream.rows || 28;
    const frame = renderTuiFrame(state, { cols, rows });
    outStream.write(`\x1b[2J\x1b[H${frame}`);
  };

  const enterTuiScreen = () => {
    outStream.write('\x1b[?1049h\x1b[?25l');
    if (inStream.isTTY && typeof inStream.setRawMode === 'function') {
      inStream.setRawMode(true);
      inStream.resume();
    }
  };

  const leaveTuiScreen = () => {
    if (inStream.isTTY && typeof inStream.setRawMode === 'function') {
      try { inStream.setRawMode(false); } catch {}
    }
    outStream.write('\x1b[?25h\x1b[?1049l');
  };

  let ws: WebSocket | null = null;
  try {
    const wsUrl = getWsStreamUrl(getClientPort(client));
    ws = new WebSocket(wsUrl);
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      void (async () => {
        try {
          const msg = JSON.parse(rawDataToString(raw)) as { type?: string };
          if (msg.type === 'status' || msg.type === 'scripts_changed' || msg.type === 'config_changed') {
            await refresh();
            draw();
          }
        } catch {}
      })();
    });
  } catch {}

  let paused = false;
  const suspendForSubprocess = async (fn: () => Promise<void>) => {
    paused = true;
    leaveTuiScreen();
    try {
      await fn();
    } finally {
      enterTuiScreen();
      paused = false;
      await refresh();
      draw();
    }
  };

  const actions: TuiActions = {
    onToggleAllow: async (script) => {
      const nextAllowed = !(script.allowed !== false);
      if (typeof client.setConfig === 'function') {
        await client.setConfig({ setAllowed: { script: script.name, allowed: nextAllowed } }, project);
      } else {
        updateProjectConfigDocument(
          state.dir,
          (_doc, helpers) => {
            helpers.setScriptAllowed(script.name, nextAllowed);
          },
          runtimeOptions
        );
      }
      state.statusMessage = `Set '${script.name}' allowed: ${nextAllowed} in ${state.configPath}`;
      await refresh();
    },
    onUnsetAllow: async (script) => {
      if (typeof client.setConfig === 'function') {
        await client.setConfig({ setAllowed: { script: script.name, allowed: null } }, project);
      } else {
        updateProjectConfigDocument(
          state.dir,
          (_doc, helpers) => {
            helpers.setScriptAllowed(script.name, null);
          },
          runtimeOptions
        );
      }
      state.statusMessage = `Reset '${script.name}' to inherited default`;
      await refresh();
    },
    onRun: async (script, { detach }) => {
      const res = await client.runScript(script.name, { forceManual: true, usePty: script.pty !== false }, project);
      if (detach) {
        state.statusMessage = `Started '${script.name}' in background (PID: ${res?.pid || '-'})`;
        await refresh();
        return;
      }
      if (typeof options.attachFn === 'function') {
        const attachFn = options.attachFn;
        await suspendForSubprocess(() => attachFn(script.name, project));
      } else {
        state.statusMessage = `Started '${script.name}' (PID: ${res?.pid || '-'})`;
        await refresh();
      }
    },
    onStop: async (script) => {
      await client.stopScript(script.name, project);
      state.statusMessage = `Stopped '${script.name}'`;
      await refresh();
    },
    onLogs: async (script) => {
      if (typeof options.logsFn === 'function') {
        const logsFn = options.logsFn;
        await suspendForSubprocess(() => logsFn(script, project));
      }
    },
    onEditConfig: async () => {
      if (!fs.existsSync(state.configPath)) {
        updateProjectConfigDocument(
          state.dir,
          (_doc, helpers) => {
            helpers.set(['enabled'], true);
          },
          runtimeOptions
        );
      }
      const editor = process.env.VISUAL || process.env.EDITOR || (process.platform === 'win32' ? 'notepad' : 'vi');
      await suspendForSubprocess(async () => {
        spawnSync(editor, [state.configPath], { stdio: 'inherit', shell: true });
      });
      state.statusMessage = `Reloaded ${state.configPath}`;
    }
  };

  enterTuiScreen();
  draw();

  await new Promise<void>((resolve) => {
    let handling: Promise<void> = Promise.resolve();
    const cleanup = () => {
      inStream.off('data', onData);
      if (typeof outStream.off === 'function') outStream.off('resize', draw);
      try { ws?.close(); } catch {}
      leaveTuiScreen();
      if (inStream.isTTY && typeof inStream.pause === 'function') {
        try { inStream.pause(); } catch {}
      }
      resolve();
    };

    const onData = (chunk: Buffer | string) => {
      if (paused) return;
      handling = handling.then(async () => {
        try {
          const outcome = await handleTuiKey(state, chunk.toString(), actions);
          if (outcome?.exit) {
            cleanup();
            return;
          }
          if (outcome?.render) {
            draw();
          }
        } catch (err) {
          state.statusMessage = `Error: ${(err as Error).message}`;
          draw();
        }
      });
    };

    inStream.on('data', onData);
    if (typeof outStream.on === 'function') {
      outStream.on('resize', draw);
    }
  });
}
