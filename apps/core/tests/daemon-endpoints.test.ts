import { test } from 'bun:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, type RawData } from 'ws';
import { ScriptRunnerServer } from '../src/server.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { PackageWatcher } from '../src/package-watcher.ts';
import { NotificationService } from '../src/notification-service.ts';
import type { UpdateCheckStatus } from '../src/updater.ts';

function rawToStr(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

function httpRequestJson<T = Record<string, unknown>>(
  port: number,
  pathname: string,
  method = 'GET',
  bodyObj: Record<string, unknown> | null = null
): Promise<{ status: number | undefined; body: T }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `http://127.0.0.1:${port}${pathname}`,
      {
        method,
        headers: bodyObj ? { 'Content-Type': 'application/json' } : {}
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) as T }));
      }
    );
    req.on('error', reject);
    if (bodyObj) req.write(JSON.stringify(bodyObj));
    req.end();
  });
}

test('ScriptRunnerServer: exposes /api/health with version/installMode and /api/daemon/stop', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService();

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
    const health = await httpRequestJson<{
      status: string;
      role: string;
      port: number;
      pid: number;
      activeScriptCount: number;
      version: string;
      installMode: string;
    }>(port, '/api/health');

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
    const stopRes = await httpRequestJson<{ ok: boolean }>(port, '/api/daemon/stop', 'POST');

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
  const notificationService = new NotificationService();

  let refreshCalled = false;
  let applyCalled: Record<string, unknown> | null = null;

  const mockUpdateInfo: UpdateCheckStatus = {
    currentVersion: '1.0.0',
    installMode: 'staged',
    latestVersion: '1.2.0',
    updateAvailable: true,
    checkedAt: Date.now(),
    cacheFresh: true,
    notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v1.2.0',
    publishedAt: null,
    manifest: null,
    error: null
  };

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { homeDir: tmpRoot, scriptdeckHome: path.join(tmpRoot, '.scriptdeck'), env: {} },
    updateService: {
      getCachedUpdateStatus: () => mockUpdateInfo,
      checkForUpdates: async (opts) => {
        if (opts?.refresh) refreshCalled = true;
        return mockUpdateInfo;
      },
      applyUpdate: async (opts) => {
        applyCalled = (opts || {}) as Record<string, unknown>;
        return {
          ok: true,
          alreadyUpToDate: false,
          installMode: 'staged',
          targetVersion: '1.2.0',
          restarting: true,
          warnings: ['windsurf-cap'],
          syncReport: {
            ok: true,
            dryRun: false,
            steps: ['launchers', 'rules:1'],
            rulesResults: [],
            rulesChanges: [],
            configMigrated: false,
            schemaUpdated: false,
            newlyDetectedClients: [],
            warnings: [],
            errors: [],
            hasImpactfulChanges: false
          }
        };
      }
    },
    port: 0
  });

  const port = await server.start();

  try {
    // 1. WebSocket SYNC contains updateInfo and version
    const events: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    ws.on('message', (msg) => {
      try {
        events.push(JSON.parse(rawToStr(msg)) as Record<string, unknown>);
      } catch {}
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    for (let i = 0; i < 40; i++) {
      if (events.some((e) => e.type === 'sync')) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const syncEvt = events.find((e) => e.type === 'sync');
    assert.ok(syncEvt);
    assert.ok(syncEvt.version);
    assert.deepStrictEqual(syncEvt.updateInfo, mockUpdateInfo);

    // 2. GET /api/update/status?refresh=1
    const statusRes = await httpRequestJson<{ latestVersion: string; updateAvailable: boolean }>(
      port,
      '/api/update/status?refresh=1'
    );
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(refreshCalled, true);
    assert.strictEqual(statusRes.body.latestVersion, '1.2.0');
    assert.strictEqual(statusRes.body.updateAvailable, true);

    // 3. POST /api/update triggers applyUpdate with viaDaemon=true and broadcasts UPDATE_STATUS
    const updateRes = await httpRequestJson<{
      ok: boolean;
      targetVersion: string;
      warnings: string[];
      syncReport: { ok: boolean; steps: string[] };
    }>(port, '/api/update', 'POST', {});
    assert.strictEqual(updateRes.status, 200);
    assert.strictEqual(updateRes.body.ok, true);
    assert.strictEqual(updateRes.body.targetVersion, '1.2.0');
    assert.deepStrictEqual(updateRes.body.warnings, ['windsurf-cap']);
    assert.strictEqual(updateRes.body.syncReport.ok, true);
    assert.deepStrictEqual(updateRes.body.syncReport.steps, ['launchers', 'rules:1']);
    const capturedApply = applyCalled as Record<string, unknown> | null;
    assert.strictEqual(capturedApply?.viaDaemon, true);
    assert.strictEqual(capturedApply?.daemonPort, port);

    await new Promise((r) => setTimeout(r, 50));
    const updEvents = events.filter((e) => e.type === 'update_status');
    assert.ok(updEvents.some((e) => e.restarting === true && e.targetVersion === '1.2.0'));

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
  const notificationService = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    runtimeOptions: { env: {}, ignoreEnv: true },
    port: 0
  });

  const port = await server.start();
  try {
    const res = await httpRequestJson<{ ok: boolean; code: string }>(port, '/api/update', 'POST', {});
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.ok, false);
    assert.strictEqual(res.body.code, 'DEV_MODE');
  } finally {
    await server.stop();
  }
});
