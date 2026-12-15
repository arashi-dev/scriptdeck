import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocket, type RawData } from 'ws';
import { ScriptRunnerServer } from '../src/server.ts';
import { SidecarBridgeServer } from '../src/bridge-server.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { PackageWatcher } from '../src/package-watcher.ts';
import { NotificationService } from '../src/notification-service.ts';

function httpJson<T = Record<string, unknown>>(
  port: number,
  urlPath: string,
  method = 'GET',
  bodyObj: Record<string, unknown> | null = null
): Promise<{ status: number | undefined; body: T }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: bodyObj ? { 'Content-Type': 'application/json' } : {}
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, body: JSON.parse(data) as T });
        });
      }
    );
    req.on('error', reject);
    if (bodyObj) req.write(JSON.stringify(bodyObj));
    req.end();
  });
}

test('E2E: script survives sidecar bridge restart and reattaches with alreadyRunning: true and preserved logs', async () => {
  process.env.NODE_ENV = 'test';
  const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-e2e-singleton-'));
  fs.writeFileSync(
    path.join(tmpProject, 'package.json'),
    JSON.stringify({
      name: 'e2e-proj',
      scripts: {
        dev: 'node -e "console.log(\'DEV_BOOTED\'); setInterval(() => {}, 1000);"'
      }
    }),
    'utf8'
  );

  const packageWatcher = new PackageWatcher(tmpProject);
  const processManager = new ProcessManager(tmpProject);
  const notificationService = new NotificationService();

  const singleton = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0,
    role: 'singleton'
  });
  const singletonPort = await singleton.start();

  let bridge1: SidecarBridgeServer | null = new SidecarBridgeServer({
    port: 0,
    getTargetPort: () => singletonPort
  });
  let bridge2: SidecarBridgeServer | null = null;

  try {
    const bridge1Port = await bridge1.start();

    // 1. Start 'dev' through first sidecar bridge
    const firstRun = await httpJson<{ alreadyRunning: boolean; status: string; pid: number }>(
      bridge1Port,
      '/api/scripts/dev/run',
      'POST',
      { usePty: false }
    );
    assert.strictEqual(firstRun.status, 200);
    assert.strictEqual(firstRun.body.alreadyRunning, false);
    assert.strictEqual(firstRun.body.status, 'running');
    const originalPid = firstRun.body.pid;
    assert.ok(originalPid > 0);

    // Wait for DEV_BOOTED output to hit RingBuffer
    let logsBeforeRestart: Array<{ text: string }> = [];
    for (let i = 0; i < 30; i++) {
      const logsRes = await httpJson<{ logs?: Array<{ text: string }> }>(bridge1Port, '/api/scripts/dev/logs');
      logsBeforeRestart = logsRes.body.logs || [];
      if (logsBeforeRestart.some((l) => l.text.includes('DEV_BOOTED'))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(logsBeforeRestart.some((l) => l.text.includes('DEV_BOOTED')));

    // 2. Simulate Antigravity reload: first sidecar bridge stops, new sidecar bridge boots on new port
    await bridge1.stop();
    bridge1 = null;

    bridge2 = new SidecarBridgeServer({
      port: 0,
      getTargetPort: () => singletonPort
    });
    const bridge2Port = await bridge2.start();
    assert.notStrictEqual(bridge2Port, bridge1Port);

    // 3. Health and scripts through new bridge confirm script is still running
    const health = await httpJson<{ activeScriptCount: number }>(bridge2Port, '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.activeScriptCount, 1);

    // 4. Re-running 'dev' through new bridge returns alreadyRunning: true with same PID and preserved logs
    const secondRun = await httpJson<{ alreadyRunning: boolean; status: string; pid: number }>(
      bridge2Port,
      '/api/scripts/dev/run',
      'POST',
      { usePty: false }
    );
    assert.strictEqual(secondRun.status, 200);
    assert.strictEqual(secondRun.body.alreadyRunning, true);
    assert.strictEqual(secondRun.body.status, 'running');
    assert.strictEqual(secondRun.body.pid, originalPid);

    const logsAfterRestart = await httpJson<{ logs?: Array<{ text: string }> }>(bridge2Port, '/api/scripts/dev/logs');
    assert.ok((logsAfterRestart.body.logs || []).some((l) => l.text.includes('DEV_BOOTED')));
  } finally {
    await processManager.stopAll();
    if (bridge1) await bridge1.stop();
    if (bridge2) await bridge2.stop();
    await singleton.stop();
    fs.rmSync(tmpProject, { recursive: true, force: true });
  }
});

function rawToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

test('SidecarBridgeServer: coalesces ensureTarget recovery on dead initialPort for GET, POST, and WebSocket', async () => {
  process.env.NODE_ENV = 'test';
  const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-bridge-recover-'));
  fs.writeFileSync(
    path.join(tmpProject, 'package.json'),
    JSON.stringify({
      name: 'bridge-recover-proj',
      scripts: { echo: 'node -e "console.log(1)"' }
    }),
    'utf8'
  );

  // Pick a guaranteed unused dead port by binding and closing an ephemeral server
  const deadPort = await new Promise<number>((resolve, reject) => {
    const tmpSrv = http.createServer();
    tmpSrv.listen(0, '127.0.0.1', () => {
      const addr = tmpSrv.address();
      const p = addr && typeof addr === 'object' ? addr.port : 0;
      tmpSrv.close(() => resolve(p));
    });
    tmpSrv.on('error', reject);
  });

  const packageWatcher = new PackageWatcher(tmpProject);
  const processManager = new ProcessManager(tmpProject);
  const notificationService = new NotificationService();
  const singleton = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0,
    role: 'singleton'
  });

  let activeTargetPort = deadPort;
  let ensureCount = 0;
  let startedSingletonPort = 0;

  const bridge = new SidecarBridgeServer({
    port: 0,
    getTargetPort: () => activeTargetPort,
    ensureTarget: async () => {
      ensureCount++;
      await new Promise((r) => setTimeout(r, 30));
      if (!startedSingletonPort) {
        startedSingletonPort = await singleton.start();
      }
      activeTargetPort = startedSingletonPort;
      return startedSingletonPort;
    }
  });

  try {
    const bridgePort = await bridge.start();

    // Concurrent GET + POST + WS when upstream is initially dead should coalesce ensureTarget() and succeed
    const wsPromise = new Promise<{ syncType: string | undefined; pongType: string | undefined }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${bridgePort}/api/stream`);
      let syncType: string | undefined;
      let pongType: string | undefined;
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Timed out waiting for bridged WS sync and pong'));
      }, 4000);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(rawToString(raw)) as { type?: string };
          if (msg.type === 'sync') {
            syncType = msg.type;
            ws.send(JSON.stringify({ type: 'ping' }));
          } else if (msg.type === 'pong') {
            pongType = msg.type;
            clearTimeout(timer);
            ws.close();
            resolve({ syncType, pongType });
          }
        } catch {}
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const [getRes, postRes, wsRes] = await Promise.all([
      httpJson<{ scripts: Array<{ name: string }> }>(bridgePort, '/api/scripts'),
      httpJson<{ ok: boolean; isFavorite: boolean }>(bridgePort, '/api/scripts/echo/favorite', 'POST', { isFavorite: true }),
      wsPromise
    ]);

    assert.strictEqual(getRes.status, 200);
    assert.ok(getRes.body.scripts.some((s) => s.name === 'echo'));
    assert.strictEqual(postRes.status, 200);
    assert.strictEqual(postRes.body.ok, true);
    assert.strictEqual(postRes.body.isFavorite, true);
    assert.strictEqual(wsRes.syncType, 'sync');
    assert.strictEqual(wsRes.pongType, 'pong');
    assert.strictEqual(ensureCount, 1);
  } finally {
    await processManager.stopAll();
    packageWatcher.stopWatching();
    await bridge.stop();
    await singleton.stop();
    fs.rmSync(tmpProject, { recursive: true, force: true });
  }
});
