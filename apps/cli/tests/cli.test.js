import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { formatTimeAgo, formatDuration, formatStatus, buildTable, formatPsTable, formatLsTable } from '../src/formatter.js';
import { runCli } from '../src/cli.js';

test('formatter: formatTimeAgo and formatDuration', () => {
  assert.strictEqual(formatTimeAgo(null), '-');
  assert.strictEqual(formatTimeAgo(Date.now() - 2000), 'just now');
  assert.strictEqual(formatTimeAgo(Date.now() - 30000), '30s ago');
  assert.strictEqual(formatTimeAgo(Date.now() - 120000), '2m ago');

  assert.strictEqual(formatDuration(null), '-');
  assert.strictEqual(formatDuration(4200), '4.2s');
  assert.strictEqual(formatDuration(75000), '1m 15s');
});

test('formatter: formatPsTable produces expected ASCII columns', () => {
  const scripts = [
    {
      name: 'dev',
      status: 'running',
      pid: 1234,
      startedAt: Date.now() - 5000,
      endedAt: null,
      durationMs: null
    },
    {
      name: 'test',
      status: 'finished',
      exitCode: 0,
      pid: null,
      startedAt: Date.now() - 20000,
      endedAt: Date.now() - 10000,
      durationMs: 10000
    }
  ];

  const table = formatPsTable(scripts, false, true);
  assert.ok(table.includes('SCRIPT'));
  assert.ok(table.includes('STATUS'));
  assert.ok(table.includes('PID'));
  assert.ok(table.includes('dev'));
  assert.ok(table.includes('running'));
  assert.ok(table.includes('1234'));
  assert.ok(table.includes('test'));
  assert.ok(table.includes('finished (0)'));
});

test('formatter: formatLsTable formats discovered scripts', () => {
  const scripts = [
    { name: 'build', runner: 'pnpm', source: 'package.json', command: 'pnpm run build' },
    { name: 'run', runner: 'cargo', source: 'Cargo.toml', command: 'cargo run' }
  ];

  const table = formatLsTable(scripts);
  assert.ok(table.includes('SCRIPT'));
  assert.ok(table.includes('RUNNER'));
  assert.ok(table.includes('SOURCE'));
  assert.ok(table.includes('COMMAND'));
  assert.ok(table.includes('build'));
  assert.ok(table.includes('cargo'));
});

test('cli: runCli handles ls and ps with mock client', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg) => { capturedLog += msg + '\n'; };

  const mockClient = {
    getScripts: async () => ({
      scripts: [
        { name: 'dev', runner: 'pnpm', source: 'package.json', command: 'pnpm run dev', status: 'running', pid: 999 }
      ]
    }),
    runScript: async (name, opts) => ({ status: 'running', pid: 1001 }),
    checkHealth: async () => ({ status: 'ok', uptime: 42 }),
    getProjects: async () => ({ projects: [] })
  };

  try {
    // 1. ls --json
    await runCli(['ls', '--json'], mockClient);
    assert.ok(capturedLog.includes('"name": "dev"'));

    capturedLog = '';
    // 2. ps --json
    await runCli(['ps', '--json'], mockClient);
    assert.ok(capturedLog.includes('"pid": 999'));

    capturedLog = '';
    // 3. daemon status
    await runCli(['daemon', 'status'], mockClient);
    assert.ok(capturedLog.includes('Running on port'));

    capturedLog = '';
    // 4. detached run
    await runCli(['run', '-d', 'dev', '--port', '3000'], mockClient);
    assert.ok(capturedLog.includes("Started 'dev' in background"));

    capturedLog = '';
    // 5. mcp --help
    await runCli(['mcp', '--help'], mockClient);
    assert.ok(capturedLog.includes('Start the Model Context Protocol (MCP)'));

    capturedLog = '';
    // 6. ps -a --json with { label, dir } project records and getPs
    const multiClient = {
      ...mockClient,
      getProjects: async () => ({
        projects: [{ label: 'my-proj', dir: 'e:/projects/my-proj', hasPackageJson: true }]
      }),
      getPs: async () => ({
        scripts: [{ name: 'dev', status: 'running', pid: 4444, dir: 'e:/projects/my-proj' }]
      })
    };
    await runCli(['ps', '-a', '--json'], multiClient);
    assert.ok(capturedLog.includes('"pid": 4444'));
  } finally {
    console.log = originalLog;
  }
});

test('cli: rules subcommand manages project and global rules with JSON, dry-run, and cleanup', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-rules-'));
  const homeDir = path.join(tmpRoot, 'home');
  const repoDir = path.join(tmpRoot, 'repo');
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });

  const runtimeOpts = { homeDir, platform: 'linux', appDataDir: '', cwd: repoDir };
  const dummyClient = {};

  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg) => { capturedLog += msg + '\n'; };

  try {
    // 1. rules --help
    await runCli(['rules', '--help'], dummyClient, runtimeOpts);
    assert.ok(capturedLog.includes('Usage: scriptdeck rules'));

    // 2. project enable (default -> AGENTS.md)
    capturedLog = '';
    await runCli(['rules', 'enable', '--json'], dummyClient, runtimeOpts);
    const enableProj = JSON.parse(capturedLog);
    assert.strictEqual(enableProj.scope, 'project');
    assert.strictEqual(enableProj.results[0].label, 'AGENTS.md');
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), true);

    // 3. project status using --project flag before --json (ensuring --project does not swallow --json)
    capturedLog = '';
    await runCli(['rules', 'status', '--project', '--json'], dummyClient, runtimeOpts);
    const projStatus = JSON.parse(capturedLog);
    assert.strictEqual(projStatus.scope, 'project');
    assert.strictEqual(projStatus.targets[0].status, 'installed');

    // 4. global enable --global --json persists preference and updates ~/.gemini/GEMINI.md
    capturedLog = '';
    await runCli(['rules', 'enable', '--global', '--json'], dummyClient, runtimeOpts);
    const enableGlobal = JSON.parse(capturedLog);
    assert.strictEqual(enableGlobal.scope, 'global');
    assert.strictEqual(enableGlobal.globalRulesEnabled, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.scriptdeck', 'config.json')), true);

    // 5. combined status --json reports both global and project
    capturedLog = '';
    await runCli(['rules', '--json'], dummyClient, runtimeOpts);
    const combinedStatus = JSON.parse(capturedLog);
    assert.strictEqual(combinedStatus.global.globalRulesEnabled, true);
    assert.strictEqual(combinedStatus.project.targets[0].status, 'installed');

    // 6. project disable via 'remove' alias deletes empty AGENTS.md
    capturedLog = '';
    await runCli(['rules', 'remove', '--project', repoDir], dummyClient, runtimeOpts);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), false);
    assert.ok(capturedLog.includes('deleted'));

    // 7. global disable --dry-run does not mutate disk
    capturedLog = '';
    await runCli(['rules', 'disable', '-g', '--dry-run', '--json'], dummyClient, runtimeOpts);
    const dryDisable = JSON.parse(capturedLog);
    assert.strictEqual(dryDisable.dryRun, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);

    // 8. global disable removes GEMINI.md and saves globalRulesEnabled=false
    capturedLog = '';
    await runCli(['rules', 'disable', '-g', '--json'], dummyClient, runtimeOpts);
    const realDisable = JSON.parse(capturedLog);
    assert.strictEqual(realDisable.globalRulesEnabled, false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);

    // 9. conflicting --global and --project rejects cleanly
    await assert.rejects(
      () => runCli(['rules', 'status', '--global', '--project'], dummyClient, runtimeOpts),
      /Cannot combine --global and --project/
    );
  } finally {
    console.log = originalLog;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('cli: --version resolves dynamically, interactive commands show cached update notice, and --json suppresses notices', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-upd-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedDir = path.join(scriptdeckHome, 'versions', '2.4.0');
  fs.mkdirSync(path.join(scriptdeckHome, 'state'), { recursive: true });
  fs.mkdirSync(stagedDir, { recursive: true });
  fs.writeFileSync(path.join(stagedDir, 'runtime-manifest.json'), JSON.stringify({ version: '2.4.0' }), 'utf8');
  fs.writeFileSync(path.join(scriptdeckHome, 'state', 'update-check.json'), JSON.stringify({
    checkedAt: Date.now(),
    latestVersion: '2.5.0',
    notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v2.5.0'
  }), 'utf8');

  let capturedLog = '';
  let capturedErr = '';
  const originalLog = console.log;
  console.log = (msg) => { capturedLog += msg + '\n'; };

  const fakeClient = {
    port: 54321,
    getScripts: async () => ({ scripts: [{ name: 'dev', runner: 'pnpm', source: 'package.json', command: 'pnpm run dev' }] }),
    checkHealth: async () => null
  };
  const stderrStream = { write: (s) => { capturedErr += s; } };
  const runtimeOpts = {
    homeDir,
    scriptdeckHome,
    fromDir: stagedDir,
    ignoreEnv: true,
    stderr: stderrStream
  };

  try {
    await runCli(['--version'], fakeClient, runtimeOpts);
    assert.strictEqual(capturedLog.trim(), 'scriptdeck v2.4.0');
    assert.strictEqual(capturedErr, '');

    // Interactive `ls` prints stderr update notice without polluting stdout
    capturedLog = '';
    capturedErr = '';
    await runCli(['ls'], fakeClient, runtimeOpts);
    assert.ok(capturedLog.includes('dev'));
    assert.ok(capturedErr.includes('2.5.0'));
    assert.ok(capturedErr.includes('scriptdeck update'));

    // `ls --json` MUST suppress update notice completely
    capturedLog = '';
    capturedErr = '';
    await runCli(['ls', '--json'], fakeClient, runtimeOpts);
    assert.doesNotThrow(() => JSON.parse(capturedLog));
    assert.strictEqual(capturedErr, '');

    // `update --check` reports available version cleanly
    capturedLog = '';
    await runCli(['update', '--check', '--json'], fakeClient, {
      ...runtimeOpts,
      updater: {
        checkForUpdates: async () => ({
          currentVersion: '2.4.0',
          latestVersion: '2.5.0',
          updateAvailable: true,
          installMode: 'staged'
        }),
        getCachedUpdateStatus: () => ({ updateAvailable: false }),
        formatCliUpdateNotice: () => null
      }
    });
    const checkJson = JSON.parse(capturedLog);
    assert.strictEqual(checkJson.updateAvailable, true);
    assert.strictEqual(checkJson.latestVersion, '2.5.0');

    // `update` passes running daemon PID/port when daemon is healthy
    capturedLog = '';
    let receivedApplyOpts = null;
    await runCli(['update'], {
      port: 55111,
      checkHealth: async () => ({ status: 'ok', port: 55111, pid: 7788 })
    }, {
      ...runtimeOpts,
      updater: {
        applyUpdate: async (opts) => {
          receivedApplyOpts = opts;
          return { ok: true, currentVersion: '2.4.0', targetVersion: '2.5.0', restarting: true };
        }
      }
    });
    assert.strictEqual(receivedApplyOpts.viaDaemon, true);
    assert.strictEqual(receivedApplyOpts.daemonPort, 55111);
    assert.strictEqual(receivedApplyOpts.daemonPid, 7788);
    assert.ok(capturedLog.includes('Updated ScriptDeck from v2.4.0 to v2.5.0'));
  } finally {
    console.log = originalLog;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('cli: uninstall subcommand cleans staged runtime and passes --purge', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg) => { capturedLog += msg + '\n'; };

  let calledWith = null;
  let stoppedDaemon = false;
  try {
    await runCli(['uninstall', '--purge', '--json'], {
      checkHealth: async () => ({ status: 'ok' }),
      stopDaemon: async () => { stoppedDaemon = true; }
    }, {
      uninstallMod: {
        uninstallScriptDeck: async (opts) => {
          calledWith = opts;
          await opts.stopDaemonFn();
          return { ok: true, purge: opts.purge, removed: ['/fake/.scriptdeck'] };
        }
      }
    });
    assert.strictEqual(calledWith.purge, true);
    assert.strictEqual(stoppedDaemon, true);
    const out = JSON.parse(capturedLog);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.purge, true);
  } finally {
    console.log = originalLog;
  }
});

test('cli: run handles alreadyRunning detached and attached reattach with log tail', async () => {
  const { WebSocketServer } = await import('ws');
  const http = await import('node:http');

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ server, path: '/api/stream' });
  wss.on('connection', (ws) => {
    setTimeout(() => {
      ws.send(JSON.stringify({ type: 'log', scriptName: 'dev', entry: { text: 'live-chunk\n' } }));
      ws.send(JSON.stringify({ type: 'status', scriptName: 'dev', statusInfo: { status: 'success' } }));
    }, 20);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  let capturedLog = '';
  let capturedStdout = '';
  const originalLog = console.log;
  const originalWrite = process.stdout.write;
  console.log = (msg) => { capturedLog += msg + '\n'; };
  process.stdout.write = (chunk) => {
    capturedStdout += typeof chunk === 'string' ? chunk : chunk.toString();
    return true;
  };

  const mockClient = {
    resolvePort: () => port,
    runScript: async () => ({ status: 'running', pid: 8888, alreadyRunning: true }),
    getLogs: async () => ({
      logs: [
        { text: 'line-1\n' },
        { text: 'line-2\n' }
      ]
    })
  };

  try {
    // 1. Detached alreadyRunning prints reattach message
    await runCli(['run', '-d', 'dev'], mockClient, { suppressUpdateNotice: true });
    assert.ok(capturedLog.includes("already running in background (PID: 8888)"));

    // 2. Detached JSON includes alreadyRunning: true
    capturedLog = '';
    await runCli(['run', '-d', '--json', 'dev'], mockClient, { suppressUpdateNotice: true });
    const jsonOut = JSON.parse(capturedLog);
    assert.strictEqual(jsonOut.alreadyRunning, true);
    assert.strictEqual(jsonOut.pid, 8888);

    // 3. Attached reattach prints notice, recent log tail, and live stream
    capturedLog = '';
    capturedStdout = '';
    await runCli(['dev'], mockClient, { suppressUpdateNotice: true });
    assert.ok(capturedLog.includes('already running (PID: 8888)'));
    assert.ok(capturedStdout.includes('line-1'));
    assert.ok(capturedStdout.includes('line-2'));
    assert.ok(capturedStdout.includes('live-chunk'));
  } finally {
    console.log = originalLog;
    process.stdout.write = originalWrite;
    wss.close();
    server.close();
  }
});

test('cli: enforce toggles hookEnforcement config and hook routes antigravity/gemini/claude payloads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-hook-'));
  const homeDir = path.join(tmpDir, 'home');
  const repoDir = path.join(tmpDir, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({
    name: 'demo',
    scripts: { dev: 'vite dev', test: 'vitest run' }
  }), 'utf8');

  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg) => { capturedLog += msg + '\n'; };

  try {
    // 1. Default status is effectiveEnabled=true (null stored)
    await runCli(['enforce', 'status', '--json'], null, { homeDir, suppressUpdateNotice: true });
    const s0 = JSON.parse(capturedLog);
    assert.strictEqual(s0.hookEnforcement, null);
    assert.strictEqual(s0.effectiveEnabled, true);

    // 2. Disable enforcement
    capturedLog = '';
    await runCli(['enforce', 'disable', '--json'], null, { homeDir, suppressUpdateNotice: true });
    const s1 = JSON.parse(capturedLog);
    assert.strictEqual(s1.hookEnforcement, false);
    assert.strictEqual(s1.effectiveEnabled, false);

    // 3. Hook allows while disabled
    let hookOut = '';
    await runCli(['hook', 'antigravity'], null, {
      homeDir,
      env: {},
      suppressUpdateNotice: true,
      readStdin: () => JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'pnpm dev', IsDaemon: true } }, cwd: repoDir }),
      writeStdout: (s) => { hookOut += s; }
    });
    assert.deepStrictEqual(JSON.parse(hookOut), { decision: 'allow' });

    // 4. Re-enable and deny via --client claude
    capturedLog = '';
    await runCli(['enforce', 'enable', '--json'], null, { homeDir, suppressUpdateNotice: true });
    assert.strictEqual(JSON.parse(capturedLog).effectiveEnabled, true);

    hookOut = '';
    await runCli(['hook', '--client', 'claude'], null, {
      homeDir,
      env: {},
      suppressUpdateNotice: true,
      readStdin: () => JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'pnpm test' }, cwd: repoDir }),
      writeStdout: (s) => { hookOut += s; }
    });
    const claudeRes = JSON.parse(hookOut);
    assert.strictEqual(claudeRes.hookSpecificOutput.permissionDecision, 'deny');
    assert.ok(claudeRes.hookSpecificOutput.permissionDecisionReason.includes('"test"'));
  } finally {
    console.log = originalLog;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
