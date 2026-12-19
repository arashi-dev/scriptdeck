import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { formatTimeAgo, formatDuration, formatPsTable, formatLsTable } from '../src/formatter.ts';
import { resolveRootScriptPath, runCli, type CliClientLike, type CoreUpdaterModule } from '../src/cli.ts';
import type { RunTuiOptions } from '../src/tui.ts';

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

test('formatter: formatLsTable formats discovered scripts including ALLOWED column', () => {
  const scripts = [
    { name: 'build', runner: 'pnpm', source: 'package.json', command: 'pnpm run build', allowed: true, allowedSource: 'explicit' },
    { name: 'run', runner: 'cargo', source: 'Cargo.toml', command: 'cargo run', allowed: false, allowedSource: 'default' }
  ];

  const table = formatLsTable(scripts);
  assert.ok(table.includes('SCRIPT'));
  assert.ok(table.includes('RUNNER'));
  assert.ok(table.includes('ALLOWED'));
  assert.ok(table.includes('SOURCE'));
  assert.ok(table.includes('COMMAND'));
  assert.ok(table.includes('build'));
  assert.ok(table.includes('yes'));
  assert.ok(table.includes('no (default)'));
  assert.ok(table.includes('cargo'));
});

test('cli: runCli handles ls and ps with mock client', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  const mockClient: CliClientLike = {
    getScripts: async () => ({
      scripts: [
        { name: 'dev', runner: 'pnpm', source: 'package.json', command: 'pnpm run dev', status: 'running', pid: 999 }
      ]
    }),
    runScript: async () => ({ status: 'running', pid: 1001 }),
    stopScript: async () => ({}),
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
    const multiClient: CliClientLike = {
      ...mockClient,
      getProjects: async () => ({
        projects: [{ label: 'my-proj', dir: 'e:/projects/my-proj' }]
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

test('cli: rules subcommand manages global rules with JSON, dry-run, and cleanup', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-rules-'));
  const homeDir = path.join(tmpRoot, 'home');
  const repoDir = path.join(tmpRoot, 'repo');
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  fs.writeFileSync(path.join(homeDir, '.gemini', 'settings.json'), '{}', 'utf8');
  fs.mkdirSync(repoDir, { recursive: true });

  const runtimeOpts = { homeDir, platform: 'linux', appDataDir: '', cwd: repoDir };
  const dummyClient = {} as CliClientLike;

  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  try {
    // 1. rules --help
    await runCli(['rules', '--help'], dummyClient, runtimeOpts);
    assert.ok(capturedLog.includes('Usage: scriptdeck rules'));

    // 2. enable updates ~/.gemini/GEMINI.md and ~/.scriptdeck/config.yaml without touching repo
    capturedLog = '';
    await runCli(['rules', 'enable', '--json'], dummyClient, runtimeOpts);
    const enableGlobal = JSON.parse(capturedLog) as { scope: string; globalRulesEnabled: boolean };
    assert.strictEqual(enableGlobal.scope, 'global');
    assert.strictEqual(enableGlobal.globalRulesEnabled, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.scriptdeck', 'config.yaml')), true);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), false);

    // 3. status --json reports installed
    capturedLog = '';
    await runCli(['rules', 'status', '--json'], dummyClient, runtimeOpts);
    const globalStatus = JSON.parse(capturedLog) as {
      globalRulesEnabled: boolean;
      targets: Array<{ id: string; status: string }>;
    };
    assert.strictEqual(globalStatus.globalRulesEnabled, true);
    assert.strictEqual(globalStatus.targets.find((t) => t.id === 'gemini')?.status, 'installed');

    // 4. disable --dry-run does not mutate disk
    capturedLog = '';
    await runCli(['rules', 'disable', '--dry-run', '--json'], dummyClient, runtimeOpts);
    const dryDisable = JSON.parse(capturedLog) as { dryRun: boolean };
    assert.strictEqual(dryDisable.dryRun, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);

    // 5. disable removes GEMINI.md and saves globalRulesEnabled=false
    capturedLog = '';
    await runCli(['rules', 'disable', '--json'], dummyClient, runtimeOpts);
    const realDisable = JSON.parse(capturedLog) as { globalRulesEnabled: boolean };
    assert.strictEqual(realDisable.globalRulesEnabled, false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);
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
  fs.writeFileSync(
    path.join(scriptdeckHome, 'state', 'update-check.json'),
    JSON.stringify({
      checkedAt: Date.now(),
      latestVersion: '2.5.0',
      notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v2.5.0'
    }),
    'utf8'
  );

  let capturedLog = '';
  let capturedErr = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  const fakeClient: CliClientLike = {
    port: 54321,
    getScripts: async () => ({ scripts: [{ name: 'dev', runner: 'pnpm', source: 'package.json', command: 'pnpm run dev' }] }),
    runScript: async () => ({}),
    stopScript: async () => ({}),
    checkHealth: async () => null
  };
  const stderrStream = {
    write: (s: string) => {
      capturedErr += s;
    }
  };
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
    const checkJson = JSON.parse(capturedLog) as { updateAvailable: boolean; latestVersion: string };
    assert.strictEqual(checkJson.updateAvailable, true);
    assert.strictEqual(checkJson.latestVersion, '2.5.0');

    // `update` passes running daemon PID/port when daemon is healthy
    capturedLog = '';
    let receivedApplyOpts: Record<string, unknown> | null = null;
    await runCli(
      ['update'],
      {
        ...fakeClient,
        port: 55111,
        checkHealth: async () => ({ status: 'ok', pid: 7788 })
      },
      {
        ...runtimeOpts,
        healthWaitTimeoutMs: 50,
        healthPollIntervalMs: 10,
        updater: {
          applyUpdate: async (opts) => {
            receivedApplyOpts = opts;
            return { ok: true, currentVersion: '2.4.0', targetVersion: '2.5.0', restarting: true };
          }
        }
      }
    );
    const applyOpts = receivedApplyOpts as Record<string, unknown> | null;
    assert.strictEqual(applyOpts?.viaDaemon, true);
    assert.strictEqual(applyOpts?.daemonPort, 55111);
    assert.strictEqual(applyOpts?.daemonPid, 7788);
    assert.ok(capturedLog.includes('Updated ScriptDeck from v2.4.0 to v2.5.0'));
  } finally {
    console.log = originalLog;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('cli: uninstall subcommand cleans staged runtime and passes --purge', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  let calledWith: Record<string, unknown> | null = null;
  let stoppedDaemon = false;
  try {
    await runCli(
      ['uninstall', '--purge', '--json'],
      {
        getScripts: async () => ({}),
        runScript: async () => ({}),
        stopScript: async () => ({}),
        checkHealth: async () => ({ status: 'ok' }),
        stopDaemon: async () => {
          stoppedDaemon = true;
        }
      },
      {
        uninstallMod: {
          uninstallScriptDeck: async (opts) => {
            calledWith = opts;
            const stopFn = opts.stopDaemonFn as () => Promise<void>;
            await stopFn();
            return { ok: true, purge: opts.purge, removed: ['/fake/.scriptdeck'] };
          }
        }
      }
    );
    const captured = calledWith as Record<string, unknown> | null;
    assert.strictEqual(captured?.purge, true);
    assert.strictEqual(stoppedDaemon, true);
    const out = JSON.parse(capturedLog) as { ok: boolean; purge: boolean };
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

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  let capturedLog = '';
  let capturedStdout = '';
  const originalLog = console.log;
  const originalWrite = process.stdout.write.bind(process.stdout);
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };
  process.stdout.write = ((chunk: string | Uint8Array) => {
    capturedStdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stdout.write;

  const mockClient: CliClientLike = {
    resolvePort: () => port,
    runScript: async () => ({ status: 'running', pid: 8888, alreadyRunning: true }),
    stopScript: async () => ({}),
    getScripts: async () => ({}),
    getLogs: async () => ({
      logs: [{ text: 'line-1\n' }, { text: 'line-2\n' }]
    })
  };

  try {
    // 1. Detached alreadyRunning prints reattach message
    await runCli(['run', '-d', 'dev'], mockClient, { suppressUpdateNotice: true });
    assert.ok(capturedLog.includes('already running in background (PID: 8888)'));

    // 2. Detached JSON includes alreadyRunning: true
    capturedLog = '';
    await runCli(['run', '-d', '--json', 'dev'], mockClient, { suppressUpdateNotice: true });
    const jsonOut = JSON.parse(capturedLog) as { alreadyRunning: boolean; pid: number };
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

test('cli: bare scriptdeck launches TUI in TTY, prints help in non-TTY, and allow/disallow/config gate run', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-policy-'));
  const homeDir = path.join(tmpDir, 'home');
  const repoDir = path.join(tmpDir, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify({
      name: 'demo',
      scripts: { dev: 'vite dev', deploy: 'node deploy.js' }
    }),
    'utf8'
  );

  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  let tuiCalledWith: RunTuiOptions | null = null;
  const fakeClient: CliClientLike = {
    getScripts: async () => ({}),
    stopScript: async () => ({}),
    runScript: async () => ({ status: 'running', pid: 42 })
  };

  try {
    // 1. Bare command in TTY invokes tuiRunner
    await runCli([], fakeClient, {
      homeDir,
      cwd: repoDir,
      isTTY: true,
      suppressUpdateNotice: true,
      tuiRunner: async (_c, opts) => {
        tuiCalledWith = opts;
      }
    });
    assert.strictEqual((tuiCalledWith as RunTuiOptions | null)?.project, repoDir);

    // 2. Bare command in non-TTY falls back to help
    capturedLog = '';
    await runCli([], fakeClient, {
      homeDir,
      cwd: repoDir,
      isTTY: false,
      suppressUpdateNotice: true
    });
    assert.ok(capturedLog.includes('Usage: scriptdeck'));

    // 3. disallow blocks `scriptdeck run deploy` and `scriptdeck deploy`
    capturedLog = '';
    await runCli(['disallow', 'deploy', '--json'], fakeClient, {
      homeDir,
      cwd: repoDir,
      directDiskConfig: true,
      suppressUpdateNotice: true
    });
    const disallowJson = JSON.parse(capturedLog) as { allowed: boolean };
    assert.strictEqual(disallowJson.allowed, false);
    assert.ok(fs.existsSync(path.join(repoDir, '.scriptdeck.yaml')));

    await assert.rejects(
      () => runCli(['run', 'deploy'], fakeClient, { homeDir, cwd: repoDir, suppressUpdateNotice: true }),
      /not allowed/
    );
    await assert.rejects(
      () => runCli(['deploy'], fakeClient, { homeDir, cwd: repoDir, suppressUpdateNotice: true }),
      /not allowed/
    );

    // 4. allow re-enables and config set/show/sync-schema work cleanly
    capturedLog = '';
    await runCli(['allow', 'deploy', '--json'], fakeClient, {
      homeDir,
      cwd: repoDir,
      directDiskConfig: true,
      suppressUpdateNotice: true
    });
    assert.strictEqual((JSON.parse(capturedLog) as { allowed: boolean }).allowed, true);

    capturedLog = '';
    await runCli(['config', 'set', 'defaults.timeout_seconds', '90', '--json'], fakeClient, {
      homeDir,
      cwd: repoDir,
      suppressUpdateNotice: true
    });
    assert.strictEqual((JSON.parse(capturedLog) as { defaults: { timeout_seconds: number } }).defaults.timeout_seconds, 90);

    capturedLog = '';
    await runCli(['config', 'sync-schema', '--json'], fakeClient, {
      homeDir,
      cwd: repoDir,
      suppressUpdateNotice: true
    });
    const synced = JSON.parse(capturedLog) as { ok: boolean; projectSynced: string };
    assert.strictEqual(synced.ok, true);
    assert.ok(synced.projectSynced.endsWith('.scriptdeck.yaml'));
  } finally {
    console.log = originalLog;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cli: two-phase update prompts for active scripts/rules, supports cancel, non-TTY guard, -f, and health verification', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  try {
    let cancelCalled = false;
    let commitCalled = false;
    let confirmPromptText = '';

    const mockUpdater: CoreUpdaterModule = {
      prepareUpdate: async () => ({
        ok: true,
        alreadyUpToDate: false,
        currentVersion: '1.0.0',
        targetVersion: '1.1.0',
        stagingDir: '/tmp/staging',
        syncPlan: {
          configMigrated: false,
          rulesChanges: [{ id: 'antigravity', label: 'Antigravity', action: 'updated' }],
          newlyDetectedClients: [{ id: 'cursor', label: 'Cursor' }]
        }
      }),
      cancelPreparedUpdate: () => {
        cancelCalled = true;
        return { ok: true, cancelled: true };
      },
      commitPreparedUpdate: async () => {
        commitCalled = true;
        return {
          ok: true,
          currentVersion: '1.0.0',
          targetVersion: '1.1.0',
          restarting: true,
          warnings: ['windsurf limit'],
          syncReport: {
            steps: ['launchers', 'rules:1'],
            newlyDetectedClients: [{ id: 'cursor', label: 'Cursor' }]
          }
        };
      }
    };

    const activeClient: CliClientLike = {
      port: 55222,
      getScripts: async () => ({}),
      runScript: async () => ({}),
      stopScript: async () => ({}),
      checkHealth: async () => ({ status: 'ok', pid: 4321, version: '1.0.0', activeScriptCount: 1 }),
      getPs: async () => ({ scripts: [{ name: 'dev', status: 'running' }] })
    };

    // 1. Interactive decline cancels cleanly
    await runCli(['update'], activeClient, {
      isTTY: true,
      suppressUpdateNotice: true,
      updater: mockUpdater,
      confirmFn: async (q) => {
        confirmPromptText = q;
        return false;
      }
    });
    assert.ok(confirmPromptText.includes('v1.1.0'));
    assert.strictEqual(cancelCalled, true);
    assert.strictEqual(commitCalled, false);
    assert.ok(capturedLog.includes('dev'));
    assert.ok(capturedLog.includes('Update cancelled'));

    // 2. Non-TTY without -f aborts cleanly before committing
    cancelCalled = false;
    await assert.rejects(
      () =>
        runCli(['update'], activeClient, {
          isTTY: false,
          suppressUpdateNotice: true,
          updater: mockUpdater
        }),
      /requires confirmation/
    );
    assert.strictEqual(cancelCalled, true);
    assert.strictEqual(commitCalled, false);

    // 3. `-f --json` bypasses confirmation, commits, and verifies restarted daemon version
    capturedLog = '';
    let healthPolls = 0;
    const upgradingClient: CliClientLike = {
      ...activeClient,
      port: 55222,
      resolvePort: () => 55222,
      checkHealth: async () => {
        healthPolls++;
        return healthPolls < 3
          ? { status: 'ok', pid: 4321, version: '1.0.0', activeScriptCount: 1 }
          : { status: 'ok', pid: 9999, version: '1.1.0', activeScriptCount: 0 };
      }
    };
    await runCli(['update', '-f', '--json'], upgradingClient, {
      isTTY: false,
      suppressUpdateNotice: true,
      healthPollIntervalMs: 5,
      healthWaitTimeoutMs: 500,
      updater: mockUpdater
    });
    assert.strictEqual(commitCalled, true);
    const jsonResult = JSON.parse(capturedLog) as {
      ok: boolean;
      restartVerified: boolean;
      warnings: string[];
    };
    assert.strictEqual(jsonResult.ok, true);
    assert.strictEqual(jsonResult.restartVerified, true);
    assert.deepStrictEqual(jsonResult.warnings, ['windsurf limit']);

    // 4. Timeout warning printed when daemon does not report targetVersion in time
    capturedLog = '';
    await runCli(
      ['update', '-f'],
      {
        ...activeClient,
        port: 55222,
        checkHealth: async () => ({ status: 'ok', pid: 4321, version: '1.0.0', activeScriptCount: 0 }),
        getPs: async () => ({ scripts: [] })
      },
      {
        isTTY: false,
        suppressUpdateNotice: true,
        healthPollIntervalMs: 5,
        healthWaitTimeoutMs: 20,
        updater: mockUpdater
      }
    );
    assert.ok(capturedLog.includes('Daemon restart could not be verified'));
    assert.ok(capturedLog.includes('Reload or restart any open AI client sessions'));
  } finally {
    console.log = originalLog;
  }
});

test('cli: setup and setup-agent route to setupAgent and support --help', async () => {
  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  const calls: Array<{ argv?: unknown; installerSource?: unknown }> = [];
  const dummyClient = {} as CliClientLike;

  try {
    await runCli(['setup', '--yes', '--agents', 'antigravity'], dummyClient, {
      suppressUpdateNotice: true,
      setupMod: {
        setupAgent: async (opts) => {
          calls.push({ argv: opts.argv, installerSource: opts.installerSource });
          return true;
        }
      }
    });
    await runCli(['setup-agent', '--no-global-rule'], dummyClient, {
      suppressUpdateNotice: true,
      setupMod: {
        setupAgent: async (opts) => {
          calls.push({ argv: opts.argv, installerSource: opts.installerSource });
          return true;
        }
      }
    });
    await runCli(['setup-agent', '--help'], dummyClient, { suppressUpdateNotice: true });

    assert.deepStrictEqual(calls, [
      { argv: ['--yes', '--agents', 'antigravity'], installerSource: 'cli' },
      { argv: ['--no-global-rule'], installerSource: 'cli' }
    ]);
    assert.ok(capturedLog.includes('Usage: scriptdeck setup'));
    assert.ok(capturedLog.includes('setup-agent'));
  } finally {
    console.log = originalLog;
  }
});

test('formatter and cli ps: render PORTS column with default truncation, --no-trunc, ps -a, and --json', async () => {
  const endpoints = [
    { ip: '0.0.0.0', port: 3000, transport: 'tcp' as const, protocol: 'http' as const, display: 'http://0.0.0.0:3000' },
    { ip: '127.0.0.1', port: 4000, transport: 'tcp' as const, protocol: 'ws' as const, display: 'ws://127.0.0.1:4000' },
    { ip: '127.0.0.1', port: 9229, transport: 'tcp' as const, protocol: null, display: '127.0.0.1:9229' }
  ];

  const scripts = [
    {
      name: 'dev',
      status: 'running',
      pid: 18420,
      startedAt: Date.now() - 5000,
      endedAt: null,
      durationMs: 5000,
      dir: '/repo/app',
      ports: endpoints
    },
    {
      name: 'build',
      status: 'finished',
      exitCode: 0,
      pid: null,
      startedAt: Date.now() - 20000,
      endedAt: Date.now() - 10000,
      durationMs: 10000,
      dir: '/repo/app',
      ports: []
    }
  ];

  const truncated = formatPsTable(scripts, false, true, { maxPortsWidth: 32 });
  assert.ok(truncated.includes('PORTS'));
  assert.ok(truncated.includes('http://0.0.0.0:3000, ws://127...'));
  assert.ok(!truncated.includes('127.0.0.1:9229'));

  const untruncated = formatPsTable(scripts, false, true, { noTrunc: true, maxPortsWidth: 32 });
  assert.ok(untruncated.includes('http://0.0.0.0:3000, ws://127.0.0.1:4000, 127.0.0.1:9229'));
  assert.ok(!untruncated.includes('...'));

  let capturedLog = '';
  const originalLog = console.log;
  console.log = (msg: unknown) => {
    capturedLog += String(msg) + '\n';
  };

  const mockClient: CliClientLike = {
    getScripts: async () => ({ dir: '/repo/app', scripts }),
    getPs: async () => ({ scripts }),
    getProjects: async () => ({ projects: [{ dir: '/repo/app', label: 'app' }] }),
    runScript: async () => ({ status: 'running', pid: 18420 }),
    stopScript: async () => ({ ok: true })
  };

  try {
    await runCli(['ps', '--no-trunc', '--no-color'], mockClient, { suppressUpdateNotice: true });
    assert.ok(capturedLog.includes('http://0.0.0.0:3000, ws://127.0.0.1:4000, 127.0.0.1:9229'));

    capturedLog = '';
    await runCli(['ps', '-a', '--json'], mockClient, { suppressUpdateNotice: true });
    const parsedJson = JSON.parse(capturedLog) as Array<{ name: string; ports?: Array<{ display: string }> }>;
    assert.strictEqual(parsedJson.find((s) => s.name === 'dev')?.ports?.length, 3);
  } finally {
    console.log = originalLog;
  }
});

test('cli: resolveRootScriptPath locates setup-agent and uninstall-plugin across staged, dist, and source layouts', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-cli-root-script-'));

  try {
    // 1. Staged release archive layout: versions/<ver>/apps/cli/dist/src/cli.js -> versions/<ver>/scripts/*.js
    const stagedRoot = path.join(tmpRoot, 'staged', 'versions', '1.4.1');
    const stagedCli = path.join(stagedRoot, 'apps', 'cli', 'dist', 'src', 'cli.js');
    const stagedSetup = path.join(stagedRoot, 'scripts', 'setup-agent.js');
    const stagedUninstall = path.join(stagedRoot, 'scripts', 'uninstall-plugin.js');
    fs.mkdirSync(path.dirname(stagedCli), { recursive: true });
    fs.mkdirSync(path.dirname(stagedSetup), { recursive: true });
    fs.writeFileSync(stagedCli, '', 'utf8');
    fs.writeFileSync(stagedSetup, '', 'utf8');
    fs.writeFileSync(stagedUninstall, '', 'utf8');

    assert.strictEqual(resolveRootScriptPath('setup-agent.js', stagedCli), stagedSetup);
    assert.strictEqual(resolveRootScriptPath('uninstall-plugin.js', stagedCli), stagedUninstall);

    // 2. Compiled monorepo layout: <repo>/dist/apps/cli/src/cli.js -> <repo>/dist/scripts/*.js
    const distRoot = path.join(tmpRoot, 'repo-dist', 'dist');
    const distCli = path.join(distRoot, 'apps', 'cli', 'src', 'cli.js');
    const distSetup = path.join(distRoot, 'scripts', 'setup-agent.js');
    const distUninstall = path.join(distRoot, 'scripts', 'uninstall-plugin.js');
    fs.mkdirSync(path.dirname(distCli), { recursive: true });
    fs.mkdirSync(path.dirname(distSetup), { recursive: true });
    fs.writeFileSync(distCli, '', 'utf8');
    fs.writeFileSync(distSetup, '', 'utf8');
    fs.writeFileSync(distUninstall, '', 'utf8');

    assert.strictEqual(resolveRootScriptPath('setup-agent.js', distCli), distSetup);
    assert.strictEqual(resolveRootScriptPath('uninstall-plugin.js', distCli), distUninstall);

    // 3. Bun TypeScript source checkout: <repo>/apps/cli/src/cli.ts -> <repo>/scripts/*.ts
    const devRoot = path.join(tmpRoot, 'repo-dev');
    const devCli = path.join(devRoot, 'apps', 'cli', 'src', 'cli.ts');
    const devSetup = path.join(devRoot, 'scripts', 'setup-agent.ts');
    const devUninstall = path.join(devRoot, 'scripts', 'uninstall-plugin.ts');
    fs.mkdirSync(path.dirname(devCli), { recursive: true });
    fs.mkdirSync(path.dirname(devSetup), { recursive: true });
    fs.writeFileSync(devCli, '', 'utf8');
    fs.writeFileSync(devSetup, '', 'utf8');
    fs.writeFileSync(devUninstall, '', 'utf8');

    assert.strictEqual(resolveRootScriptPath('setup-agent.js', devCli), devSetup);
    assert.strictEqual(resolveRootScriptPath('uninstall-plugin.js', devCli), devUninstall);

    assert.throws(
      () => resolveRootScriptPath('missing-script.js', stagedCli),
      /Could not locate script: missing-script\.js/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
