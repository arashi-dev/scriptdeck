import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { WebSocket } from 'ws';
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
} from '../src/daemon-lifecycle.js';
import { SidecarBridgeServer } from '../src/bridge-server.js';
import { ScriptRunnerServer } from '../src/server.js';
import { ProcessManager } from '../src/process-manager.js';
import { PackageWatcher } from '../src/package-watcher.js';
import { NotificationService } from '../src/notification-service.js';

function httpJson(port, urlPath, method = 'GET', bodyObj = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: bodyObj ? { 'Content-Type': 'application/json' } : {}
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        resolve({ status: res.statusCode, body: JSON.parse(data) });
      });
    });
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
    resolveRole({ argv: ['node', 'index.js'], env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809', SCRIPTDECK_ROLE: 'singleton' } }),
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
    const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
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
    let fakeHealthy = false;

    const fakeSpawn = () => {
      spawnCount++;
      setTimeout(() => {
        writeDaemonState(paths, { port: 54325, pid: 22222, version: '1.0.0', role: 'singleton' });
        fakeHealthy = true;
      }, 40);
      return { unref: () => {} };
    };

    const fakeProbe = async (port) => (
      fakeHealthy && port === 54325
        ? { status: 'ok', role: 'singleton', port: 54325, pid: 22222, version: '1.0.0', activeScriptCount: 0 }
        : null
    );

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
      stopFn: async () => { stopCalled = true; return true; },
      spawnFn: () => { spawnCalled = true; return { unref: () => {} }; }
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
      spawnFn: (_node, args, opts) => {
        spawnCalled = true;
        assert.ok(args.includes('--singleton'));
        assert.strictEqual(opts.env.ANTIGRAVITY_SIDECAR_WEB_PORT, undefined);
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
  const notificationService = new NotificationService({ notify: () => {} });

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
    const health = await httpJson(bridgePort, '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.role, 'singleton');
    assert.strictEqual(health.body.port, singletonPort);

    const scriptsRes = await httpJson(bridgePort, '/api/scripts');
    assert.strictEqual(scriptsRes.status, 200);
    assert.ok(Array.isArray(scriptsRes.body.scripts));

    // WebSocket SYNC arrives through the bridge
    const syncEvent = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${bridgePort}/api/stream`);
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('Timed out waiting for WS sync through bridge'));
      }, 3000);
      ws.on('message', (msg) => {
        const parsed = JSON.parse(msg.toString());
        if (parsed.type === 'sync') {
          clearTimeout(timer);
          ws.close();
          resolve(parsed);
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

test('daemon-lifecycle: startParentWatcher invokes onOrphan when parent dies', () => {
  let parentAlive = true;
  let orphanTriggered = 0;

  const watcher = startParentWatcher({
    ppid: 77777,
    intervalMs: 5000,
    isPidAliveFn: () => parentAlive,
    getPpidFn: () => 77777,
    onOrphan: () => { orphanTriggered++; }
  });

  watcher.checkNow();
  assert.strictEqual(orphanTriggered, 0);

  parentAlive = false;
  watcher.checkNow();
  assert.strictEqual(orphanTriggered, 1);

  // Subsequent checks do not double-fire
  watcher.checkNow();
  assert.strictEqual(orphanTriggered, 1);
  watcher.stop();
});
