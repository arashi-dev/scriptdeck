import { test } from 'bun:test';
import assert from 'node:assert';
import {
  PortMonitor,
  parseWindowsNetstatOutput,
  parseWindowsCimProcessOutput,
  parsePosixPsOutput,
  parseLsofOutput,
  parseLinuxProcNetTcp,
  parseLinuxProcStat,
  collectDescendantPids,
  extractLocalLogSchemes,
  buildLocalHostSet,
  type MonitoredScriptInput
} from '../src/port-monitor.ts';
import type { ExposedEndpoint } from '@scriptdeck/shared';

test('parseWindowsNetstatOutput parses IPv4, IPv6, and localized LISTENING rows while skipping ESTABLISHED', () => {
  const sample = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       18420
  TCP    127.0.0.1:4000         0.0.0.0:0              LISTENING       18420
  TCP    [::]:5173              [::]:0                 LISTENING       19001
  TCP    [::1]:8080             [::]:0                 ABHOEREN        19002
  TCP    127.0.0.1:54321        127.0.0.1:59876        ESTABLISHED     18420
  UDP    0.0.0.0:5353           *:*                                    1200
`;
  const parsed = parseWindowsNetstatOutput(sample);
  assert.deepStrictEqual(parsed, [
    { ip: '0.0.0.0', port: 3000, pid: 18420 },
    { ip: '127.0.0.1', port: 4000, pid: 18420 },
    { ip: '::', port: 5173, pid: 19001 },
    { ip: '::1', port: 8080, pid: 19002 }
  ]);
});

test('parseWindowsCimProcessOutput and collectDescendantPids resolve multi-level trees', () => {
  const cim = `
1000|500|cmd.exe
1020|1000|pnpm.exe
1050|1020|node.exe
2000|500|chrome.exe
`;
  const nodes = parseWindowsCimProcessOutput(cim);
  const tree = collectDescendantPids(1000, nodes, false);
  assert.strictEqual(tree.has(1000), true);
  assert.strictEqual(tree.has(1020), true);
  assert.strictEqual(tree.has(1050), true);
  assert.strictEqual(tree.get(1050), 'node.exe');
  assert.strictEqual(tree.has(2000), false);
});

test('PortMonitor (win32) discovers child ports, caches tree lookups, enforces windowsHide, and correlates logs', async () => {
  const execCalls: Array<{ file: string; args: string[]; windowsHide: boolean | undefined }> = [];
  const changes: Array<{ key: string; ports: ExposedEndpoint[] }> = [];

  let active: MonitoredScriptInput[] = [
    {
      key: 'proj::dev',
      pid: 1000,
      activeRunId: 1,
      logEntries: [
        { text: '\x1b[32m➜  Local:\x1b[0m   http://localhost:3000/\n' },
        { text: 'WS server listening at ws://127.0.0.1:4000\n' },
        { text: 'Upstream proxy: https://api.example.com:9000\n' }
      ],
      currentPorts: []
    }
  ];

  const monitor = new PortMonitor(
    () => active,
    (key, ports) => {
      changes.push({ key, ports });
      if (active[0]) active[0].currentPorts = ports;
    },
    {
      platform: 'win32',
      networkInterfacesFn: () => ({}),
      execFileAsync: async (file, args, opts) => {
        execCalls.push({ file, args, windowsHide: opts.windowsHide });
        if (file === 'netstat') {
          return `
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       1050
  TCP    127.0.0.1:4000         0.0.0.0:0              LISTENING       1050
  TCP    127.0.0.1:9000         0.0.0.0:0              LISTENING       9999
  TCP    127.0.0.1:9229         0.0.0.0:0              LISTENING       1050
`;
        }
        return [
          '1000|100|cmd.exe',
          '1020|1000|pnpm.exe',
          '1050|1020|node.exe',
          '9999|100|other.exe'
        ].join('\n');
      }
    }
  );

  // First poll: runs netstat + powershell CIM snapshot
  await monitor.pollOnce();
  assert.strictEqual(execCalls.length, 2);
  assert.ok(execCalls.every((c) => c.windowsHide === true));
  assert.strictEqual(changes.length, 1);
  assert.deepStrictEqual(
    changes[0]?.ports.map((p) => p.display),
    ['http://0.0.0.0:3000', 'ws://127.0.0.1:4000', '127.0.0.1:9229']
  );

  // Second poll with same PIDs: skips PowerShell and only runs netstat!
  await monitor.pollOnce();
  assert.strictEqual(execCalls.length, 3);
  assert.strictEqual(execCalls[2]?.file, 'netstat');
  assert.strictEqual(changes.length, 1);

  // When no scripts are active, pollOnce performs zero OS calls
  active = [];
  monitor.notifyScriptEnded('proj::dev');
  await monitor.pollOnce();
  assert.strictEqual(execCalls.length, 3);
  monitor.stop();
});

test('PortMonitor (darwin) matches descendant and process-group sockets via ps + lsof', async () => {
  const changes: ExposedEndpoint[][] = [];
  const active: MonitoredScriptInput[] = [
    {
      key: 'api',
      pid: 200,
      activeRunId: 1,
      logEntries: [{ text: 'Listening on https://127.0.0.1:8443' }],
      currentPorts: []
    }
  ];

  const monitor = new PortMonitor(
    () => active,
    (_key, ports) => {
      changes.push(ports);
      if (active[0]) active[0].currentPorts = ports;
    },
    {
      platform: 'darwin',
      networkInterfacesFn: () => ({}),
      execFileAsync: async (file) => {
        if (file === 'ps') {
          return [
            '  200     1   200 /bin/sh',
            '  210     1   200 /usr/local/bin/node',
            '  999     1   999 /usr/bin/other'
          ].join('\n');
        }
        return [
          'p210',
          'cnode',
          'n*:3000',
          'n127.0.0.1:8443',
          'p999',
          'cother',
          'n127.0.0.1:5000'
        ].join('\n');
      }
    }
  );

  await monitor.pollOnce();
  assert.strictEqual(changes.length, 1);
  assert.deepStrictEqual(
    changes[0]?.map((p) => p.display),
    ['0.0.0.0:3000', 'https://127.0.0.1:8443']
  );
  monitor.stop();
});

test('PortMonitor (linux) reads /proc/net/tcp, /proc/net/tcp6, /proc/<pid>/stat, and socket inodes', async () => {
  const procTcp = `
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55001 1 00000000 100 0 0 10 0
   1: 0100007F:0FA0 00000000:0000 01 00000000:00000000 00:00000000 00000000  1000        0 55002 1 00000000 100 0 0 10 0
`;
  const procTcp6 = `
  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000001000000:0FA0 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55003 1 00000000 100 0 0 10 0
`;

  assert.deepStrictEqual(parseLinuxProcNetTcp(procTcp, false, 'LE'), [
    { ip: '0.0.0.0', port: 3000, inode: '55001' }
  ]);
  assert.deepStrictEqual(parseLinuxProcNetTcp(procTcp6, true, 'LE'), [
    { ip: '::1', port: 4000, inode: '55003' }
  ]);

  const parsedStat = parseLinuxProcStat('315 (node (worker)) S 300 300 300 0 -1 4194304');
  assert.deepStrictEqual(parsedStat, { pid: 315, ppid: 300, pgid: 300, name: 'node (worker)' });

  const changes: ExposedEndpoint[][] = [];
  const active: MonitoredScriptInput[] = [
    {
      key: 'web',
      pid: 300,
      activeRunId: 1,
      logEntries: [
        { text: 'http://0.0.0.0:3000' },
        { text: 'ws://[::1]:4000' }
      ],
      currentPorts: []
    }
  ];

  const monitor = new PortMonitor(
    () => active,
    (_key, ports) => {
      changes.push(ports);
      if (active[0]) active[0].currentPorts = ports;
    },
    {
      platform: 'linux',
      endianness: 'LE',
      networkInterfacesFn: () => ({}),
      readdirFn: (dir) => {
        if (dir === '/proc') return ['300', '315', 'self', 'net'];
        if (dir === '/proc/300/fd') return ['0', '1'];
        if (dir === '/proc/315/fd') return ['3', '4'];
        return [];
      },
      readFileFn: (file) => {
        if (file === '/proc/net/tcp') return procTcp;
        if (file === '/proc/net/tcp6') return procTcp6;
        if (file === '/proc/300/stat') return '300 (sh) S 1 300 300 0';
        if (file === '/proc/315/stat') return '315 (node) S 300 300 300 0';
        return '';
      },
      readlinkFn: (link) => {
        if (link === '/proc/315/fd/3') return 'socket:[55001]';
        if (link === '/proc/315/fd/4') return 'socket:[55003]';
        return 'pipe:[1]';
      }
    }
  );

  await monitor.pollOnce();
  assert.strictEqual(changes.length, 1);
  assert.deepStrictEqual(
    changes[0]?.map((p) => p.display),
    ['http://0.0.0.0:3000', 'ws://[::1]:4000']
  );
  monitor.stop();
});

test('extractLocalLogSchemes prefers http/https over ws/wss on shared ports and ignores external hosts', () => {
  const hosts = buildLocalHostSet(['0.0.0.0', '127.0.0.1'], {});
  const ports = new Set([5173, 4000, 8080]);
  const map = extractLocalLogSchemes(
    [
      { text: 'HMR websocket ready at ws://localhost:5173' },
      { text: 'App available at http://localhost:5173/' },
      { text: 'Events socket ws://127.0.0.1:4000' },
      { text: 'Proxying to https://staging.example.com:8080' }
    ],
    ports,
    hosts
  );

  assert.strictEqual(map.get(5173), 'http');
  assert.strictEqual(map.get(4000), 'ws');
  assert.strictEqual(map.get(8080), undefined);
});

test('parsePosixPsOutput and parseLsofOutput handle spacing and commands cleanly', () => {
  const psNodes = parsePosixPsOutput('  12   1  12 /bin/zsh\n  45  12  12 /usr/local/bin/vite\n');
  assert.deepStrictEqual(psNodes, [
    { pid: 12, ppid: 1, pgid: 12, name: 'zsh' },
    { pid: 45, ppid: 12, pgid: 12, name: 'vite' }
  ]);

  const lsofSockets = parseLsofOutput('p45\ncnode\nn[::1]:5173\nn127.0.0.1:3000\n');
  assert.deepStrictEqual(lsofSockets, [
    { ip: '::1', port: 5173, pid: 45, processName: 'node' },
    { ip: '127.0.0.1', port: 3000, pid: 45, processName: 'node' }
  ]);
});
