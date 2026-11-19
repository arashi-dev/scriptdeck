import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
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

test('ScriptRunnerServer: handles stdin input via REST API and WebSocket', async () => {
  const pkgWatcher = new PackageWatcher();
  const promptFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'prompt.js');
  pkgWatcher.getPackageDataForDir = () => ({
    exists: true,
    name: 'test-app',
    scripts: {
      ask: 'dummy'
    },
    packageManager: { name: 'node', command: 'node', runArgs: [promptFixture] }
  });

  const procMgr = new ProcessManager();
  const notif = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 57777
  });

  const port = await server.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
  await new Promise(r => ws.on('open', r));

  const receivedInputEchoes = [];
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'input_echo') {
        receivedInputEchoes.push(msg);
      }
    } catch {}
  });

  try {
    // 1. Run script 'ask' via REST
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/run`, { method: 'POST' });
    assert.strictEqual(runRes.status, 200);

    // Wait until child is running
    await new Promise(r => setTimeout(r, 100));

    // 2. Send stdin via REST POST /api/scripts/ask/input
    const inputRes = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'y' })
    });
    assert.strictEqual(inputRes.status, 200);
    const inputJson = await inputRes.json();
    assert.strictEqual(inputJson.ok, true);
    assert.strictEqual(inputJson.success, true);

    // Wait for WS input_echo
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (receivedInputEchoes.length > 0) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    assert.strictEqual(receivedInputEchoes[0].scriptName, 'ask');
    assert.strictEqual(receivedInputEchoes[0].data, 'y');

    // Wait for process to exit successfully
    await new Promise((resolve) => {
      const check = setInterval(() => {
        const state = procMgr.getOrCreateScriptState('ask');
        if (state.status === 'success') {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    // 3. Test sending input via WebSocket for a second run
    const runRes2 = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/run`, { method: 'POST' });
    assert.strictEqual(runRes2.status, 200);
    await new Promise(r => setTimeout(r, 100));

    ws.send(JSON.stringify({
      type: 'input',
      scriptName: 'ask',
      data: 'n'
    }));

    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (receivedInputEchoes.length >= 2) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    assert.strictEqual(receivedInputEchoes[1].scriptName, 'ask');
    assert.strictEqual(receivedInputEchoes[1].data, 'n');

    // Wait for process to exit with code 1 (cancelled)
    await new Promise((resolve) => {
      const check = setInterval(() => {
        const state = procMgr.getOrCreateScriptState('ask');
        if (state.exitCode === 1) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    ws.close();
  } finally {
    await server.stop();
  }
});
