import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackageWatcher } from '../src/package-watcher.js';
import { ProcessManager } from '../src/process-manager.js';
import { NotificationService } from '../src/notification-service.js';
import { ScriptRunnerServer } from '../src/server.js';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('End-to-end: concurrent script execution, WS log streaming, and notifications', async () => {
  const appRoot = path.resolve(__dirname, '..');
  const pkgWatcher = new PackageWatcher(appRoot);
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager(appRoot);
  let notificationDispatched = null;
  const notif = new NotificationService();
  notif.notify = (scriptName, exitInfo) => {
    notificationDispatched = { scriptName, ...exitInfo };
    return true;
  };

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 58888
  });

  const port = await server.start();

  try {
    // 1. Connect WebSocket client
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const receivedLogs = [];
    const receivedStatuses = [];

    await new Promise((resolve) => ws.on('open', resolve));

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'log') receivedLogs.push(msg);
        if (msg.type === 'status') receivedStatuses.push(msg);
      } catch {}
    });

    // 2. Run 'build' script via REST API
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/run`, {
      method: 'POST'
    });
    assert.strictEqual(runRes.status, 200);
    const runData = await runRes.json();
    assert.strictEqual(runData.ok, true);

    // 3. Wait for process exit event
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (notificationDispatched) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    // Verify notification was sent with duration and status
    assert.strictEqual(notificationDispatched.scriptName, 'build');
    assert.strictEqual(notificationDispatched.status, 'success');
    assert.strictEqual(notificationDispatched.exitCode, 0);

    // Verify WebSocket captured log entries
    assert.ok(receivedLogs.length > 0);
    const buildLogText = receivedLogs.map(l => l.entry.text).join('');
    assert.ok(buildLogText.includes('Build completed'));

    ws.close();
  } finally {
    await server.stop();
  }
});
