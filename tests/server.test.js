import { test } from 'node:test';
import assert from 'node:assert';
import { PackageWatcher } from '../src/package-watcher.js';
import { ProcessManager } from '../src/process-manager.js';
import { NotificationService } from '../src/notification-service.js';
import { ScriptRunnerServer } from '../src/server.js';

test('NotificationService: suppresses notification only when actively viewing', () => {
  const notif = new NotificationService();

  // 1. Not viewing any script -> should notify
  notif.setActiveViewedScript(null);
  assert.strictEqual(notif.shouldNotify('build'), true);

  // 2. Actively viewing 'build' with window focused -> should suppress
  notif.setActiveViewedScript('build');
  notif.setWindowFocused(true);
  assert.strictEqual(notif.shouldNotify('build'), false);

  // 3. Actively viewing 'build' but window is blurred -> should notify
  notif.setWindowFocused(false);
  assert.strictEqual(notif.shouldNotify('build'), true);

  // 4. Actively viewing 'test' while 'build' ends -> should notify for 'build'
  notif.setActiveViewedScript('test');
  notif.setWindowFocused(true);
  assert.strictEqual(notif.shouldNotify('build'), true);
});

test('ScriptRunnerServer: exposes REST API for scripts and logs', async () => {
  const pkgWatcher = new PackageWatcher();
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager();
  const notif = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 56789
  });

  const port = await server.start();
  assert.ok(port >= 56789);

  try {
    // 1. GET /api/scripts
    const res = await fetch(`http://127.0.0.1:${port}/api/scripts`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data.scripts));
    assert.ok(data.scripts.some(s => s.name === 'test'));

    // 2. POST /api/view-state
    const vsRes = await fetch(`http://127.0.0.1:${port}/api/view-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeScript: 'build', isFocused: true })
    });
    assert.strictEqual(vsRes.status, 200);
    assert.strictEqual(notif.activeViewedScript, 'build');
    assert.strictEqual(notif.isWindowFocused, true);
  } finally {
    await server.stop();
  }
});
