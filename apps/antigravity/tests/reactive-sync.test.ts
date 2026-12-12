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
