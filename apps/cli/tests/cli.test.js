import { test } from 'node:test';
import assert from 'node:assert';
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
