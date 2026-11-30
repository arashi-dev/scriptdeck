import { test } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';
import { ScriptRunnerServer } from '../src/server.js';
import { ProcessManager } from '../src/process-manager.js';
import { PackageWatcher } from '../src/package-watcher.js';
import { NotificationService } from '../src/notification-service.js';

function httpRequestJson(port, pathname, method = 'GET', bodyObj = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}${pathname}`, {
      method,
      headers: bodyObj ? { 'Content-Type': 'application/json' } : {}
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    if (bodyObj) req.write(JSON.stringify(bodyObj));
    req.end();
  });
}

test('ScriptRunnerServer: exposes /api/health with version/installMode and /api/daemon/stop', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService({ notify: () => {} });

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0
  });

  const port = await server.start();

  try {
    // 1. Health check includes role, pid, version, installMode, and activeScriptCount
    const health = await httpRequestJson(port, '/api/health');

    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.status, 'ok');
    assert.strictEqual(health.body.role, 'singleton');
    assert.strictEqual(health.body.port, port);
    assert.strictEqual(health.body.pid, process.pid);
    assert.strictEqual(health.body.activeScriptCount, 0);
    assert.ok(typeof health.body.version === 'string' && health.body.version.length > 0);
    assert.strictEqual(health.body.installMode, 'dev');

    // 2. ProcessManager resizePty method exists and is callable
    assert.strictEqual(typeof processManager.resizePty, 'function');
    assert.strictEqual(processManager.resizePty('non-existent', 100, 30), false);

    // 3. Daemon stop endpoint
    const stopRes = await httpRequestJson(port, '/api/daemon/stop', 'POST');

    assert.strictEqual(stopRes.status, 200);
    assert.strictEqual(stopRes.body.ok, true);
  } finally {
    await server.stop();
  }
});

test('ScriptRunnerServer: exposes /api/update/status, SYNC updateInfo, and POST /api/update', async () => {
  process.env.NODE_ENV = 'test';
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-server-upd-'));
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService({ notify: () => {} });

  let refreshCalled = false;
  let applyCalled = false;

  const mockUpdateInfo = {
    currentVersion: '1.0.0',
    installMode: 'staged',
    latestVersion: '1.2.0',
    updateAvailable: true,
    checkedAt: Date.now(),
    notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v1.2.0',
    error: null
  };

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { homeDir: tmpRoot, scriptdeckHome: path.join(tmpRoot, '.scriptdeck'), env: {} },
    updateService: {
      getCachedUpdateStatus: () => mockUpdateInfo,
      checkForUpdates: async ({ refresh }) => {
        if (refresh) refreshCalled = true;
        return mockUpdateInfo;
      },
      applyUpdate: async (opts) => {
        applyCalled = opts;
        return {
          ok: true,
          targetVersion: '1.2.0',
          restarting: true,
          warnings: ['windsurf-cap'],
          syncReport: { ok: true, steps: ['launchers', 'rules:1'] }
        };
      }
    },
    port: 0
  });

  const port = await server.start();

  try {
    // 1. WebSocket SYNC contains updateInfo and version
    const events = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    ws.on('message', (msg) => {
      try { events.push(JSON.parse(msg.toString())); } catch {}
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    for (let i = 0; i < 40; i++) {
      if (events.some(e => e.type === 'sync')) break;
      await new Promise(r => setTimeout(r, 25));
    }
    const syncEvt = events.find(e => e.type === 'sync');
    assert.ok(syncEvt);
    assert.ok(syncEvt.version);
    assert.deepStrictEqual(syncEvt.updateInfo, mockUpdateInfo);

    // 2. GET /api/update/status?refresh=1
    const statusRes = await httpRequestJson(port, '/api/update/status?refresh=1');
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(refreshCalled, true);
    assert.strictEqual(statusRes.body.latestVersion, '1.2.0');
    assert.strictEqual(statusRes.body.updateAvailable, true);

    // 3. POST /api/update triggers applyUpdate with viaDaemon=true and broadcasts UPDATE_STATUS
    const updateRes = await httpRequestJson(port, '/api/update', 'POST', {});
    assert.strictEqual(updateRes.status, 200);
    assert.strictEqual(updateRes.body.ok, true);
    assert.strictEqual(updateRes.body.targetVersion, '1.2.0');
    assert.deepStrictEqual(updateRes.body.warnings, ['windsurf-cap']);
    assert.deepStrictEqual(updateRes.body.syncReport, { ok: true, steps: ['launchers', 'rules:1'] });
    assert.strictEqual(applyCalled.viaDaemon, true);
    assert.strictEqual(applyCalled.daemonPort, port);

    await new Promise(r => setTimeout(r, 50));
    const updEvents = events.filter(e => e.type === 'update_status');
    assert.ok(updEvents.some(e => e.restarting === true && e.targetVersion === '1.2.0'));

    ws.close();
  } finally {
    await server.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: POST /api/update returns 409 in dev mode', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService({ notify: () => {} });

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0
  });

  const port = await server.start();
  try {
    const res = await httpRequestJson(port, '/api/update', 'POST', {});
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.ok, false);
    assert.strictEqual(res.body.code, 'DEV_MODE');
  } finally {
    await server.stop();
  }
});
