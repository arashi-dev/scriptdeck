import { test } from 'bun:test';
import assert from 'node:assert';
import { ProjectMatcher } from '../src/injector/project-matcher.ts';
import { ScriptDeckState } from '../src/injector/state.ts';
import { AntigravityDaemonClient } from '../src/injector/daemon-client.ts';

test('ProjectMatcher: resolves CLI/MCP path events and aliases to sidebar labels', () => {
  const matcher = new ProjectMatcher();
  matcher.ingestProjects([
    {
      label: 'alpha-display',
      dir: 'E:\\dev\\AlphaApp',
      labels: ['AlphaApp', 'Alpha Display'],
      hasPackageJson: true
    }
  ]);
  matcher.registerSidebarLabel('Alpha Display');

  const keyFromPath = matcher.resolveCanonicalKey({ project: 'e:\\dev\\alphaapp', dir: 'E:\\dev\\AlphaApp' });
  const keyFromSidebar = matcher.resolveKeyForSidebarLabel('Alpha Display');
  assert.strictEqual(keyFromPath, keyFromSidebar);

  assert.strictEqual(
    matcher.matchesProject('Alpha Display', {
      project: 'E:\\dev\\AlphaApp',
      dir: 'E:\\dev\\AlphaApp',
      labels: ['AlphaApp', 'Alpha Display']
    }),
    true
  );
  assert.strictEqual(
    matcher.matchesProject('Alpha Display', {
      project: 'E:\\dev\\BetaApp',
      dir: 'E:\\dev\\BetaApp',
      labels: ['BetaApp']
    }),
    false
  );
  assert.strictEqual(matcher.getDisplayLabel(keyFromPath), 'Alpha Display');
});

test('ScriptDeckState: sync snapshot hydrates active/failed tasks and clears stale offline statuses', () => {
  const state = new ScriptDeckState();

  state.setProjectScripts('AlphaApp', {
    dir: 'E:\\dev\\AlphaApp',
    labels: ['AlphaApp'],
    packageManager: { name: 'pnpm' },
    scripts: [
      { name: 'dev', status: 'running', pid: 100 },
      { name: 'build', status: 'idle' }
    ]
  });

  state.applySyncSnapshot({
    projects: [{ label: 'alphaapp', dir: 'E:\\dev\\AlphaApp', labels: ['AlphaApp'] }],
    statuses: [
      {
        name: 'build',
        project: 'E:\\dev\\AlphaApp',
        dir: 'E:\\dev\\AlphaApp',
        labels: ['AlphaApp'],
        status: 'failed',
        exitCode: 2
      }
    ]
  });

  const tasks = state.getTasksForSidebarLabel('AlphaApp');
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0]?.name, 'build');
  assert.strictEqual(tasks[0]?.status, 'failed');

  const cached = state.getCachedProjectScripts('AlphaApp');
  const devItem = cached?.scripts.find((s) => s.name === 'dev');
  const buildItem = cached?.scripts.find((s) => s.name === 'build');
  assert.strictEqual(devItem?.status, 'idle');
  assert.strictEqual(buildItem?.status, 'failed');
  assert.strictEqual(buildItem?.exitCode, 2);
});

test('AntigravityDaemonClient: adopts running dynamic port silently without waking stopped daemon', async () => {
  let port = 54321;
  const calls: string[] = [];

  const client = new AntigravityDaemonClient({
    getPort: () => port,
    setPort: (p) => { port = p; },
    getCsrfToken: () => 'test-csrf',
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.includes('GetSidecars')) {
        return {
          ok: true,
          json: async () => ({
            sidecars: [
              { sidecarId: 'scriptdeck', status: 'SIDECAR_STATUS_RUNNING', webPort: 55123 }
            ]
          })
        };
      }
      return { ok: true, json: async () => ({}) };
    }
  });

  const adopted = await client.adoptRunningPortSilently();
  assert.strictEqual(adopted, true);
  assert.strictEqual(port, 55123);
  assert.strictEqual(calls.some((u) => u.includes('ManageSidecar')), false);

  const stoppedCalls: string[] = [];
  const stoppedClient = new AntigravityDaemonClient({
    getPort: () => port,
    setPort: (p) => { port = p; },
    getCsrfToken: () => 'test-csrf',
    fetchImpl: async (url) => {
      stoppedCalls.push(url);
      return {
        ok: true,
        json: async () => ({
          sidecars: [{ sidecarId: 'scriptdeck', status: 'SIDECAR_STATUS_STOPPED' }]
        })
      };
    }
  });

  const adoptedStopped = await stoppedClient.adoptRunningPortSilently();
  assert.strictEqual(adoptedStopped, false);
  assert.strictEqual(stoppedCalls.some((u) => u.includes('ManageSidecar')), false);
});

test('AntigravityDaemonClient: deduplicates concurrent resolveOrStartDaemon calls and starts stopped daemon', async () => {
  let port = 54321;
  let manageCount = 0;
  let pollCount = 0;
  let startingNotice: string | null = null;

  const client = new AntigravityDaemonClient({
    getPort: () => port,
    setPort: (p) => { port = p; },
    getCsrfToken: () => 'test-csrf',
    pollIntervalMs: 5,
    pollMaxAttempts: 5,
    fetchImpl: async (url) => {
      if (url.includes('ManageSidecar')) {
        manageCount++;
        return { ok: true, json: async () => ({}) };
      }
      if (url.includes('GetSidecars')) {
        pollCount++;
        if (manageCount === 0) {
          return {
            ok: true,
            json: async () => ({
              sidecars: [{ sidecarId: 'scriptdeck', status: 'SIDECAR_STATUS_STOPPED' }]
            })
          };
        }
        return {
          ok: true,
          json: async () => ({
            sidecars: [{ sidecarId: 'scriptdeck', status: 'SIDECAR_STATUS_RUNNING', webPort: 56001 }]
          })
        };
      }
      return { ok: false, json: async () => ({}) };
    }
  });

  const [r1, r2] = await Promise.all([
    client.resolveOrStartDaemon((m) => { startingNotice = m; }),
    client.resolveOrStartDaemon()
  ]);

  assert.strictEqual(r1, true);
  assert.strictEqual(r2, true);
  assert.strictEqual(manageCount, 1);
  assert.strictEqual(port, 56001);
  assert.strictEqual(startingNotice, 'Starting plugin daemon...');
  assert.ok(pollCount >= 2);
});

test('ScriptDeckState & AntigravityDaemonClient: syncs updateInfo and calls /api/update endpoints', async () => {
  const state = new ScriptDeckState();
  const updateInfo = { currentVersion: '1.0.0', latestVersion: '1.5.0', updateAvailable: true, installMode: 'staged' };
  state.applySyncSnapshot({ projects: [], statuses: [], updateInfo });
  assert.deepStrictEqual(state.updateInfo, updateInfo);

  const calls: Array<{ url: string; method: string | undefined }> = [];
  const client = new AntigravityDaemonClient({
    getPort: () => 54321,
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init?.method });
      return { ok: true, json: async () => ({ ok: true, targetVersion: '1.5.0' }) };
    }
  });

  await client.getUpdateStatus(true);
  await client.applyUpdate(false);
  assert.strictEqual(calls[0]?.url, 'http://127.0.0.1:54321/api/update/status?refresh=1');
  assert.strictEqual(calls[0]?.method, 'GET');
  assert.strictEqual(calls[1]?.url, 'http://127.0.0.1:54321/api/update');
  assert.strictEqual(calls[1]?.method, 'POST');
});

test('ScriptDeckState & AntigravityDaemonClient: tracks project enabled state and sends forceManual on UI run/restart', async () => {
  const state = new ScriptDeckState();
  state.setProjectScripts('PolicyApp', {
    dir: 'E:\\dev\\PolicyApp',
    labels: ['PolicyApp'],
    enabled: false,
    hasConfigFile: true,
    configPath: 'E:\\dev\\PolicyApp\\.scriptdeck.yaml',
    defaults: { allowed: false },
    packageManager: { name: 'pnpm' },
    scripts: [{ name: 'nuke', status: 'idle', allowed: false }]
  });

  const cached = state.getCachedProjectScripts('PolicyApp');
  assert.strictEqual(cached?.enabled, false);
  assert.strictEqual(cached?.hasConfigFile, true);
  assert.strictEqual(cached?.defaults?.allowed, false);

  const bodies: Array<{ url: string; body: { forceManual?: boolean } | null }> = [];
  const client = new AntigravityDaemonClient({
    getPort: () => 54321,
    fetchImpl: async (url, init) => {
      bodies.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) as { forceManual?: boolean } : null });
      return { ok: true, json: async () => ({ status: 'running' }) };
    }
  });

  await client.runScript('nuke', 'PolicyApp');
  await client.restartScript('nuke', 'PolicyApp');
  assert.strictEqual(bodies[0]?.body?.forceManual, true);
  assert.strictEqual(bodies[1]?.body?.forceManual, true);
});

test('ScriptDeckState: syncs exposed ports across SYNC, STATUS, and idle transitions', () => {
  const state = new ScriptDeckState();
  const samplePorts = [
    { ip: '0.0.0.0', port: 3000, transport: 'tcp' as const, protocol: 'http' as const, display: 'http://0.0.0.0:3000' },
    { ip: '127.0.0.1', port: 4000, transport: 'tcp' as const, protocol: 'ws' as const, display: 'ws://127.0.0.1:4000' }
  ];

  state.setProjectScripts('PortApp', {
    dir: 'E:\\dev\\PortApp',
    labels: ['PortApp'],
    packageManager: { name: 'pnpm' },
    scripts: [{ name: 'dev', status: 'running', pid: 42, ports: samplePorts }]
  });
  assert.strictEqual(state.getTasksForSidebarLabel('PortApp')[0]?.ports?.length, 2);

  state.applyStatusEvent({
    scriptName: 'dev',
    project: 'E:\\dev\\PortApp',
    dir: 'E:\\dev\\PortApp',
    labels: ['PortApp'],
    statusInfo: {
      name: 'dev',
      status: 'running',
      pid: 42,
      ports: [samplePorts[0]!]
    }
  });
  assert.strictEqual(state.getCachedProjectScripts('PortApp')?.scripts[0]?.ports?.length, 1);

  state.applySyncSnapshot({
    projects: [{ label: 'portapp', dir: 'E:\\dev\\PortApp', labels: ['PortApp'] }],
    statuses: []
  });
  assert.deepStrictEqual(state.getCachedProjectScripts('PortApp')?.scripts[0]?.ports, []);
});

test('AntigravityDaemonClient: connects to /api/stream, detects hung handshakes and zombie sockets, and prevents post-destroy timers', async () => {
  const createdUrls: string[] = [];
  const sockets: Array<{
    url: string;
    readyState: number;
    sent: string[];
    closed: boolean;
    onopen: (() => void) | null;
    onmessage: ((e: { data: unknown }) => void) | null;
    onclose: (() => void) | null;
    onerror: (() => void) | null;
    send: (d: string) => void;
    close: () => void;
  }> = [];

  class MockWebSocket {
    url: string;
    readyState = 0;
    sent: string[] = [];
    closed = false;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(url: string) {
      this.url = url;
      createdUrls.push(url);
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }

  let port = 54321;
  const statuses: string[] = [];
  const client = new AntigravityDaemonClient({
    getPort: () => port,
    setPort: (p) => { port = p; },
    getCsrfToken: () => 'csrf',
    WebSocketImpl: MockWebSocket as unknown as typeof WebSocket,
    handshakeTimeoutMs: 40,
    heartbeatIntervalMs: 40,
    heartbeatTimeoutMs: 40,
    initialReconnectDelayMs: 25,
    maxReconnectDelayMs: 60,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ sidecars: [] })
    })
  });

  // 1. Connects to /api/stream and times out hung CONNECTING handshake -> reconnects
  client.connectWebSocket({
    onStatusChange: (s) => { statuses.push(s); }
  });
  assert.strictEqual(createdUrls[0], 'ws://127.0.0.1:54321/api/stream');
  await new Promise((r) => setTimeout(r, 95));
  assert.ok(sockets[0]?.closed, 'hung handshake socket should be closed');
  assert.ok(sockets.length >= 2, 'should schedule reconnect after hung handshake');

  // 2. Open socket sends ping when idle and drops if pong does not arrive
  const ws2 = sockets[1]!;
  ws2.readyState = 1;
  ws2.onopen?.();
  assert.strictEqual(client.getStreamStatus(), 'connected');
  await new Promise((r) => setTimeout(r, 110));
  assert.ok(ws2.sent.some((m) => m.includes('"type":"ping"')), 'should send heartbeat ping');
  assert.ok(ws2.closed, 'unresponsive socket should be dropped on missed pong');

  // 3. updateDaemonPort resets backoff and reconnects immediately on new /api/stream URL
  await new Promise((r) => setTimeout(r, 40));
  client.updateDaemonPort(55999);
  assert.strictEqual(createdUrls[createdUrls.length - 1], 'ws://127.0.0.1:55999/api/stream');

  // 4. destroy() during async adoptRunningPortSilently() must not schedule new sockets
  const countBeforeDestroy = sockets.length;
  const latest = sockets[sockets.length - 1]!;
  latest.readyState = 1;
  latest.onopen?.();
  latest.onclose?.();
  client.destroy();
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(sockets.length, countBeforeDestroy);
  assert.ok(statuses.includes('offline'));
});

test('AntigravityDaemonClient: recovers on HTTP 502/503/504 gateway errors via sidecar discovery', async () => {
  let port = 54321;
  let attempts = 0;

  const client = new AntigravityDaemonClient({
    getPort: () => port,
    setPort: (p) => { port = p; },
    getCsrfToken: () => 'csrf',
    fetchImpl: async (url) => {
      if (url.includes('GetSidecars')) {
        return {
          ok: true,
          json: async () => ({
            sidecars: [{ sidecarId: 'scriptdeck', status: 'SIDECAR_STATUS_RUNNING', webPort: 56123 }]
          })
        };
      }
      attempts++;
      if (url.startsWith('http://127.0.0.1:54321')) {
        return { ok: false, status: 502, json: async () => ({ error: 'Bridge upstream error' }) };
      }
      return { ok: true, status: 200, json: async () => ({ scripts: [{ name: 'dev', status: 'idle' }] }) };
    }
  });

  const res = await client.getScripts('my-app');
  assert.strictEqual(port, 56123);
  assert.strictEqual(attempts, 2);
  assert.strictEqual(res.scripts?.[0]?.name, 'dev');
});

test('ScriptDeckState: tracks streamStatus, recoveryMessage, and marks caches stale on disconnect', () => {
  const state = new ScriptDeckState();
  state.setProjectScripts('AppOne', {
    dir: 'E:\\dev\\AppOne',
    labels: ['AppOne'],
    packageManager: { name: 'pnpm' },
    scripts: [{ name: 'dev', status: 'idle' }]
  });

  assert.strictEqual(state.isProjectCacheStale('AppOne'), false);
  state.setStreamState({ status: 'reconnecting', isRecovering: true, message: 'Reconnecting to daemon...' });
  assert.strictEqual(state.isProjectCacheStale('AppOne'), true);
  assert.deepStrictEqual(state.getConnectionState(), {
    status: 'reconnecting',
    isRecovering: true,
    message: 'Reconnecting to daemon...'
  });

  state.setProjectScripts('AppOne', {
    dir: 'E:\\dev\\AppOne',
    labels: ['AppOne'],
    packageManager: { name: 'pnpm' },
    scripts: [{ name: 'dev', status: 'running' }]
  });
  state.setStreamState({ status: 'connected', isRecovering: false, message: null });
  assert.strictEqual(state.isProjectCacheStale('AppOne'), false);
  assert.strictEqual(state.getConnectionState().status, 'connected');
});
