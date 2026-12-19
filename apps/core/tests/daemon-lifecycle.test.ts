import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocket, type RawData } from 'ws';
import {
  acquireDaemonLock,
  clearDaemonState,
  ensureSingletonDaemon,
  getDaemonStatePaths,
  readDaemonState,
  resolveRole,
  shouldReplaceSingleton,
  startParentWatcher,
  writeDaemonState
} from '../src/daemon-lifecycle.ts';
import { SidecarBridgeServer } from '../src/bridge-server.ts';
import { ScriptRunnerServer } from '../src/server.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { PackageWatcher } from '../src/package-watcher.ts';
import { NotificationService } from '../src/notification-service.ts';

function rawToStr(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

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

test('daemon-lifecycle: resolveRole distinguishes singleton vs bridge mode', () => {
  assert.strictEqual(resolveRole({ argv: ['node', 'index.js'], env: {} }), 'singleton');
  assert.strictEqual(
    resolveRole({ argv: ['node', 'index.js'], env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809' } }),
    'bridge'
  );
  assert.strictEqual(
    resolveRole({ argv: ['node', 'index.js', '--singleton'], env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809' } }),
    'singleton'
  );
  assert.strictEqual(
    resolveRole({
      argv: ['node', 'index.js'],
      env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809', SCRIPTDECK_ROLE: 'singleton' }
    }),
    'singleton'
  );
});

test('daemon-lifecycle: dual daemon.json persistence and pid-scoped clear', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-state-'));
  try {
    const paths = getDaemonStatePaths({ homeDir: tmpRoot });
    writeDaemonState(paths, { port: 54321, pid: 12345, version: '1.0.0', role: 'singleton' });

    assert.ok(fs.existsSync(paths.primaryDaemonFile));
    assert.ok(fs.existsSync(paths.sidecarDaemonFile));
    const readBack = readDaemonState(paths);
    assert.ok(readBack);
    assert.strictEqual(readBack.port, 54321);
    assert.strictEqual(readBack.pid, 12345);

    // Mismatched pid does not remove another process's daemon.json
    clearDaemonState(paths, 99999);
    assert.ok(fs.existsSync(paths.primaryDaemonFile));

    // Matching pid cleans up both files
    clearDaemonState(paths, 12345);
    assert.ok(!fs.existsSync(paths.primaryDaemonFile));
    assert.ok(!fs.existsSync(paths.sidecarDaemonFile));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('daemon-lifecycle: acquireDaemonLock recovers stale dead-PID locks and serializes concurrent callers', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-lock-'));
  const lockPath = path.join(tmpRoot, 'daemon.lock');
  try {
    // Seed a stale lock owned by a dead PID
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, createdAt: Date.now() }), 'utf8');

    const release1 = await acquireDaemonLock(lockPath, {
      pid: 1001,
      isPidAliveFn: (pid) => pid === 1001
    });
    const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid: number };
    assert.strictEqual(lockData.pid, 1001);

    let secondAcquired = false;
    const secondPromise = acquireDaemonLock(lockPath, {
      pid: 1002,
      pollMs: 15,
      staleMs: 5000,
      isPidAliveFn: (pid) => pid === 1001 || pid === 1002
    }).then((rel) => {
      secondAcquired = true;
      return rel;
    });

    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(secondAcquired, false);

    release1();
    const release2 = await secondPromise;
    assert.strictEqual(secondAcquired, true);
    release2();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('daemon-lifecycle: concurrent ensureSingletonDaemon calls converge on a single spawn', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-concurrent-'));
  try {
    const paths = getDaemonStatePaths({ homeDir: tmpRoot });
    let spawnCount = 0;
    let spawnedWindowsHide: unknown = undefined;
    let fakeHealthy = false;

    const fakeSpawn = (_cmd: string, _args: string[], opts: Record<string, unknown>) => {
      spawnCount++;
      spawnedWindowsHide = opts?.windowsHide;
      setTimeout(() => {
        writeDaemonState(paths, { port: 54325, pid: 22222, version: '1.0.0', role: 'singleton' });
        fakeHealthy = true;
      }, 40);
      return { unref: () => {} };
    };

    const fakeProbe = async (port: number | string | null | undefined) =>
      fakeHealthy && port === 54325
        ? { status: 'ok', role: 'singleton', port: 54325, pid: 22222, version: '1.0.0', activeScriptCount: 0 }
        : null;

    const [a, b, c] = await Promise.all([
      ensureSingletonDaemon({
        paths,
        currentVersion: '1.0.0',
        coreEntry: 'index.js',
        probeFn: fakeProbe,
        spawnFn: fakeSpawn,
        pollMs: 15
      }),
      ensureSingletonDaemon({
        paths,
        currentVersion: '1.0.0',
        coreEntry: 'index.js',
        probeFn: fakeProbe,
        spawnFn: fakeSpawn,
        pollMs: 15
      }),
      ensureSingletonDaemon({
        paths,
        currentVersion: '1.0.0',
        coreEntry: 'index.js',
        probeFn: fakeProbe,
        spawnFn: fakeSpawn,
        pollMs: 15
      })
    ]);

    assert.strictEqual(spawnCount, 1);
    assert.strictEqual(spawnedWindowsHide, true);
    assert.strictEqual(a.port, 54325);
    assert.strictEqual(b.port, 54325);
    assert.strictEqual(c.port, 54325);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('daemon-lifecycle: version handoff replaces idle older singleton and preserves active older singleton', async () => {
  assert.strictEqual(shouldReplaceSingleton({ status: 'ok', version: '1.0.0', activeScriptCount: 0 }, '1.1.0'), true);
  assert.strictEqual(shouldReplaceSingleton({ status: 'ok', version: '1.0.0', activeScriptCount: 2 }, '1.1.0'), false);
  assert.strictEqual(shouldReplaceSingleton({ status: 'ok', version: '1.1.0', activeScriptCount: 0 }, '1.0.0'), false);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-handoff-'));
  try {
    const paths = getDaemonStatePaths({ homeDir: tmpRoot });

    // Case 1: activeScriptCount > 0 -> preserve old singleton
    writeDaemonState(paths, { port: 54321, pid: 33333, version: '1.0.0' });
    let stopCalled = false;
    let spawnCalled = false;

    const activeRes = await ensureSingletonDaemon({
      paths,
      currentVersion: '1.2.0',
      coreEntry: 'index.js',
      probeFn: async () => ({ status: 'ok', role: 'singleton', port: 54321, pid: 33333, version: '1.0.0', activeScriptCount: 1 }),
      stopFn: async () => {
        stopCalled = true;
        return true;
      },
      spawnFn: () => {
        spawnCalled = true;
        return { unref: () => {} };
      }
    });

    assert.strictEqual(activeRes.action, 'reused');
    assert.strictEqual(activeRes.versionMismatch, true);
    assert.strictEqual(stopCalled, false);
    assert.strictEqual(spawnCalled, false);

    // Case 2: activeScriptCount === 0 -> stop old and spawn new
    let oldAlive = true;
    const idleRes = await ensureSingletonDaemon({
      paths,
      currentVersion: '1.2.0',
      coreEntry: 'index.js',
      isPidAliveFn: (pid) => (pid === 33333 ? oldAlive : false),
      probeFn: async (port) => {
        if (port === 54321 && oldAlive) {
          return { status: 'ok', role: 'singleton', port: 54321, pid: 33333, version: '1.0.0', activeScriptCount: 0 };
        }
        if (port === 54322 && !oldAlive) {
          return { status: 'ok', role: 'singleton', port: 54322, pid: 44444, version: '1.2.0', activeScriptCount: 0 };
        }
        return null;
      },
      stopFn: async () => {
        stopCalled = true;
        oldAlive = false;
        return true;
      },
      spawnFn: (_node: string, args: string[], opts: Record<string, unknown>) => {
        spawnCalled = true;
        assert.ok(args.includes('--singleton'));
        const env = opts.env as Record<string, unknown> | undefined;
        assert.strictEqual(env?.ANTIGRAVITY_SIDECAR_WEB_PORT, undefined);
        writeDaemonState(paths, { port: 54322, pid: 44444, version: '1.2.0' });
        return { unref: () => {} };
      },
      pollMs: 15
    });

    assert.strictEqual(stopCalled, true);
    assert.strictEqual(spawnCalled, true);
    assert.strictEqual(idleRes.action, 'spawned');
    assert.strictEqual(idleRes.port, 54322);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('SidecarBridgeServer: proxies HTTP and WebSocket /api/stream to singleton server', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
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

  const bridge = new SidecarBridgeServer({
    port: 0,
    getTargetPort: () => singletonPort
  });
  const bridgePort = await bridge.start();

  try {
    const health = await httpJson<{ role: string; port: number }>(bridgePort, '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.role, 'singleton');
    assert.strictEqual(health.body.port, singletonPort);

    const scriptsRes = await httpJson<{ scripts: unknown[] }>(bridgePort, '/api/scripts');
    assert.strictEqual(scriptsRes.status, 200);
    assert.ok(Array.isArray(scriptsRes.body.scripts));

    // WebSocket SYNC arrives through the bridge
    const syncEvent = await new Promise<{ type: string; projects: unknown[] }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${bridgePort}/api/stream`);
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('Timed out waiting for WS sync through bridge'));
      }, 3000);
      ws.on('message', (msg) => {
        const parsed = JSON.parse(rawToStr(msg)) as { type?: string; projects?: unknown[] };
        if (parsed.type === 'sync') {
          clearTimeout(timer);
          ws.close();
          resolve(parsed as { type: string; projects: unknown[] });
        }
      });
      ws.on('error', reject);
    });

    assert.strictEqual(syncEvent.type, 'sync');
    assert.ok(Array.isArray(syncEvent.projects));
  } finally {
    await bridge.stop();
    await singleton.stop();
  }
});

test('SidecarBridgeServer: serves Sidecar Web UI HTML and proxies HTTP + SSE /api/events with recovery', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService();

  const singleton1 = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0,
    role: 'singleton'
  });
  let currentTargetPort = await singleton1.start();

  const singleton2 = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0,
    role: 'singleton'
  });

  const bridge = new SidecarBridgeServer({
    port: 0,
    getTargetPort: () => currentTargetPort,
    ensureTarget: async () => {
      currentTargetPort = await singleton2.start();
      return currentTargetPort;
    },
    getSidecarUiHtml: () => '<!doctype html><html><body>ScriptDeck Sidecar</body></html>'
  });
  const bridgePort = await bridge.start();

  try {
    // 1. Serves Sidecar Web UI static HTML at /
    const uiRes = await new Promise<{ status: number; contentType: string; body: string }>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${bridgePort}/`, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode || 0, contentType: String(res.headers['content-type'] || ''), body }));
      });
      req.on('error', reject);
    });
    assert.strictEqual(uiRes.status, 200);
    assert.ok(uiRes.contentType.includes('text/html'));
    assert.ok(uiRes.body.includes('ScriptDeck Sidecar'));

    // 2. Streams /api/events SSE transparently
    const sseEvents: Array<{ type?: string; marker?: string }> = [];
    const sseReq = http.get(`http://127.0.0.1:${bridgePort}/api/events`);
    const sseRes = await new Promise<http.IncomingMessage>((resolve, reject) => {
      sseReq.once('response', resolve);
      sseReq.once('error', reject);
    });
    assert.strictEqual(sseRes.statusCode, 200);
    assert.ok(String(sseRes.headers['content-type'] || '').includes('text/event-stream'));

    let buf = '';
    sseRes.setEncoding('utf8');
    sseRes.on('data', (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf('\n\n');
      while (idx !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) {
            try { sseEvents.push(JSON.parse(line.slice(6)) as { type?: string; marker?: string }); } catch {}
          }
        }
        idx = buf.indexOf('\n\n');
      }
    });

    for (let i = 0; i < 30 && !sseEvents.some((e) => e.type === 'sync'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(sseEvents.some((e) => e.type === 'sync'));

    singleton1.broadcast({ type: 'status', marker: 'bridge-sse-ok' });
    for (let i = 0; i < 30 && !sseEvents.some((e) => e.marker === 'bridge-sse-ok'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(sseEvents.some((e) => e.marker === 'bridge-sse-ok'));
    sseReq.destroy();

    // 3. Upstream port recovery when singleton1 stops and singleton2 starts on ensureTarget
    await singleton1.stop();
    const recoveredHealth = await httpJson<{ status: string; port: number }>(bridgePort, '/api/health');
    assert.strictEqual(recoveredHealth.status, 200);
    assert.strictEqual(recoveredHealth.body.port, currentTargetPort);
  } finally {
    await bridge.stop();
    await singleton1.stop().catch(() => {});
    await singleton2.stop().catch(() => {});
  }
});

test('daemon-lifecycle: startParentWatcher invokes onOrphan when parent dies', () => {
  let parentAlive = true;
  let orphanTriggered = 0;

  const watcher = startParentWatcher({
    ppid: 77777,
    intervalMs: 5000,
    isPidAliveFn: () => parentAlive,
    getPpidFn: () => 77777,
    onOrphan: () => {
      orphanTriggered++;
    }
  });

  watcher.checkNow?.();
  assert.strictEqual(orphanTriggered, 0);

  parentAlive = false;
  watcher.checkNow?.();
  assert.strictEqual(orphanTriggered, 1);

  // Subsequent checks do not double-fire
  watcher.checkNow?.();
  assert.strictEqual(orphanTriggered, 1);
  watcher.stop();
});
