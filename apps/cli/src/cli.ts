import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, type RawData } from 'ws';
import { DaemonClient } from './daemon-client.ts';
import { formatLsTable, formatPsTable, type LsScriptEntry, type PsScriptEntry } from './formatter.ts';
import {
  DEFAULT_PORT,
  getWsStreamUrl,
  getRuntimeVersion,
  resolveEffectiveProjectConfig,
  updateProjectConfigDocument,
  writeGlobalConfig,
  readGlobalConfig,
  syncGlobalConfigOnUpdate,
  applySchemaHeader,
  type ConfigOptions,
  type SharedPathOptions
} from '@scriptdeck/shared';
import { runMcpServer, type LogEntryLike, type McpClientLike, type McpScriptInfo } from './mcp-server.ts';
import { applyRules, type ApplyRulesReport } from './agent-rules.ts';
import { runTui, type RunTuiOptions, type TuiClientLike, type TuiScriptItem } from './tui.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, 'g');

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

export interface CoreUpdaterModule {
  checkForUpdates?: ((opts: Record<string, unknown>) => Promise<Record<string, unknown>>) | undefined;
  getCachedUpdateStatus?: ((opts: Record<string, unknown>) => Record<string, unknown>) | undefined;
  formatCliUpdateNotice?: ((status: Record<string, unknown>) => string | null) | undefined;
  prepareUpdate?: ((opts: Record<string, unknown>) => Promise<Record<string, unknown>>) | undefined;
  commitPreparedUpdate?: ((prepared: Record<string, unknown>, opts: Record<string, unknown>) => Promise<Record<string, unknown>>) | undefined;
  cancelPreparedUpdate?: ((prepared: Record<string, unknown>) => unknown) | undefined;
  applyUpdate?: ((opts: Record<string, unknown>) => Promise<Record<string, unknown>>) | undefined;
}

export interface CliRuntimeOptions extends ConfigOptions, SharedPathOptions {
  suppressUpdateNotice?: boolean | undefined;
  updater?: CoreUpdaterModule | undefined;
  stderr?: { write: (chunk: string) => unknown } | undefined;
  cwd?: string | undefined;
  isTTY?: boolean | undefined;
  tuiRunner?: ((client: CliClientLike, opts: RunTuiOptions) => Promise<void>) | undefined;
  setupMod?: { setupAgent: (opts: Record<string, unknown>) => Promise<unknown> } | undefined;
  uninstallMod?: { uninstallScriptDeck: (opts: Record<string, unknown>) => Promise<unknown> } | undefined;
  confirmFn?: ((question: string) => Promise<boolean>) | undefined;
  healthWaitTimeoutMs?: number | undefined;
  healthPollIntervalMs?: number | undefined;
  appDataDir?: string | undefined;
  platform?: string | undefined;
  directDiskConfig?: boolean | undefined;
  silent?: boolean | undefined;
}

export interface CliClientLike extends TuiClientLike, McpClientLike {
  resolvePort?: (() => number) | undefined;
  port?: number | undefined;
  checkHealth?: (() => Promise<{ status?: string; uptime?: number; pid?: number; version?: string; activeScriptCount?: number } | null>) | undefined;
  ensureDaemonRunning?: ((silent?: boolean) => Promise<unknown>) | undefined;
  stopDaemon?: (() => Promise<unknown>) | undefined;
  getPs?: (() => Promise<{ scripts?: Array<PsScriptEntry & Record<string, unknown>> }>) | undefined;
  getProjects?: (() => Promise<{ projects?: Array<{ dir?: string; label?: string; id?: string; path?: string } & Record<string, unknown>> }>) | undefined;
  getLogs?: ((scriptName: string, project?: string | null) => Promise<{ isPty?: boolean; status?: string; logs?: LogEntryLike[] }>) | undefined;
  sendInput?: ((scriptName: string, input: string, project?: string | null) => Promise<unknown>) | undefined;
  getScripts: (project?: string | null) => Promise<{
    dir?: string | undefined;
    enabled?: boolean | undefined;
    hasConfigFile?: boolean | undefined;
    configPath?: string | undefined;
    defaults?: Record<string, unknown> | undefined;
    scripts?: Array<LsScriptEntry & PsScriptEntry & TuiScriptItem & McpScriptInfo & Record<string, unknown>> | undefined;
  }>;
  runScript: (
    scriptName: string,
    options?: Record<string, unknown>,
    project?: string | null
  ) => Promise<{ status?: string | undefined; pid?: number | null | undefined; alreadyRunning?: boolean | undefined }>;
  stopScript: (scriptName: string, project?: string | null) => Promise<unknown>;
}

async function loadCoreUpdater(): Promise<CoreUpdaterModule> {
  const runningTs = __filename.endsWith('.ts');
  const candidates = runningTs
    ? [
        path.resolve(__dirname, '../../core/src/updater.ts'),
        path.resolve(__dirname, '../../../apps/core/src/updater.ts'),
        path.resolve(__dirname, '../../core/updater.js')
      ]
    : [
        path.resolve(__dirname, '../../core/updater.js'),
        path.resolve(__dirname, '../../../core/dist/updater.js'),
        path.resolve(__dirname, '../../core/src/updater.js'),
        path.resolve(__dirname, '../../../apps/core/src/updater.js')
      ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return (await import(pathToFileURL(cand).href)) as CoreUpdaterModule;
    }
  }
  throw new Error('Could not locate core updater module');
}

/**
 * Resolves the filesystem path for a bundled root script across Bun source,
 * monorepo `dist/`, and staged `versions/<ver>/` layouts.
 */
export function resolveRootScriptPath(scriptName: string, fromFilename: string = __filename): string {
  const base = scriptName.replace(/\.(js|ts)$/, '');
  const fromDir = path.dirname(fromFilename);
  const runningTs = fromFilename.endsWith('.ts');
  const candidates = runningTs
    ? [
        path.resolve(fromDir, `../../../scripts/${base}.ts`),
        path.resolve(fromDir, `../../scripts/${base}.ts`),
        path.resolve(fromDir, `../../../dist/scripts/${base}.js`),
        path.resolve(fromDir, `../../../scripts/${base}.js`),
        path.resolve(fromDir, `../../../../scripts/${base}.js`)
      ]
    : [
        path.resolve(fromDir, `../../../scripts/${base}.js`),
        path.resolve(fromDir, `../../../../scripts/${base}.js`),
        path.resolve(fromDir, `../../scripts/${base}.js`),
        path.resolve(fromDir, `../../../scripts/${base}.ts`),
        path.resolve(fromDir, `../../../../scripts/${base}.ts`)
      ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return cand;
    }
  }
  throw new Error(`Could not locate script: ${scriptName}`);
}

async function loadRootScript<T = Record<string, unknown>>(scriptName: string): Promise<T> {
  const resolved = resolveRootScriptPath(scriptName);
  return (await import(pathToFileURL(resolved).href)) as T;
}

const RESERVED_COMMANDS = new Set([
  'ls',
  'list',
  'ps',
  'run',
  'logs',
  'stop',
  'attach',
  'exec',
  'send',
  'daemon',
  'mcp',
  'rules',
  'allow',
  'disallow',
  'config',
  'setup',
  'setup-agent',
  'update',
  'upgrade',
  'uninstall',
  'help',
  '--help',
  '-h',
  '--version',
  '-v'
]);

const NOTICE_SUPPRESSED_COMMANDS = new Set([
  'mcp',
  'update',
  'upgrade',
  'uninstall',
  'setup',
  'setup-agent',
  'help',
  '--help',
  '-h',
  '--version',
  '-v'
]);

async function maybePrintUpdateNotice(
  firstArg: string,
  argv: string[],
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  if (runtimeOptions.suppressUpdateNotice) return;
  if (NOTICE_SUPPRESSED_COMMANDS.has(firstArg)) return;
  if (argv.includes('--json')) return;

  try {
    const updater = runtimeOptions.updater || (await loadCoreUpdater());
    const status = updater.getCachedUpdateStatus?.({ fromDir: __dirname, ...runtimeOptions });
    const msg = status ? updater.formatCliUpdateNotice?.(status) : null;
    if (msg) {
      const stderrStream = runtimeOptions.stderr || process.stderr;
      stderrStream.write(`${msg}\n`);
    }
  } catch {}
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  clientOverride: CliClientLike | null = null,
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  let port: number | null = null;
  let project: string | null = null;
  let explicitProjectFlag = false;
  const filteredArgv: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if ((a === '--port' || a === '-p') && i + 1 < argv.length) {
      port = parseInt(argv[++i] ?? '', 10);
    } else if (a.startsWith('--port=')) {
      port = parseInt(a.slice(7), 10);
    } else if (a === '--project') {
      explicitProjectFlag = true;
      const next = argv[i + 1];
      if (i + 1 < argv.length && next && !next.startsWith('-')) {
        project = argv[++i] ?? null;
      }
    } else if (a.startsWith('--project=')) {
      explicitProjectFlag = true;
      project = a.slice(10);
    } else {
      filteredArgv.push(a);
    }
  }

  const client: CliClientLike = clientOverride || (new DaemonClient(port) as unknown as CliClientLike);

  if (filteredArgv[0] === 'help' || filteredArgv[0] === '--help' || filteredArgv[0] === '-h') {
    printHelp();
    return;
  }

  if (filteredArgv[0] === '--version' || filteredArgv[0] === '-v') {
    const ver = getRuntimeVersion({ fromDir: __dirname, ...runtimeOptions });
    console.log(`scriptdeck v${ver}`);
    return;
  }

  const resolvedProject = project || runtimeOptions.cwd || process.cwd();

  if (filteredArgv.length === 0) {
    const isTTY =
      runtimeOptions.isTTY !== undefined
        ? Boolean(runtimeOptions.isTTY)
        : Boolean(process.stdin.isTTY && process.stdout.isTTY);
    if (!isTTY) {
      printHelp();
      return;
    }
    const tuiRunner = runtimeOptions.tuiRunner || ((c, opts) => runTui(c as TuiClientLike, opts));
    await tuiRunner(client, {
      project: resolvedProject,
      runtimeOptions,
      attachFn: (scriptName, proj) => attachInteractivePty(client, scriptName, proj),
      logsFn: async (script, proj) => {
        if (script.status === 'running' || script.status === 'needs_interaction') {
          await attachInteractivePty(client, script.name, proj);
        } else {
          await handleLogs(client, ['--tail', '100', script.name], proj);
          await new Promise<void>((resolve) => {
            process.stdout.write('\nPress Enter to return to ScriptDeck TUI...');
            const onKey = () => {
              process.stdin.off('data', onKey);
              resolve();
            };
            process.stdin.resume();
            process.stdin.on('data', onKey);
          });
        }
      }
    });
    return;
  }

  const firstArg = filteredArgv[0] ?? '';
  await maybePrintUpdateNotice(firstArg, filteredArgv, runtimeOptions);

  // 1. Check if first arg is a known subcommand or an implicit script run
  if (!RESERVED_COMMANDS.has(firstArg)) {
    // Treat as implicit `scriptdeck run <script> [args...]`
    await handleRun(client, filteredArgv, false, resolvedProject, runtimeOptions);
    return;
  }

  switch (firstArg) {
    case 'ls':
    case 'list':
      await handleLs(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'ps':
      await handlePs(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'run':
      await handleRun(client, filteredArgv.slice(1), true, resolvedProject, runtimeOptions);
      break;
    case 'logs':
      await handleLogs(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'stop':
      await handleStop(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'attach':
      await handleAttach(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'exec':
      await handleExec(client, filteredArgv.slice(1));
      break;
    case 'send':
      await handleSend(client, filteredArgv.slice(1), resolvedProject);
      break;
    case 'daemon':
      await handleDaemon(client, filteredArgv.slice(1));
      break;
    case 'mcp':
      await handleMcp(client, filteredArgv.slice(1));
      break;
    case 'rules':
      handleRules(filteredArgv.slice(1), resolvedProject, explicitProjectFlag, runtimeOptions);
      break;
    case 'allow':
      await handleAllowToggle(client, filteredArgv.slice(1), true, resolvedProject, runtimeOptions);
      break;
    case 'disallow':
      await handleAllowToggle(client, filteredArgv.slice(1), false, resolvedProject, runtimeOptions);
      break;
    case 'config':
      handleConfig(filteredArgv.slice(1), resolvedProject, runtimeOptions);
      break;
    case 'setup':
    case 'setup-agent':
      await handleSetup(filteredArgv.slice(1), runtimeOptions);
      break;
    case 'update':
    case 'upgrade':
      await handleUpdate(client, filteredArgv.slice(1), runtimeOptions);
      break;
    case 'uninstall':
      await handleUninstall(client, filteredArgv.slice(1), runtimeOptions);
      break;
    default:
      printHelp();
  }
}

function printHelp(): void {
  console.log(`
Usage: scriptdeck <command> [options]
       scriptdeck <script> [args...]

Commands:
  ls, list                 List available scripts in current directory
  run [-d] <script> [args] Run a script (attached by default, -d for detached)
  ps [-a] [--no-trunc] [--json]  List status and exposed ports of running/finished scripts
  logs [-f] <script>       View or follow script output logs
  stop [-f] <script>       Stop a running script
  attach <script>          Attach terminal to a running script PTY
  exec <script> <cmd...>   Run a command inside the script's project directory
  send <script> "<input>"  Send standard input to a running script
  daemon [status|stop]     Inspect or manage the background daemon
  mcp                      Start Model Context Protocol (MCP) server over stdio
  rules [enable|disable|status] Manage global AI agent rules
  allow <script>           Include a script in ScriptDeck's 1-at-a-time runner (.scriptdeck.yaml)
  disallow <script>        Exclude a script from ScriptDeck's 1-at-a-time runner (.scriptdeck.yaml)
  config <action>          Inspect or modify .scriptdeck.yaml / global config
  setup, setup-agent       Interactive wizard for AI tools, policy defaults, and rules
  update [--check] [-f]    Check for updates or upgrade staged ScriptDeck runtime
  uninstall [--purge]      Remove ScriptDeck plugin, sidecar, and staged runtime

Flags:
  --project <name>         Target a specific project in multi-project workspaces
  -p, --port <port>        Explicit daemon port (default: auto-detected or 54321)
  --json                   Output machine-readable JSON (agent friendly)
  --no-color               Strip ANSI escape codes from output
  -d, --detach             Run script in the background daemon and exit immediately
  -v, --version            Show current ScriptDeck version
`);
}

async function handleSetup(args: string[], runtimeOptions: CliRuntimeOptions = {}): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck setup [options]
       scriptdeck setup-agent [options]

Run the interactive setup wizard to configure AI tools, default script permissions,
and global MCP-first agent rules.

Options:
  --agents <list|all>      Comma-separated detected AI tool IDs or "all"
  --default-allowed        Route discovered scripts through ScriptDeck by default (defaults.allowed: true)
  --no-default-allowed     Require explicit allowed: true per script (run others directly in shell)
  --global-rule            Install global MCP-first rules across selected AI tools
  --no-global-rule         Skip/disable global AI agent rules
  -y, --yes                Accept defaults non-interactively without prompting
  -h, --help               Show this help message
`);
    return;
  }
  const mod =
    runtimeOptions.setupMod ||
    (await loadRootScript<{ setupAgent: (opts: Record<string, unknown>) => Promise<unknown> }>('setup-agent.js'));
  const ok = await mod.setupAgent({ argv: args, installerSource: 'cli', ...runtimeOptions });
  if (ok === false) {
    process.exitCode = 130;
  }
}

async function defaultConfirmPrompt(question: string): Promise<boolean> {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    const trimmed = String(answer || '').trim().toLowerCase();
    return trimmed === 'y' || trimmed === 'yes';
  } finally {
    rl.close();
  }
}

async function waitForRestartedDaemonVersion(
  client: CliClientLike,
  targetVersion: string,
  runtimeOptions: CliRuntimeOptions = {}
): Promise<boolean> {
  if (!client || typeof client.checkHealth !== 'function') return false;
  const timeoutMs = runtimeOptions.healthWaitTimeoutMs ?? 15000;
  const intervalMs = runtimeOptions.healthPollIntervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    try {
      if (typeof client.resolvePort === 'function') {
        client.resolvePort();
      }
      const h = await client.checkHealth();
      if (h && h.status === 'ok' && h.version === targetVersion) {
        return true;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

async function handleUpdate(
  client: CliClientLike,
  args: string[],
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck update [options]

Check for updates or upgrade a staged ScriptDeck installation (~/.scriptdeck).

Options:
  --check                  Only check whether a newer release is available
  -f, --force              Skip confirmation prompts and force re-sync even if on latest
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
    return;
  }

  const isJson = args.includes('--json');
  const checkOnly = args.includes('--check');
  const force = args.includes('--force') || args.includes('-f');
  const updater = runtimeOptions.updater || (await loadCoreUpdater());
  const baseOpts: Record<string, unknown> = { fromDir: __dirname, ...runtimeOptions };

  if (checkOnly) {
    const info = (await updater.checkForUpdates?.({ ...baseOpts, refresh: true })) || {};
    if (isJson) {
      console.log(JSON.stringify(info, null, 2));
      return;
    }
    if (info.error && !info.latestVersion) {
      const errMsg = typeof info.error === 'string' ? info.error : JSON.stringify(info.error);
      throw new Error(`Failed to check for updates: ${errMsg}`);
    }
    if (info.updateAvailable) {
      const curr = typeof info.currentVersion === 'string' ? info.currentVersion : '';
      const latest = typeof info.latestVersion === 'string' ? info.latestVersion : '';
      console.log(
        `Update available: v${curr} -> v${latest}. Run \`scriptdeck update\` to upgrade.`
      );
    } else {
      const curr = typeof info.currentVersion === 'string' ? info.currentVersion : '';
      console.log(`ScriptDeck is up to date (v${curr}).`);
    }
    return;
  }

  let health: { status?: string; pid?: number; activeScriptCount?: number } | null = null;
  try {
    if (typeof client?.checkHealth === 'function') {
      health = await client.checkHealth();
    }
  } catch {}

  let activeScripts: PsScriptEntry[] = [];
  if (health && typeof client?.getPs === 'function') {
    try {
      const psRes = await client.getPs();
      activeScripts = (psRes?.scripts || []).filter(
        (s) => s && (s.status === 'running' || s.status === 'needs_interaction')
      );
    } catch {}
  }

  let result: Record<string, unknown>;
  if (typeof updater.prepareUpdate === 'function' && typeof updater.commitPreparedUpdate === 'function') {
    const prepared = await updater.prepareUpdate({ ...baseOpts, force });
    if (!prepared.ok || prepared.alreadyUpToDate) {
      result = prepared;
    } else {
      const activeCount = activeScripts.length || Number(health?.activeScriptCount || 0);
      const syncPlan = prepared.syncPlan as { rulesChanges?: Array<{ label: string }>; configMigrated?: boolean } | undefined;
      const rulesChanges = syncPlan?.rulesChanges || [];
      const configMigrated = Boolean(syncPlan?.configMigrated);
      const needsConfirm = activeCount > 0 || rulesChanges.length > 0 || configMigrated;

      if (!force && needsConfirm) {
        const isTTY =
          runtimeOptions.isTTY !== undefined
            ? Boolean(runtimeOptions.isTTY)
            : Boolean(process.stdin.isTTY && process.stdout.isTTY);

        if (!isTTY) {
          if (typeof updater.cancelPreparedUpdate === 'function') {
            updater.cancelPreparedUpdate(prepared);
          }
          const msg =
            'Update requires confirmation (active scripts or user config/rule changes pending). Re-run interactively or pass `-f` / `--force`.';
          if (isJson) {
            console.log(JSON.stringify({ ok: false, code: 'CONFIRMATION_REQUIRED', message: msg }, null, 2));
          }
          throw new Error(msg);
        }

        console.log(`\nPending update: v${String(prepared.currentVersion)} -> v${String(prepared.targetVersion)}`);
        if (activeCount > 0) {
          const names = activeScripts.map((s) => s.name).filter(Boolean);
          const listText = names.length > 0 ? ` (${names.join(', ')})` : '';
          console.log(`  - Daemon restart will stop ${activeCount} active script(s)${listText}.`);
        }
        if (configMigrated) {
          console.log('  - Global config will migrate from ~/.scriptdeck/config.json to config.yaml.');
        }
        if (rulesChanges.length > 0) {
          console.log(`  - Global AI agent rules will be updated (${rulesChanges.map((r) => r.label).join(', ')}).`);
        }

        const confirmFn = runtimeOptions.confirmFn || defaultConfirmPrompt;
        const confirmed = await confirmFn(`Proceed with update to v${String(prepared.targetVersion)}? [y/N] `);
        if (!confirmed) {
          if (typeof updater.cancelPreparedUpdate === 'function') {
            updater.cancelPreparedUpdate(prepared);
          }
          const cancelledPayload = {
            ok: true,
            cancelled: true,
            currentVersion: prepared.currentVersion,
            targetVersion: prepared.targetVersion
          };
          if (isJson) {
            console.log(JSON.stringify(cancelledPayload, null, 2));
          } else {
            console.log('\x1b[33m[scriptdeck]\x1b[0m Update cancelled.');
          }
          return;
        }
      }

      result = await updater.commitPreparedUpdate(prepared, {
        ...baseOpts,
        viaDaemon: Boolean(health),
        daemonPort: health ? client.port : null,
        daemonPid: health?.pid || null,
        restartDaemon: Boolean(health),
        force
      });
    }
  } else {
    result =
      (await updater.applyUpdate?.({
        ...baseOpts,
        viaDaemon: Boolean(health),
        daemonPort: health ? client.port : null,
        daemonPid: health?.pid || null,
        restartDaemon: Boolean(health),
        force
      })) || { ok: false };
  }

  if (result.ok && result.restarting && typeof result.targetVersion === 'string') {
    result.restartVerified = await waitForRestartedDaemonVersion(client, result.targetVersion, runtimeOptions);
  }

  if (isJson) {
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      throw new Error(typeof result.message === 'string' ? result.message : 'Update failed');
    }
    return;
  }

  if (!result.ok) {
    throw new Error(typeof result.message === 'string' ? result.message : 'Update failed');
  }

  if (result.alreadyUpToDate) {
    console.log(`\x1b[32m[scriptdeck]\x1b[0m Already on the latest version (v${String(result.currentVersion)}).`);
    return;
  }

  console.log(
    `\x1b[32m[scriptdeck]\x1b[0m Updated ScriptDeck from v${String(result.currentVersion)} to v${String(result.targetVersion)}.`
  );
  const syncReport = result.syncReport as
    | { steps?: string[]; newlyDetectedClients?: Array<{ label: string }> }
    | undefined;
  if (Array.isArray(syncReport?.steps) && syncReport.steps.length > 0) {
    console.log(`   Synced: ${syncReport.steps.join(', ')}`);
  }
  const warnings = Array.isArray(result.warnings) ? (result.warnings as string[]) : [];
  for (const warn of warnings) {
    console.log(`\x1b[33m[scriptdeck warning]\x1b[0m ${warn}`);
  }
  const newlyDetected = syncReport?.newlyDetectedClients || [];
  if (newlyDetected.length > 0) {
    console.log(
      `   Note: Newly detected AI client(s) not in setup (${newlyDetected.map((c) => c.label).join(', ')}). Run \`scriptdeck setup\` to include them.`
    );
  }
  if (result.restarting) {
    if (result.restartVerified) {
      console.log(`\x1b[36m[scriptdeck]\x1b[0m Background daemon restarted and verified on v${String(result.targetVersion)}.`);
    } else {
      console.log(
        '\x1b[33m[scriptdeck warning]\x1b[0m Daemon restart could not be verified within timeout; run `scriptdeck daemon status` to inspect.'
      );
    }
  }
  console.log('   Note: Reload or restart any open AI client sessions using ScriptDeck MCP to pick up updated tools.');
}

async function handleUninstall(
  client: CliClientLike,
  args: string[],
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck uninstall [options]

Stops the daemon and removes ScriptDeck Antigravity plugin, sidecar, and staged runtime.

Options:
  --purge                  Also remove ~/.scriptdeck/config.json, MCP registrations, skills, and global rules
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
    return;
  }

  const purge = args.includes('--purge');
  const isJson = args.includes('--json');
  const mod =
    runtimeOptions.uninstallMod ||
    (await loadRootScript<{ uninstallScriptDeck: (opts: Record<string, unknown>) => Promise<unknown> }>('uninstall-plugin.js'));
  const res = await mod.uninstallScriptDeck({
    ...runtimeOptions,
    purge,
    silent: isJson || Boolean(runtimeOptions.silent),
    stopDaemonFn: async () => {
      try {
        if (typeof client.checkHealth === 'function') {
          const health = await client.checkHealth();
          if (health && typeof client.stopDaemon === 'function') {
            await client.stopDaemon();
          }
        }
      } catch {}
    }
  });

  if (isJson) {
    console.log(JSON.stringify(res, null, 2));
  }
}

function printRulesHelp(): void {
  console.log(`
Usage: scriptdeck rules <enable|disable|status> [options]
       scriptdeck rules <add|remove> [options]

Manage global ScriptDeck AI agent instruction blocks (<!-- scriptdeck:start/end -->)
across detected AI clients (~/.gemini/GEMINI.md, ~/.claude/CLAUDE.md, Cursor, Codex,
OpenCode, Windsurf, Zed). Disable ScriptDeck per project via .scriptdeck.yaml (enabled: false).

Subcommands:
  enable, add              Install or update global ScriptDeck rule blocks
  disable, remove          Remove global ScriptDeck rule blocks (deletes file if empty)
  status                   Show global rule status and saved preference (default)

Options:
  --target <list>          Comma-separated client filter (antigravity, gemini, claude,
                           cursor, codex, opencode, windsurf, zed, all)
  --dry-run                Preview planned file changes without writing to disk
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
}

function formatRuleReport(report: ApplyRulesReport): string {
  const lines: string[] = [];
  lines.push(`Global ScriptDeck rules (${report.action}${report.dryRun ? ', dry-run' : ''}):`);
  if (report.globalRulesEnabled !== undefined) {
    const prefLabel = report.globalRulesEnabled === null ? 'unset' : String(report.globalRulesEnabled);
    lines.push(`  Preference (${report.configPath}): global_rules_enabled=${prefLabel}`);
  }

  const items: Array<{ label: string; path: string; status: string; action?: string | undefined; warning?: string | undefined }> =
    report.targets || report.results || [];
  if (items.length === 0) {
    lines.push('  (no detected targets)');
  } else {
    for (const item of items) {
      const state = item.action || item.status;
      lines.push(`  - ${item.label}: ${state} (${item.path})`);
      if (item.warning) {
        lines.push(`    warning: ${item.warning}`);
      }
    }
  }
  return lines.join('\n');
}

function handleRules(
  args: string[],
  _resolvedProject: string,
  _explicitProjectFlag: boolean,
  runtimeOptions: CliRuntimeOptions = {}
): void {
  if (args.includes('--help') || args.includes('-h')) {
    printRulesHelp();
    return;
  }

  let isDryRun = false;
  let isJson = false;
  let target: string | null = null;
  let subcommand: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--global' || a === '-g') {
      // Global is now the sole scope; kept for compatibility
    } else if (a === '--dry-run') {
      isDryRun = true;
    } else if (a === '--json') {
      isJson = true;
    } else if (a === '--target' && i + 1 < args.length) {
      target = args[++i] ?? null;
    } else if (a.startsWith('--target=')) {
      target = a.slice(9);
    } else if (!a.startsWith('-') && subcommand === null) {
      subcommand = a.toLowerCase();
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown option for 'rules': ${a}`);
    }
  }

  const actionMap: Record<string, 'enable' | 'disable' | 'status'> = {
    enable: 'enable',
    add: 'enable',
    disable: 'disable',
    remove: 'disable',
    status: 'status'
  };
  const actionKey = subcommand || 'status';
  const action = actionMap[actionKey];
  if (!action) {
    throw new Error(`Unknown rules subcommand '${subcommand}'. Use enable, disable, or status.`);
  }

  const report = applyRules({
    action,
    target,
    dryRun: isDryRun,
    homeDir: runtimeOptions.homeDir,
    appDataDir: runtimeOptions.appDataDir,
    configPath: runtimeOptions.configPath,
    platform: runtimeOptions.platform
  });

  if (isJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(formatRuleReport(report));
}

function parseConfigCliValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if ((raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('{') && raw.endsWith('}'))) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {}
  }
  return raw;
}

async function handleAllowToggle(
  client: CliClientLike,
  args: string[],
  allowValue: boolean,
  project: string,
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    const cmdName = allowValue ? 'allow' : 'disallow';
    console.log(`
Usage: scriptdeck ${cmdName} <script> [--reset] [--json]

Sets or clears explicit ScriptDeck singleton-runner routing (\`allowed\`) in .scriptdeck.yaml.
`);
    return;
  }

  const isJson = args.includes('--json');
  const isReset = args.includes('--reset') || args.includes('--unset');
  const scriptName = args.find((a) => !a.startsWith('-'));
  if (!scriptName) {
    throw new Error(`Missing script name. Usage: scriptdeck ${allowValue ? 'allow' : 'disallow'} <script>`);
  }

  const nextVal = isReset ? null : Boolean(allowValue);
  let result: { configPath?: string } | null = null;
  if (client && typeof client.setConfig === 'function' && runtimeOptions.directDiskConfig !== true) {
    try {
      result = (await client.setConfig({ setAllowed: { script: scriptName, allowed: nextVal } }, project)) as {
        configPath?: string;
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code && code !== 'ECONNREFUSED') throw err;
    }
  }
  if (!result) {
    result = updateProjectConfigDocument(
      project,
      (_doc, helpers) => {
        helpers.setScriptAllowed(scriptName, nextVal);
      },
      { fromDir: __dirname, ...runtimeOptions }
    );
  }

  if (isJson) {
    console.log(
      JSON.stringify({ ok: true, script: scriptName, allowed: nextVal, configPath: result.configPath }, null, 2)
    );
    return;
  }
  const verb = nextVal === null ? 'Reset' : nextVal ? 'Allowed' : 'Disallowed';
  console.log(`\x1b[32m[scriptdeck]\x1b[0m ${verb} '${scriptName}' in ${String(result.configPath)}`);
}

function handleConfig(
  args: string[],
  project: string,
  runtimeOptions: CliRuntimeOptions = {}
): void {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck config <show|init|set|unset|sync-schema> [key] [value] [options]

Options:
  --global                 Target ~/.scriptdeck/config.yaml instead of project .scriptdeck.yaml
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
    return;
  }

  const isGlobal = args.includes('--global') || args.includes('-g');
  const isJson = args.includes('--json');
  const positionals = args.filter((a) => !a.startsWith('-'));
  const sub = (positionals[0] || 'show').toLowerCase();
  const cfgOpts: ConfigOptions = { fromDir: __dirname, ...runtimeOptions };

  if (sub === 'show') {
    if (isGlobal) {
      const globalCfg = readGlobalConfig(cfgOpts);
      if (isJson) {
        console.log(JSON.stringify(globalCfg, null, 2));
        return;
      }
      console.log(`Global config (${globalCfg.configPath}):`);
      console.log(JSON.stringify(globalCfg.data, null, 2));
      return;
    }
    const cfg = resolveEffectiveProjectConfig(project, cfgOpts);
    if (isJson) {
      console.log(
        JSON.stringify(
          {
            dir: cfg.dir,
            enabled: cfg.enabled,
            hasConfigFile: cfg.hasConfigFile,
            configPath: cfg.configPath,
            rootConfigPath: cfg.rootConfigPath,
            globalConfigPath: cfg.globalConfigPath,
            schemaUrl: cfg.schemaUrl,
            defaults: cfg.defaults,
            scripts: cfg.scripts
          },
          null,
          2
        )
      );
      return;
    }
    console.log(`Project config (${cfg.configPath}, exists=${cfg.hasConfigFile}, enabled=${cfg.enabled}):`);
    console.log(JSON.stringify({ defaults: cfg.defaults, scripts: cfg.scripts }, null, 2));
    return;
  }

  if (sub === 'init') {
    const updated = updateProjectConfigDocument(
      project,
      (_doc, helpers) => {
        helpers.set(['enabled'], true);
      },
      cfgOpts
    );
    if (isJson) {
      console.log(JSON.stringify({ ok: true, configPath: updated.configPath, schemaUrl: updated.schemaUrl }, null, 2));
      return;
    }
    console.log(`\x1b[32m[scriptdeck]\x1b[0m Initialized ${updated.configPath}`);
    return;
  }

  if (sub === 'sync-schema') {
    const synced = syncGlobalConfigOnUpdate({ ...cfgOpts, createIfMissing: true });
    let projectSynced: string | null = null;
    const existingCfg = resolveEffectiveProjectConfig(project, cfgOpts);
    if (existingCfg.hasConfigFile) {
      const raw = fs.readFileSync(existingCfg.configPath, 'utf8');
      fs.writeFileSync(existingCfg.configPath, applySchemaHeader(raw, cfgOpts), 'utf8');
      projectSynced = existingCfg.configPath;
    }
    const payload = { ok: true, ...synced, projectSynced };
    if (isJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`\x1b[32m[scriptdeck]\x1b[0m Synced schema (${synced.schemaUrl})`);
    return;
  }

  if (sub === 'set' || sub === 'unset') {
    const keyPath = positionals[1];
    if (!keyPath) throw new Error(`Missing key path for 'config ${sub}'`);
    const parts = keyPath.split('.').filter(Boolean);
    const val = sub === 'set' ? parseConfigCliValue(positionals[2] ?? '') : undefined;
    if (sub === 'set' && positionals.length < 3) {
      throw new Error(`Missing value for 'config set ${keyPath}'`);
    }

    if (isGlobal) {
      const updated = writeGlobalConfig((_doc, helpers) => {
        if (sub === 'unset') helpers.unset(parts);
        else helpers.set(parts, val);
      }, cfgOpts);
      if (isJson) {
        console.log(JSON.stringify({ ok: true, ...updated }, null, 2));
        return;
      }
      console.log(`\x1b[32m[scriptdeck]\x1b[0m Updated ${updated.configPath}`);
      return;
    }

    const updated = updateProjectConfigDocument(
      project,
      (_doc, helpers) => {
        if (sub === 'unset') helpers.unset(parts);
        else helpers.set(parts, val);
      },
      cfgOpts
    );
    if (isJson) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            configPath: updated.configPath,
            enabled: updated.enabled,
            defaults: updated.defaults,
            scripts: updated.scripts
          },
          null,
          2
        )
      );
      return;
    }
    console.log(`\x1b[32m[scriptdeck]\x1b[0m Updated ${updated.configPath}`);
    return;
  }

  throw new Error(`Unknown config subcommand '${sub}'. Use show, init, set, unset, or sync-schema.`);
}

async function handleMcp(client: CliClientLike, args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck mcp [options]

Start the Model Context Protocol (MCP) stdio JSON-RPC server.
This allows AI agents (Antigravity, Claude, Cursor, etc.) to discover,
run, and monitor package scripts with minimal token consumption.

Options:
  -p, --port <port>   Explicit daemon port
  -h, --help          Show this help message
`);
    return;
  }

  await runMcpServer({ client });
}

async function handleLs(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  const isJson = args.includes('--json');
  const res = await client.getScripts(project);
  const scripts = res.scripts || [];

  if (isJson) {
    console.log(JSON.stringify(scripts, null, 2));
    return;
  }

  console.log(formatLsTable(scripts));
}

async function handlePs(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  const isJson = args.includes('--json');
  const isAll = args.includes('-a') || args.includes('--all');
  const noColor = args.includes('--no-color');
  const noTrunc = args.includes('--no-trunc');

  let scripts: Array<PsScriptEntry & Record<string, unknown>> = [];

  if (isAll) {
    // Prefer direct /api/ps across all tracked daemon processes, falling back to iterating projects
    const seen = new Set<string>();
    const pushUnique = (item: PsScriptEntry & Record<string, unknown>) => {
      const k = `${(item.dir || (typeof item.project === 'string' ? item.project : '') || '').toLowerCase()}::${item.name}`;
      if (!seen.has(k)) {
        seen.add(k);
        scripts.push(item);
      }
    };

    try {
      if (typeof client.getPs === 'function') {
        const psRes = await client.getPs();
        for (const s of psRes.scripts || []) {
          pushUnique(s);
        }
      }
    } catch {}

    try {
      const projRes = (await client.getProjects?.()) || {};
      const projects = projRes.projects || [];
      const scriptPromises = projects.map(async (p) => {
        const target = p.dir || p.label || p.id || p.path;
        if (!target) return [];
        try {
          const res = await client.getScripts(target);
          return (res.scripts || []).map((s) => ({ ...s, dir: res.dir || p.dir || p.path || target }));
        } catch {
          return [];
        }
      });
      const results = await Promise.all(scriptPromises);
      for (const s of results.flat()) {
        pushUnique(s);
      }
    } catch {
      if (scripts.length === 0) {
        const res = await client.getScripts(project);
        scripts = (res.scripts || []).map((s) => ({ ...s, dir: res.dir || process.cwd() }));
      }
    }
  } else {
    const res = await client.getScripts(project);
    scripts = res.scripts || [];
  }

  // Filter to executed scripts or running scripts
  const executed = scripts.filter((s) => s.status !== 'idle' || s.pid);

  if (isJson) {
    console.log(JSON.stringify(executed, null, 2));
    return;
  }

  console.log(formatPsTable(executed, isAll, noColor, { noTrunc }));
}

function getClientPort(client: CliClientLike): number {
  if (typeof client?.resolvePort === 'function') {
    return client.resolvePort();
  }
  return client?.port || DEFAULT_PORT;
}

function formatRecentLogTail(entries: LogEntryLike[] | undefined, maxLines = 30): string {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const combined = entries.map((e) => (typeof e === 'string' ? e : e?.text || '')).join('');
  if (!combined) return '';
  const lines = combined
    .split(/\r?\n/)
    .map((line) => {
      if (!line.includes('\r')) return line.trimEnd();
      const parts = line.split('\r').filter((s) => s.trim().length > 0);
      return (parts.length > 0 ? parts[parts.length - 1] || '' : '').trimEnd();
    })
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return '';
  return `${lines.slice(-maxLines).join('\n')}\n`;
}

async function handleRun(
  client: CliClientLike,
  args: string[],
  _explicitRun = false,
  project: string | null = null,
  runtimeOptions: CliRuntimeOptions = {}
): Promise<void> {
  let isDetached = false;
  let isJson = false;
  let usePty = true;
  let scriptName: string | null = null;
  const forwardedArgs: string[] = [];

  // Parse args
  let i = 0;
  while (i < args.length) {
    const arg = args[i] ?? '';
    if (scriptName === null) {
      if (arg === '-d' || arg === '--detach') {
        isDetached = true;
      } else if (arg === '--json') {
        isJson = true;
      } else if (arg === '--no-pty') {
        usePty = false;
      } else if (!arg.startsWith('-')) {
        scriptName = arg;
      }
    } else {
      // Everything after scriptName is forwarded verbatim
      forwardedArgs.push(arg);
    }
    i++;
  }

  if (!scriptName) {
    console.error('Error: No script specified.');
    process.exit(1);
  }

  const effectiveCfg = resolveEffectiveProjectConfig(project, { fromDir: __dirname, ...runtimeOptions });
  if (effectiveCfg.enabled === false) {
    throw new Error(`ScriptDeck is disabled for this project (${effectiveCfg.configPath}).`);
  }
  const scriptPolicy = effectiveCfg.resolveScriptPolicy(scriptName);
  if (scriptPolicy.allowed === false) {
    throw new Error(`Script '${scriptName}' is not allowed by ScriptDeck configuration (${effectiveCfg.configPath}).`);
  }

  const runPayload = {
    args: forwardedArgs,
    usePty
  };

  const res = await client.runScript(scriptName, runPayload, project);
  const alreadyRunning = Boolean(res?.alreadyRunning);

  if (isDetached) {
    if (isJson) {
      console.log(
        JSON.stringify({
          script: scriptName,
          status: res.status,
          pid: res.pid,
          detached: true,
          alreadyRunning
        })
      );
    } else if (alreadyRunning) {
      console.log(`\x1b[36m[scriptdeck]\x1b[0m '${scriptName}' is already running in background (PID: ${res.pid || '-'})`);
    } else {
      console.log(`\x1b[32m[scriptdeck]\x1b[0m Started '${scriptName}' in background (PID: ${res.pid || '-'})`);
    }
    return;
  }

  if (alreadyRunning && !isJson) {
    console.log(`\x1b[36m[scriptdeck]\x1b[0m '${scriptName}' is already running (PID: ${res.pid || '-'}) — reattaching to live logs...`);
    if (typeof client.getLogs === 'function') {
      try {
        const logsRes = await client.getLogs(scriptName, project);
        const tail = formatRecentLogTail(logsRes?.logs, 30);
        if (tail) {
          process.stdout.write(tail);
        }
      } catch {}
    }
  }

  // Foreground attached mode: follow logs until process exit
  await attachLogStream(client, scriptName, isJson, project);
}

async function handleLogs(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  let follow = false;
  let noColor = false;
  let tail: number | null = null;
  let scriptName: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '-f' || a === '--follow') {
      follow = true;
    } else if (a === '--no-color') {
      noColor = true;
    } else if (a === '--tail' && i + 1 < args.length) {
      tail = parseInt(args[++i] ?? '', 10);
    } else if (!a.startsWith('-')) {
      scriptName = a;
    }
  }

  if (!scriptName) {
    console.error('Error: Script name required for logs.');
    process.exit(1);
  }

  const res = (await client.getLogs?.(scriptName, project)) || {};
  let lines = (res.logs || []).map((l) => (typeof l === 'string' ? l : l.text || ''));

  if (tail && tail > 0) {
    lines = lines.slice(-tail);
  }

  let text = lines.join('');
  if (noColor) {
    text = text.replace(ANSI_ESCAPE_RE, '');
  }
  process.stdout.write(text);

  if (follow) {
    await streamLogs(client, scriptName, noColor, project);
  }
}

async function handleStop(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  const scriptName = args.find((a) => !a.startsWith('-'));

  if (!scriptName) {
    console.error('Error: Script name required for stop.');
    process.exit(1);
  }

  await client.stopScript(scriptName, project);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Stopped '${scriptName}'`);
}

async function handleAttach(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  const scriptName = args.find((a) => !a.startsWith('-'));
  if (!scriptName) {
    console.error('Error: Script name required to attach.');
    process.exit(1);
  }

  console.log(
    `\x1b[36m[scriptdeck]\x1b[0m Attaching to '${scriptName}'${project ? ` [${project}]` : ''} (Press Ctrl+P, Ctrl+Q to detach)...`
  );
  await attachInteractivePty(client, scriptName, project);
}

async function handleExec(client: CliClientLike, args: string[]): Promise<void> {
  const scriptName = args[0];
  const cmdArgs = args.slice(1);

  if (!scriptName || cmdArgs.length === 0) {
    console.error('Usage: scriptdeck exec <script> <command...>');
    process.exit(1);
  }

  const { spawn } = await import('node:child_process');
  // Lookup target directory for script
  const res = await client.getScripts();
  const dir = res.dir || process.cwd();

  const child = spawn(cmdArgs[0] ?? '', cmdArgs.slice(1), {
    cwd: dir,
    stdio: 'inherit',
    shell: true
  });

  child.on('close', (code) => {
    process.exit(code ?? 0);
  });
}

async function handleSend(client: CliClientLike, args: string[], project: string | null = null): Promise<void> {
  const scriptName = args[0];
  const input = args[1];

  if (!scriptName || input === undefined) {
    console.error('Usage: scriptdeck send <script> "<input>"');
    process.exit(1);
  }

  await client.sendInput?.(scriptName, input, project);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Input sent to '${scriptName}'`);
}

async function handleDaemon(client: CliClientLike, args: string[]): Promise<void> {
  const sub = args[0] || 'status';
  if (sub === 'status') {
    const health = await client.checkHealth?.();
    const activePort = getClientPort(client);
    if (health) {
      console.log(
        `\x1b[32m[scriptdeck daemon]\x1b[0m Running on port ${activePort} (uptime: ${Math.floor(health.uptime || 0)}s)`
      );
    } else {
      console.log('\x1b[33m[scriptdeck daemon]\x1b[0m Inactive (will auto-start on next command)');
    }
  } else if (sub === 'start') {
    await client.ensureDaemonRunning?.(false);
  } else if (sub === 'stop') {
    try {
      await client.stopDaemon?.();
      console.log('\x1b[32m[scriptdeck daemon]\x1b[0m Daemon stopped.');
    } catch {
      console.log('Daemon was not running.');
    }
  } else {
    console.log('Unknown daemon command. Usage: scriptdeck daemon [status|start|stop]');
  }
}

function streamLogs(
  client: CliClientLike,
  scriptName: string,
  noColor = false,
  project: string | null = null
): Promise<void> {
  return new Promise((resolve) => {
    const port = getClientPort(client);
    const wsUrl = getWsStreamUrl(port);
    const ws = new WebSocket(wsUrl);

    ws.on('error', (err) => {
      console.error(`\x1b[31m[scriptdeck error]\x1b[0m Could not connect to daemon stream on port ${port}: ${err.message}`);
      resolve();
    });

    ws.on('open', () => {});
    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(rawDataToString(msg)) as {
          type?: string;
          project?: string;
          scriptName?: string;
          entry?: { text?: string };
        };
        const matchProject = !project || !parsed.project || parsed.project === project;
        if (parsed.type === 'log' && parsed.scriptName === scriptName && matchProject) {
          let text = parsed.entry?.text || '';
          if (noColor) {
            text = text.replace(ANSI_ESCAPE_RE, '');
          }
          process.stdout.write(text);
        }
      } catch {}
    });

    process.on('SIGINT', () => {
      try { ws.close(); } catch {}
      resolve();
    });
  });
}

function attachLogStream(
  client: CliClientLike,
  scriptName: string,
  _isJson = false,
  project: string | null = null
): Promise<void> {
  return new Promise((resolve) => {
    const port = getClientPort(client);
    const wsUrl = getWsStreamUrl(port);
    const ws = new WebSocket(wsUrl);

    ws.on('error', (err) => {
      console.error(`\x1b[31m[scriptdeck error]\x1b[0m Log stream error on port ${port}: ${err.message}`);
      resolve();
    });

    ws.on('open', () => {});
    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(rawDataToString(msg)) as {
          type?: string;
          project?: string;
          scriptName?: string;
          entry?: { text?: string };
          statusInfo?: { status?: string };
        };
        const matchProject = !project || !parsed.project || parsed.project === project;
        if (parsed.type === 'log' && parsed.scriptName === scriptName && matchProject) {
          process.stdout.write(parsed.entry?.text || '');
        } else if (parsed.type === 'status' && parsed.scriptName === scriptName && matchProject) {
          const status = parsed.statusInfo?.status;
          if (status === 'success' || status === 'failed' || status === 'stopped') {
            try { ws.close(); } catch {}
            resolve();
          }
        }
      } catch {}
    });

    process.on('SIGINT', () => {
      try { ws.close(); } catch {}
      resolve();
    });
  });
}

async function attachInteractivePty(
  client: CliClientLike,
  scriptName: string,
  project: string | null = null
): Promise<void> {
  let isPty = false;
  // 1. Fetch script info and only print existing scrollback buffer if NOT a running PTY session
  try {
    const res = (await client.getLogs?.(scriptName, project)) || {};
    isPty = Boolean(res.isPty);
    const isRunning = res.status === 'running' || res.status === 'needs_interaction';

    // In a running PTY session, ConPTY paints the active screen upon initial resize;
    // dumping thousands of past redraw lines into the terminal would garble the TUI layout.
    if ((!isPty || !isRunning) && res.logs && res.logs.length > 0) {
      const existing = res.logs.map((l) => (typeof l === 'string' ? l : l.text || '')).join('');
      if (existing) {
        process.stdout.write(existing);
      }
    }
  } catch {}

  return new Promise((resolve) => {
    const port = getClientPort(client);
    const wsUrl = getWsStreamUrl(port);
    const ws = new WebSocket(wsUrl);

    let lastCharWasCtrlP = false;
    let hasReceivedPtyData = false;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
    }

    const cleanup = () => {
      if (process.stdin.isTTY) {
        try { process.stdin.setRawMode(false); } catch {}
        try { process.stdin.pause(); } catch {}
      }
      try { ws.close(); } catch {}
      resolve();
    };

    ws.on('error', (err) => {
      console.error(`\x1b[31m[scriptdeck error]\x1b[0m Could not connect to daemon on port ${port}: ${err.message}`);
      cleanup();
    });

    ws.on('open', () => {
      // Send initial resize to sync terminal geometry and trigger clean screen redraw
      if (process.stdout.isTTY) {
        ws.send(
          JSON.stringify({
            type: 'pty_resize',
            scriptName,
            project,
            cols: process.stdout.columns || 120,
            rows: process.stdout.rows || 30
          })
        );
      }
    });

    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(rawDataToString(msg)) as {
          type?: string;
          project?: string;
          scriptName?: string;
          data?: string;
          entry?: { text?: string };
          statusInfo?: { status?: string };
        };
        const matchProject = !project || !parsed.project || parsed.project === project;
        if (!matchProject || parsed.scriptName !== scriptName) return;

        if (parsed.type === 'pty_data') {
          hasReceivedPtyData = true;
          process.stdout.write(parsed.data || '');
        } else if (parsed.type === 'log' && !isPty && !hasReceivedPtyData) {
          process.stdout.write(parsed.entry?.text || '');
        } else if (parsed.type === 'status') {
          if (
            parsed.statusInfo?.status === 'success' ||
            parsed.statusInfo?.status === 'failed' ||
            parsed.statusInfo?.status === 'stopped'
          ) {
            cleanup();
          }
        }
      } catch {}
    });

    const onData = (chunk: Buffer) => {
      const str = chunk.toString();
      // Check for Ctrl+P (0x10), Ctrl+Q (0x11)
      if (chunk.length === 1 && chunk[0] === 16) {
        // Ctrl+P
        lastCharWasCtrlP = true;
        return;
      }
      if (lastCharWasCtrlP && chunk.length === 1 && chunk[0] === 17) {
        // Ctrl+Q
        console.log('\n\x1b[36m[scriptdeck]\x1b[0m Detached from session.');
        process.stdin.removeListener('data', onData);
        cleanup();
        return;
      }
      lastCharWasCtrlP = false;

      // Forward input to daemon
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'pty_input',
            scriptName,
            project,
            data: str
          })
        );
      }
    };

    process.stdin.on('data', onData);

    // Terminal resize event
    if (typeof process.stdout.on === 'function') {
      process.stdout.on('resize', () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'pty_resize',
              scriptName,
              project,
              cols: process.stdout.columns || 80,
              rows: process.stdout.rows || 24
            })
          );
        }
      });
    }
  });
}
