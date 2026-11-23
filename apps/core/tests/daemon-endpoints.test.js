import { test } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import { ScriptRunnerServer } from '../src/server.js';
import { ProcessManager } from '../src/process-manager.js';
import { PackageWatcher } from '../src/package-watcher.js';
import { NotificationService } from '../src/notification-service.js';

test('ScriptRunnerServer: exposes /api/health and /api/daemon/stop', async () => {
  process.env.NODE_ENV = 'test';
  const packageWatcher = new PackageWatcher(process.cwd());
  const processManager = new ProcessManager(process.cwd());
  const notificationService = new NotificationService({ notify: () => {} });

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    port: 0
  });

  const port = await server.start();

  try {
    // 1. Health check
    const health = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      }).on('error', reject);
    });

    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.status, 'ok');
    assert.strictEqual(health.body.port, port);

    // 2. ProcessManager resizePty method exists and is callable
    assert.strictEqual(typeof processManager.resizePty, 'function');
    assert.strictEqual(processManager.resizePty('non-existent', 100, 30), false);

    // 3. Daemon stop endpoint
    const stopRes = await new Promise((resolve, reject) => {
      const req = http.request(`http://127.0.0.1:${port}/api/daemon/stop`, { method: 'POST' }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      req.end();
    });

    assert.strictEqual(stopRes.status, 200);
    assert.strictEqual(stopRes.body.ok, true);
  } finally {
    await server.stop();
  }
});
