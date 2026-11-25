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
