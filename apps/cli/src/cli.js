import { WebSocket } from 'ws';
import { DaemonClient } from './daemon-client.js';
import { formatLsTable, formatPsTable } from './formatter.js';
import { getWsStreamUrl } from '@scriptdeck/shared';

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
  'help', '--help', '-h',
  '--version', '-v'
]);

export async function runCli(argv = process.argv.slice(2), clientOverride = null) {
  const client = clientOverride || new DaemonClient();

  if (argv.length === 0 || argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') {
    printHelp();
    return;
  }

  if (argv[0] === '--version' || argv[0] === '-v') {
    console.log('scriptdeck v1.0.0');
    return;
  }

  const firstArg = argv[0];

  // 1. Check if first arg is a known subcommand or an implicit script run
  if (!RESERVED_COMMANDS.has(firstArg)) {
    // Treat as implicit `scriptdeck run <script> [args...]`
    await handleRun(client, argv, false);
    return;
  }

  switch (firstArg) {
    case 'ls':
    case 'list':
      await handleLs(client, argv.slice(1));
      break;
    case 'ps':
      await handlePs(client, argv.slice(1));
      break;
    case 'run':
      await handleRun(client, argv.slice(1), true);
      break;
    case 'logs':
      await handleLogs(client, argv.slice(1));
      break;
    case 'stop':
      await handleStop(client, argv.slice(1));
      break;
    case 'attach':
      await handleAttach(client, argv.slice(1));
      break;
    case 'exec':
      await handleExec(client, argv.slice(1));
      break;
    case 'send':
      await handleSend(client, argv.slice(1));
      break;
    case 'daemon':
      await handleDaemon(client, argv.slice(1));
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

Flags:
  --json                   Output machine-readable JSON (agent friendly)
  --no-color               Strip ANSI escape codes from output
  -d, --detach             Run script in the background daemon and exit immediately
`);
}

async function handleLs(client, args) {
  const isJson = args.includes('--json');
  const res = await client.getScripts();
  const scripts = res.scripts || [];

  if (isJson) {
    console.log(JSON.stringify(scripts, null, 2));
    return;
  }

  console.log(formatLsTable(scripts));
}

async function handlePs(client, args) {
  const isJson = args.includes('--json');
  const isAll = args.includes('-a') || args.includes('--all');
  const noColor = args.includes('--no-color');

  let scripts = [];

  if (isAll) {
    // Fetch all known projects from daemon
    try {
      const projRes = await client.getProjects();
      const projects = projRes.projects || [];
      const scriptPromises = projects.map(async (p) => {
        try {
          const res = await client.getScripts(p.id || p.path);
          return (res.scripts || []).map(s => ({ ...s, dir: p.path || p.id }));
        } catch {
          return [];
        }
      });
      const results = await Promise.all(scriptPromises);
      scripts = results.flat();
    } catch {
      const res = await client.getScripts();
      scripts = (res.scripts || []).map(s => ({ ...s, dir: res.dir || process.cwd() }));
    }
  } else {
    const res = await client.getScripts();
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

async function handleRun(client, args, explicitRun = false) {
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

  const res = await client.runScript(scriptName, runPayload);

  if (isDetached) {
    if (isJson) {
      console.log(JSON.stringify({ script: scriptName, status: res.status, pid: res.pid, detached: true }));
    } else {
      console.log(`\x1b[32m[scriptdeck]\x1b[0m Started '${scriptName}' in background (PID: ${res.pid || '-'})`);
    }
    return;
  }

  // Foreground attached mode: follow logs until process exit
  await attachLogStream(client, scriptName, isJson);
}

async function handleLogs(client, args) {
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

  const res = await client.getLogs(scriptName);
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
    await streamLogs(client, scriptName, noColor);
  }
}

async function handleStop(client, args) {
  const force = args.includes('-f') || args.includes('--force');
  const scriptName = args.find(a => !a.startsWith('-'));

  if (!scriptName) {
    console.error('Error: Script name required for stop.');
    process.exit(1);
  }

  await client.stopScript(scriptName);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Stopped '${scriptName}'`);
}

async function handleAttach(client, args) {
  const scriptName = args.find(a => !a.startsWith('-'));
  if (!scriptName) {
    console.error('Error: Script name required to attach.');
    process.exit(1);
  }

  console.log(`\x1b[36m[scriptdeck]\x1b[0m Attaching to '${scriptName}' (Press Ctrl+P, Ctrl+Q to detach)...`);
  await attachInteractivePty(client, scriptName);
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

async function handleSend(client, args) {
  const scriptName = args[0];
  const input = args[1];

  if (!scriptName || input === undefined) {
    console.error('Usage: scriptdeck send <script> "<input>"');
    process.exit(1);
  }

  await client.sendInput(scriptName, input);
  console.log(`\x1b[32m[scriptdeck]\x1b[0m Input sent to '${scriptName}'`);
}

async function handleDaemon(client, args) {
  const sub = args[0] || 'status';
  if (sub === 'status') {
    const health = await client.checkHealth();
    if (health) {
      console.log(`\x1b[32m[scriptdeck daemon]\x1b[0m Running on port ${client.port} (uptime: ${Math.floor(health.uptime || 0)}s)`);
    } else {
      console.log('\x1b[33m[scriptdeck daemon]\x1b[0m Inactive (will auto-start on next command)');
    }
  } else if (sub === 'start') {
    await client.ensureDaemonRunning(false);
  } else if (sub === 'stop') {
    try {
      await client.stopDaemon();
      console.log('\x1b[32m[scriptdeck daemon]\x1b[0m Daemon stopped.');
    } catch {
      console.log('Daemon was not running.');
    }
  } else {
    console.log('Unknown daemon command. Usage: scriptdeck daemon [status|start|stop]');
  }
}

function streamLogs(client, scriptName, noColor = false) {
  return new Promise((resolve) => {
    const wsUrl = getWsStreamUrl(client.port);
    const ws = new WebSocket(wsUrl);

    ws.on('open', () => {});
    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(msg.toString());
        if (parsed.type === 'log' && parsed.scriptName === scriptName) {
          let text = parsed.entry?.text || '';
          if (noColor) {
            text = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
          }
          process.stdout.write(text);
        }
      } catch {}
    });

    process.on('SIGINT', () => {
      ws.close();
      resolve();
    });
  });
}

function attachLogStream(client, scriptName, isJson = false) {
  return new Promise((resolve) => {
    const wsUrl = getWsStreamUrl(client.port);
    const ws = new WebSocket(wsUrl);

    ws.on('open', () => {});
    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(msg.toString());
        if (parsed.type === 'log' && parsed.scriptName === scriptName) {
          process.stdout.write(parsed.entry?.text || '');
        } else if (parsed.type === 'status' && parsed.scriptName === scriptName) {
          const status = parsed.statusInfo?.status;
          if (status === 'success' || status === 'failed' || status === 'stopped') {
            ws.close();
            resolve();
          }
        }
      } catch {}
    });

    process.on('SIGINT', () => {
      ws.close();
      resolve();
    });
  });
}

function attachInteractivePty(client, scriptName) {
  return new Promise((resolve) => {
    const wsUrl = getWsStreamUrl(client.port);
    const ws = new WebSocket(wsUrl);

    let isDetaching = false;
    let lastCharWasCtrlP = false;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
    }

    const cleanup = () => {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      }
      ws.close();
      resolve();
    };

    ws.on('open', () => {
      // Send initial resize
      if (process.stdout.isTTY) {
        ws.send(JSON.stringify({
          type: 'pty_resize',
          scriptName,
          cols: process.stdout.columns || 80,
          rows: process.stdout.rows || 24
        }));
      }
    });

    ws.on('message', (msg) => {
      try {
        const parsed = JSON.parse(msg.toString());
        if (parsed.type === 'pty_data' && parsed.scriptName === scriptName) {
          process.stdout.write(parsed.data || '');
        } else if (parsed.type === 'status' && parsed.scriptName === scriptName) {
          if (parsed.statusInfo?.status === 'success' || parsed.statusInfo?.status === 'failed') {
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
            cols: process.stdout.columns || 80,
            rows: process.stdout.rows || 24
          }));
        }
      });
    }
  });
}
