import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { WebSocket } from 'ws';
import { DaemonClient } from './daemon-client.js';
import { formatLsTable, formatPsTable } from './formatter.js';
import { getWsStreamUrl, getRuntimeVersion } from '@scriptdeck/shared';
import { runMcpServer } from './mcp-server.js';
import { applyRules, readAgentRulesConfig, writeHookEnforcementConfig } from './agent-rules.js';
import { runHookCommand } from './hook.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function loadCoreUpdater() {
  const candidates = [
    path.resolve(__dirname, '../../core/src/updater.js'),
    path.resolve(__dirname, '../../../apps/core/src/updater.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return await import(pathToFileURL(cand).href);
    }
  }
  throw new Error('Could not locate core updater module');
}

async function loadRootScript(scriptName) {
  const candidates = [
    path.resolve(__dirname, '../../../scripts', scriptName),
    path.resolve(__dirname, '../../scripts', scriptName)
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return await import(pathToFileURL(cand).href);
    }
  }
  throw new Error(`Could not locate script: ${scriptName}`);
}

const RESERVED_COMMANDS = new Set([
  'ls', 'list',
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
  'hook',
  'enforce',
  'setup',
  'update', 'upgrade',
  'uninstall',
  'help', '--help', '-h',
  '--version', '-v'
]);

const NOTICE_SUPPRESSED_COMMANDS = new Set([
  'mcp',
  'hook',
  'update', 'upgrade',
  'uninstall',
  'setup',
  'help', '--help', '-h',
  '--version', '-v'
]);

async function maybePrintUpdateNotice(firstArg, argv, runtimeOptions = {}) {
  if (runtimeOptions.suppressUpdateNotice) return;
  if (NOTICE_SUPPRESSED_COMMANDS.has(firstArg)) return;
  if (argv.includes('--json')) return;

  try {
    const updater = runtimeOptions.updater || await loadCoreUpdater();
    const status = updater.getCachedUpdateStatus({ fromDir: __dirname, ...runtimeOptions });
    const msg = updater.formatCliUpdateNotice(status);
    if (msg) {
      const stderrStream = runtimeOptions.stderr || process.stderr;
      stderrStream.write(`${msg}\n`);
    }
  } catch {}
}

export async function runCli(argv = process.argv.slice(2), clientOverride = null, runtimeOptions = {}) {
  let port = null;
  let project = null;
  let explicitProjectFlag = false;
  const filteredArgv = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--port' || a === '-p') && i + 1 < argv.length) {
      port = parseInt(argv[++i], 10);
    } else if (a.startsWith('--port=')) {
      port = parseInt(a.slice(7), 10);
    } else if (a === '--project') {
      explicitProjectFlag = true;
      if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        project = argv[++i];
      }
    } else if (a.startsWith('--project=')) {
      explicitProjectFlag = true;
      project = a.slice(10);
    } else {
      filteredArgv.push(a);
    }
  }

  const client = clientOverride || new DaemonClient(port);

  if (filteredArgv.length === 0 || filteredArgv[0] === 'help' || filteredArgv[0] === '--help' || filteredArgv[0] === '-h') {
    printHelp();
    return;
  }

  if (filteredArgv[0] === '--version' || filteredArgv[0] === '-v') {
    const ver = getRuntimeVersion({ fromDir: __dirname, ...runtimeOptions });
    console.log(`scriptdeck v${ver}`);
    return;
  }

  const resolvedProject = project || runtimeOptions.cwd || process.cwd();

  const firstArg = filteredArgv[0];
  await maybePrintUpdateNotice(firstArg, filteredArgv, runtimeOptions);

  // 1. Check if first arg is a known subcommand or an implicit script run
  if (!RESERVED_COMMANDS.has(firstArg)) {
    // Treat as implicit `scriptdeck run <script> [args...]`
    await handleRun(client, filteredArgv, false, resolvedProject);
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
      await handleRun(client, filteredArgv.slice(1), true, resolvedProject);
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
      await handleRules(filteredArgv.slice(1), resolvedProject, explicitProjectFlag, runtimeOptions);
      break;
    case 'hook':
      await handleHook(filteredArgv.slice(1), runtimeOptions);
      break;
    case 'enforce':
      await handleEnforce(filteredArgv.slice(1), runtimeOptions);
      break;
    case 'setup':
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

function printHelp() {
  console.log(`
Usage: scriptdeck <command> [options]
       scriptdeck <script> [args...]

Commands:
  ls, list                 List available scripts in current directory
  run [-d] <script> [args] Run a script (attached by default, -d for detached)
  ps [-a] [--json]         List status of running/finished scripts
  logs [-f] <script>       View or follow script output logs
  stop [-f] <script>       Stop a running script
  attach <script>          Attach terminal to a running script PTY
  exec <script> <cmd...>   Run a command inside the script's project directory
  send <script> "<input>"  Send standard input to a running script
  daemon [status|stop]     Inspect or manage the background daemon
  mcp                      Start Model Context Protocol (MCP) server over stdio
  rules [enable|disable|status] Manage AI agent rules globally or per project
  enforce [enable|disable|status] Toggle strict PreToolUse hook enforcement globally
  hook <client>            Evaluate PreToolUse/BeforeTool hook payload from stdin
  setup                    Configure Antigravity plugin, MCP servers, skills, and rules
  update [--check]         Check for updates or upgrade staged ScriptDeck runtime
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

async function handleSetup(args, runtimeOptions = {}) {
  const mod = runtimeOptions.setupMod || await loadRootScript('setup-agent.js');
  await mod.setupAgent({ argv: args, ...runtimeOptions });
}

async function handleUpdate(client, args, runtimeOptions = {}) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck update [options]

Check for updates or upgrade a staged ScriptDeck installation (~/.scriptdeck).

Options:
  --check                  Only check whether a newer release is available
  --force                  Re-download and install even if already on latest
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
    return;
  }

  const isJson = args.includes('--json');
  const checkOnly = args.includes('--check');
  const force = args.includes('--force');
  const updater = runtimeOptions.updater || await loadCoreUpdater();
  const baseOpts = { fromDir: __dirname, ...runtimeOptions };

  if (checkOnly) {
    const info = await updater.checkForUpdates({ ...baseOpts, refresh: true });
    if (isJson) {
      console.log(JSON.stringify(info, null, 2));
      return;
    }
    if (info.error && !info.latestVersion) {
      throw new Error(`Failed to check for updates: ${info.error}`);
    }
    if (info.updateAvailable) {
      console.log(`Update available: v${info.currentVersion} -> v${info.latestVersion}. Run \`scriptdeck update\` to upgrade.`);
    } else {
      console.log(`ScriptDeck is up to date (v${info.currentVersion}).`);
    }
    return;
  }

  let health = null;
  try {
    if (typeof client.checkHealth === 'function') {
      health = await client.checkHealth();
    }
  } catch {}

  const result = await updater.applyUpdate({
    ...baseOpts,
    viaDaemon: Boolean(health),
    daemonPort: health ? client.port : null,
    daemonPid: health?.pid || null,
    restartDaemon: Boolean(health),
    force
  });

  if (isJson) {
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      throw new Error(result.message || 'Update failed');
    }
    return;
  }

  if (!result.ok) {
    throw new Error(result.message || 'Update failed');
  }

  if (result.alreadyUpToDate) {
    console.log(`\x1b[32m[scriptdeck]\x1b[0m Already on the latest version (v${result.currentVersion}).`);
    return;
  }

  console.log(`\x1b[32m[scriptdeck]\x1b[0m Updated ScriptDeck from v${result.currentVersion} to v${result.targetVersion}.`);
  if (result.restarting) {
    console.log('\x1b[36m[scriptdeck]\x1b[0m Restarting background daemon...');
  }
}

async function handleUninstall(client, args, runtimeOptions = {}) {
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
  const mod = runtimeOptions.uninstallMod || await loadRootScript('uninstall-plugin.js');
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

function printRulesHelp() {
  console.log(`
Usage: scriptdeck rules <enable|disable|status> [options]
       scriptdeck rules <add|remove> [options]

Manage ScriptDeck agent instruction blocks (<!-- scriptdeck:start/end -->)
globally across detected AI agents or per project (AGENTS.md by default).

Subcommands:
  enable, add              Install or update the ScriptDeck rule block
  disable, remove          Remove the ScriptDeck rule block (deletes file if empty)
  status                   Show rule status and global preference (default)

Options:
  -g, --global             Apply to detected global agent files (~/.gemini/GEMINI.md,
                           ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, OpenCode, Windsurf, Zed)
  --project [dir]          Apply to project directory (default for enable/disable)
  --target <list>          Comma-separated target filter (project: agents,gemini,claude,all;
                           global: gemini,claude,codex,opencode,windsurf,zed,all)
  --dry-run                Preview planned file changes without writing to disk
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
}

function formatRuleReport(report) {
  const lines = [];
  if (report.scope === 'global') {
    lines.push(`Global ScriptDeck rules (${report.action}${report.dryRun ? ', dry-run' : ''}):`);
    if (report.globalRulesEnabled !== undefined) {
      const prefLabel = report.globalRulesEnabled === null ? 'unset' : String(report.globalRulesEnabled);
      lines.push(`  Preference (${report.configPath}): globalRulesEnabled=${prefLabel}`);
    }
  } else {
    lines.push(`Project ScriptDeck rules (${report.action}${report.dryRun ? ', dry-run' : ''}) [${report.projectDir}]:`);
  }

  const items = report.targets || report.results || [];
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

async function handleRules(args, resolvedProject, explicitProjectFlag, runtimeOptions = {}) {
  if (args.includes('--help') || args.includes('-h')) {
    printRulesHelp();
    return;
  }

  let isGlobal = false;
  let isProject = explicitProjectFlag;
  let isDryRun = false;
  let isJson = false;
  let target = null;
  let subcommand = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--global' || a === '-g') {
      isGlobal = true;
    } else if (a === '--dry-run') {
      isDryRun = true;
    } else if (a === '--json') {
      isJson = true;
    } else if (a === '--target' && i + 1 < args.length) {
      target = args[++i];
    } else if (a.startsWith('--target=')) {
      target = a.slice(9);
    } else if (!a.startsWith('-') && subcommand === null) {
      subcommand = a.toLowerCase();
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown option for 'rules': ${a}`);
    }
  }

  if (isGlobal && isProject) {
    throw new Error('Cannot combine --global and --project flags.');
  }

  const actionMap = {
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

  const sharedOpts = {
    action,
    target,
    dryRun: isDryRun,
    projectDir: resolvedProject,
    homeDir: runtimeOptions.homeDir,
    appDataDir: runtimeOptions.appDataDir,
    configPath: runtimeOptions.configPath,
    platform: runtimeOptions.platform
  };

  if (action === 'status' && !isGlobal && !isProject) {
    const globalReport = applyRules({ ...sharedOpts, scope: 'global' });
    const projectReport = applyRules({ ...sharedOpts, scope: 'project' });
    if (isJson) {
      console.log(JSON.stringify({ global: globalReport, project: projectReport }, null, 2));
      return;
    }
    console.log(`${formatRuleReport(globalReport)}\n\n${formatRuleReport(projectReport)}`);
    return;
  }

  const scope = isGlobal ? 'global' : 'project';
  const report = applyRules({ ...sharedOpts, scope });
  if (isJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(formatRuleReport(report));
}

async function handleHook(args, runtimeOptions = {}) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck hook [antigravity|gemini|claude] [options]

Evaluate a shell tool hook payload from stdin and print the client decision JSON.

Options:
  --client <name>          Hook wire format: antigravity (default), gemini, or claude
  -h, --help               Show this help message
`);
    return;
  }

  let client = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--client' && i + 1 < args.length) {
      client = args[++i];
    } else if (a.startsWith('--client=')) {
      client = a.slice(9);
    } else if (!a.startsWith('-') && client === null) {
      client = a;
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown option for 'hook': ${a}`);
    }
  }

  const normalized = (client || 'antigravity').toLowerCase();
  if (!['antigravity', 'gemini', 'claude'].includes(normalized)) {
    throw new Error(`Unknown hook client '${client}'. Use antigravity, gemini, or claude.`);
  }

  await runHookCommand({
    client: normalized,
    homeDir: runtimeOptions.homeDir,
    configPath: runtimeOptions.configPath,
    env: runtimeOptions.env,
    readStdin: runtimeOptions.readStdin,
    writeStdout: runtimeOptions.writeStdout,
    coreProviders: runtimeOptions.coreProviders
  });
}

async function handleEnforce(args, runtimeOptions = {}) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: scriptdeck enforce <enable|disable|status> [options]

Toggle or inspect global strict hook enforcement (~/.scriptdeck/config.json).

Subcommands:
  enable                   Enable strict manifest-aware PreToolUse/BeforeTool hook blocking
  disable                  Disable strict hook blocking (fail-open allow)
  status                   Show current hook enforcement setting (default)

Options:
  --json                   Output machine-readable JSON
  -h, --help               Show this help message
`);
    return;
  }

  let isJson = false;
  let subcommand = null;
  for (const a of args) {
    if (a === '--json') {
      isJson = true;
    } else if (!a.startsWith('-') && subcommand === null) {
      subcommand = a.toLowerCase();
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown option for 'enforce': ${a}`);
    }
  }

  const action = subcommand || 'status';
  if (!['enable', 'disable', 'status'].includes(action)) {
    throw new Error(`Unknown enforce subcommand '${subcommand}'. Use enable, disable, or status.`);
  }

  const cfgOpts = {
    homeDir: runtimeOptions.homeDir,
    configPath: runtimeOptions.configPath
  };

  let state;
  if (action === 'enable') {
    state = writeHookEnforcementConfig(true, cfgOpts);
  } else if (action === 'disable') {
    state = writeHookEnforcementConfig(false, cfgOpts);
  } else {
    state = readAgentRulesConfig(cfgOpts);
  }

  const effectiveEnabled = state.hookEnforcement !== false;
  const result = {
    action,
    hookEnforcement: state.hookEnforcement,
    effectiveEnabled,
    configPath: state.configPath
  };

  if (isJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const label = state.hookEnforcement === null ? 'default (enabled)' : String(state.hookEnforcement);
  console.log(`ScriptDeck hook enforcement (${action}): hookEnforcement=${label} [effective=${effectiveEnabled ? 'enabled' : 'disabled'}]`);
  console.log(`  Config: ${state.configPath}`);
}

async function handleMcp(client, args) {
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

async function handleLs(client, args, project = null) {
  const isJson = args.includes('--json');
  const res = await client.getScripts(project);
  const scripts = res.scripts || [];

  if (isJson) {
    console.log(JSON.stringify(scripts, null, 2));
    return;
  }

  console.log(formatLsTable(scripts));
}

async function handlePs(client, args, project = null) {
  const isJson = args.includes('--json');
  const isAll = args.includes('-a') || args.includes('--all');
  const noColor = args.includes('--no-color');

  let scripts = [];

  if (isAll) {
    // Prefer direct /api/ps across all tracked daemon processes, falling back to iterating projects
    const seen = new Set();
    const pushUnique = (item) => {
      const k = `${(item.dir || item.project || '').toLowerCase()}::${item.name}`;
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
      const projRes = await client.getProjects();
      const projects = projRes.projects || [];
      const scriptPromises = projects.map(async (p) => {
        const target = p.dir || p.label || p.id || p.path;
        if (!target) return [];
        try {
          const res = await client.getScripts(target);
          return (res.scripts || []).map(s => ({ ...s, dir: res.dir || p.dir || p.path || target }));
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
        scripts = (res.scripts || []).map(s => ({ ...s, dir: res.dir || process.cwd() }));
      }
    }
  } else {
    const res = await client.getScripts(project);
    scripts = res.scripts || [];
  }

  // Filter to executed scripts or running scripts
  const executed = scripts.filter(s => s.status !== 'idle' || s.pid);

  if (isJson) {
    console.log(JSON.stringify(executed, null, 2));
    return;
  }

  console.log(formatPsTable(executed, isAll, noColor));
}

function getClientPort(client) {
  if (typeof client?.resolvePort === 'function') {
    return client.resolvePort();
  }
  return client?.port;
}

function formatRecentLogTail(entries, maxLines = 30) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const combined = entries.map((e) => (typeof e === 'string' ? e : e?.text || '')).join('');
  if (!combined) return '';
  const lines = combined
    .split(/\r?\n/)
    .map((line) => {
      if (!line.includes('\r')) return line.trimEnd();
      const parts = line.split('\r').filter((s) => s.trim().length > 0);
      return (parts.length > 0 ? parts[parts.length - 1] : '').trimEnd();
    })
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return '';
  return `${lines.slice(-maxLines).join('\n')}\n`;
}

async function handleRun(client, args, explicitRun = false, project = null) {
  let isDetached = false;
  let isJson = false;
  let usePty = true;
  let scriptName = null;
  const forwardedArgs = [];

  // Parse args
  let i = 0;
  while (i < args.length) {
    const arg = args[i];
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

  const runPayload = {
    args: forwardedArgs,
    usePty
  };

  const res = await client.runScript(scriptName, runPayload, project);
  const alreadyRunning = Boolean(res?.alreadyRunning);

  if (isDetached) {
    if (isJson) {
      console.log(JSON.stringify({
        script: scriptName,
        status: res.status,
        pid: res.pid,
        detached: true,
        alreadyRunning
      }));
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

async function handleLogs(client, args, project = null) {
  let follow = false;
  let noColor = false;
  let tail = null;
  let scriptName = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-f' || a === '--follow') {
      follow = true;
    } else if (a === '--no-color') {
      noColor = true;
    } else if (a === '--tail' && i + 1 < args.length) {
      tail = parseInt(args[++i], 10);
    } else if (!a.startsWith('-')) {
      scriptName = a;
    }
  }

  if (!scriptName) {
    console.error('Error: Script name required for logs.');
    process.exit(1);
  }

  const res = await client.getLogs(scriptName, project);
  let lines = (res.logs || []).map(l => l.text);

  if (tail && tail > 0) {
    lines = lines.slice(-tail);
  }

  let text = lines.join('');
  if (noColor) {
    text = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  }
  process.stdout.write(text);

  if (follow) {
    await streamLogs(client, scriptName, noColor, project);
  }
}

async function handleStop(client, args, project = null) {
  const force = args.includes('-f') || args.includes('--force');
  const scriptName = args.find(a => !a.startsWith('-'));

  if (!scriptName) {
    console.error('Error: Script name required for stop.');
    process.exit(1);
  }

  await client.stopScript(scriptName, project);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Stopped '${scriptName}'`);
}

async function handleAttach(client, args, project = null) {
  const scriptName = args.find(a => !a.startsWith('-'));
  if (!scriptName) {
    console.error('Error: Script name required to attach.');
    process.exit(1);
  }

  console.log(`\x1b[36m[scriptdeck]\x1b[0m Attaching to '${scriptName}'${project ? ` [${project}]` : ''} (Press Ctrl+P, Ctrl+Q to detach)...`);
  await attachInteractivePty(client, scriptName, project);
}

async function handleExec(client, args) {
  const scriptName = args[0];
  const cmdArgs = args.slice(1);

  if (!scriptName || cmdArgs.length === 0) {
    console.error('Usage: scriptdeck exec <script> <command...>');
    process.exit(1);
  }

  const { spawn } = await import('child_process');
  // Lookup target directory for script
  const res = await client.getScripts();
  const dir = res.dir || process.cwd();

  const child = spawn(cmdArgs[0], cmdArgs.slice(1), {
    cwd: dir,
    stdio: 'inherit',
    shell: true
  });

  child.on('close', (code) => {
    process.exit(code ?? 0);
  });
}

async function handleSend(client, args, project = null) {
  const scriptName = args[0];
  const input = args[1];

  if (!scriptName || input === undefined) {
    console.error('Usage: scriptdeck send <script> "<input>"');
    process.exit(1);
  }

  await client.sendInput(scriptName, input, project);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Input sent to '${scriptName}'`);
}

async function handleDaemon(client, args) {
  const sub = args[0] || 'status';
  if (sub === 'status') {
    const health = await client.checkHealth();
    const activePort = getClientPort(client);
    if (health) {
      console.log(`\x1b[32m[scriptdeck daemon]\x1b[0m Running on port ${activePort} (uptime: ${Math.floor(health.uptime || 0)}s)`);
    } else {
      console.log('\x1b[33m[scriptdeck daemon]\x1b[0m Inactive (will auto-start on next command)');
    }
  } else if (sub === 'start') {
    await client.ensureDaemonRunning(false);
  } else if (sub === 'stop') {
    try {
      await client.stopDaemon();
      console.log(`\x1b[32m[scriptdeck daemon]\x1b[0m Daemon stopped.`);
    } catch {
      console.log('Daemon was not running.');
    }
  } else {
    console.log('Unknown daemon command. Usage: scriptdeck daemon [status|start|stop]');
  }
}

function streamLogs(client, scriptName, noColor = false, project = null) {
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
        const parsed = JSON.parse(msg.toString());
        const matchProject = !project || !parsed.project || parsed.project === project;
        if (parsed.type === 'log' && parsed.scriptName === scriptName && matchProject) {
          let text = parsed.entry?.text || '';
          if (noColor) {
            text = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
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

function attachLogStream(client, scriptName, isJson = false, project = null) {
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
        const parsed = JSON.parse(msg.toString());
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

async function attachInteractivePty(client, scriptName, project = null) {
  let isPty = false;
  // 1. Fetch script info and only print existing scrollback buffer if NOT a running PTY session
  try {
    const res = await client.getLogs(scriptName, project);
    isPty = Boolean(res.isPty);
    const isRunning = res.status === 'running' || res.status === 'needs_interaction';

    // In a running PTY session, ConPTY paints the active screen upon initial resize;
    // dumping thousands of past redraw lines into the terminal would garble the TUI layout.
    if ((!isPty || !isRunning) && res.logs && res.logs.length > 0) {
      const existing = res.logs.map(l => l.text).join('');
      if (existing) {
        process.stdout.write(existing);
      }
    }
  } catch {}

  return new Promise((resolve) => {
    const port = getClientPort(client);
    const wsUrl = getWsStreamUrl(port);
    const ws = new WebSocket(wsUrl);

    let isDetaching = false;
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
        ws.send(JSON.stringify({
          type: 'pty_resize',
          scriptName,
          project,
          cols: process.stdout.columns || 120,
          rows: process.stdout.rows || 30
        }));
      }
    });

    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(msg.toString());
        const matchProject = !project || !parsed.project || parsed.project === project;
        if (!matchProject || parsed.scriptName !== scriptName) return;

        if (parsed.type === 'pty_data') {
          hasReceivedPtyData = true;
          process.stdout.write(parsed.data || '');
        } else if (parsed.type === 'log' && !isPty && !hasReceivedPtyData) {
          process.stdout.write(parsed.entry?.text || '');
        } else if (parsed.type === 'status') {
          if (parsed.statusInfo?.status === 'success' || parsed.statusInfo?.status === 'failed' || parsed.statusInfo?.status === 'stopped') {
            cleanup();
          }
        }
      } catch {}
    });

    const onData = (chunk) => {
      const str = chunk.toString();
      // Check for Ctrl+P (0x10), Ctrl+Q (0x11)
      if (chunk.length === 1 && chunk[0] === 16) { // Ctrl+P
        lastCharWasCtrlP = true;
        return;
      }
      if (lastCharWasCtrlP && chunk.length === 1 && chunk[0] === 17) { // Ctrl+Q
        console.log('\n\x1b[36m[scriptdeck]\x1b[0m Detached from session.');
        process.stdin.removeListener('data', onData);
        cleanup();
        return;
      }
      lastCharWasCtrlP = false;

      // Forward input to daemon
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'pty_input',
          scriptName,
          project,
          data: str
        }));
      }
    };

    process.stdin.on('data', onData);

    // Terminal resize event
    if (process.stdout.on) {
      process.stdout.on('resize', () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'pty_resize',
            scriptName,
            project,
            cols: process.stdout.columns || 80,
            rows: process.stdout.rows || 24
          }));
        }
      });
    }
  });
}
