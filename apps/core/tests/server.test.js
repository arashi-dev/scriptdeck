import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import WebSocket from 'ws';
import { PackageWatcher } from '../src/package-watcher.js';
import { ProcessManager } from '../src/process-manager.js';
import { NotificationService } from '../src/notification-service.js';
import { ScriptRunnerServer } from '../src/server.js';
import { FavoritesStore } from '../src/favorites-store.js';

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

  // 5. Manual stop ('stopped') should suppress completion notification
  assert.strictEqual(notif.shouldNotify('build', null, 'stopped'), false);
  assert.strictEqual(notif.notify('build', { status: 'stopped', durationMs: 500, exitCode: 1 }), false);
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
    pkgWatcher.stopWatching();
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
    pkgWatcher.stopWatching();
    await server.stop();
  }
});

test('ScriptRunnerServer: manages favorites via REST API and enriches /api/scripts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-server-fav-test-'));
  const testFile = path.join(tmpDir, 'favorites.json');
  const favStore = new FavoritesStore(testFile);

  const pkgWatcher = new PackageWatcher();
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager();
  const notif = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    favoritesStore: favStore,
    port: 58889
  });

  const port = await server.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
  await new Promise(r => ws.on('open', r));

  const wsMessages = [];
  ws.on('message', data => {
    try {
      wsMessages.push(JSON.parse(data.toString()));
    } catch {}
  });

  try {
    // 1. Initial GET /api/scripts should have isFavorite: false
    const res1 = await fetch(`http://127.0.0.1:${port}/api/scripts?project=demo-app`);
    const json1 = await res1.json();
    const buildItem1 = json1.scripts.find(s => s.name === 'build');
    assert.ok(buildItem1);
    assert.strictEqual(buildItem1.isFavorite, false);

    // 2. Toggle 'build' favorite on
    const toggleRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/favorite?project=demo-app`, {
      method: 'POST'
    });
    assert.strictEqual(toggleRes.status, 200);
    const toggleJson = await toggleRes.json();
    assert.strictEqual(toggleJson.ok, true);
    assert.strictEqual(toggleJson.script, 'build');
    assert.strictEqual(toggleJson.isFavorite, true);
    assert.deepStrictEqual(toggleJson.favorites, ['build']);

    // 3. GET /api/scripts now reflects isFavorite: true on 'build'
    const res2 = await fetch(`http://127.0.0.1:${port}/api/scripts?project=demo-app`);
    const json2 = await res2.json();
    const buildItem2 = json2.scripts.find(s => s.name === 'build');
    assert.strictEqual(buildItem2.isFavorite, true);

    // 4. GET /api/favorites returns favorites list
    const favsRes = await fetch(`http://127.0.0.1:${port}/api/favorites?project=demo-app`);
    const favsJson = await favsRes.json();
    assert.deepStrictEqual(favsJson.favorites, ['build']);

    // 5. Explicitly unstar 'build' via POST body
    const unstarRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/favorite?project=demo-app`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFavorite: false })
    });
    const unstarJson = await unstarRes.json();
    assert.strictEqual(unstarJson.isFavorite, false);
    assert.deepStrictEqual(unstarJson.favorites, []);

    // 6. Batch update favorites via POST /api/favorites
    const batchRes = await fetch(`http://127.0.0.1:${port}/api/favorites?project=demo-app`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorites: ['test', 'lint'] })
    });
    const batchJson = await batchRes.json();
    assert.strictEqual(batchJson.ok, true);
    assert.deepStrictEqual(batchJson.favorites, ['test', 'lint']);

    // Wait for WS broadcast
    await new Promise(r => setTimeout(r, 100));
    const favChangedMsgs = wsMessages.filter(m => m.type === 'favorites_changed');
    assert.ok(favChangedMsgs.length >= 3);

    ws.close();
    await new Promise(r => ws.on('close', r));
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: broadcasts needs_interaction status over WebSocket and includes in /api/scripts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-srv-test-'));
  const pkgJsonPath = path.join(tmpDir, 'package.json');
  fs.writeFileSync(pkgJsonPath, JSON.stringify({
    name: 'prompt-test-project',
    scripts: {
      'interactive-cli': 'node index.js'
    }
  }));

  const pkgWatcher = new PackageWatcher(tmpDir);
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager(tmpDir);
  const notif = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 57890
  });

  const port = await server.start();
  assert.ok(port >= 57890);

  const wsMessages = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
  await new Promise(resolve => ws.on('open', resolve));
  ws.on('message', data => {
    try { wsMessages.push(JSON.parse(data.toString())); } catch {}
  });

  try {
    // Simulate script transition to needs_interaction
    const state = procMgr.getOrCreateScriptState('interactive-cli', 'prompt-test-project');
    state.status = 'running';
    procMgr.evaluatePromptHooks('interactive-cli', 'Confirm deploy? [y/N] ', state, 'prompt-test-project');

    // Wait for WS message
    await new Promise(r => setTimeout(r, 100));

    const statusMsg = wsMessages.find(m => m.type === 'status' && m.scriptName === 'interactive-cli');
    assert.ok(statusMsg, 'should have received WS status message');
    assert.strictEqual(statusMsg.statusInfo.status, 'needs_interaction');
    assert.strictEqual(statusMsg.project, 'prompt-test-project');

    // Check GET /api/scripts
    const res = await fetch(`http://127.0.0.1:${port}/api/scripts?project=prompt-test-project`);
    const data = await res.json();
    const cliItem = data.scripts.find(s => s.name === 'interactive-cli');
    assert.ok(cliItem);
    assert.strictEqual(cliItem.status, 'needs_interaction');
    assert.strictEqual(cliItem.prompt, 'Confirm deploy? [y/N]');

    ws.close();
    await new Promise(r => ws.on('close', r));
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: shares script status, logs, and /api/ps across project label and absolute path', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-alias-test-'));
  const projLabel = path.basename(tmpDir);
  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.js');
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
    name: projLabel,
    scripts: { dev: `node "${sleepFixture.replace(/\\/g, '/')}"` }
  }));

  const pkgWatcher = new PackageWatcher(tmpDir);
  const procMgr = new ProcessManager(tmpDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 58891
  });
  server.projectResolver.projectMap.set(projLabel.toLowerCase(), server.projectResolver.normalizeDiskPath(tmpDir));

  const port = await server.start();

  try {
    // 1. UI launches script using project label
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(projLabel)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(runRes.status, 200);
    const runJson = await runRes.json();
    assert.strictEqual(runJson.status, 'running');

    // 2. MCP/CLI queries using absolute path and must observe running status & pid
    const listRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(tmpDir)}`);
    const listJson = await listRes.json();
    const devItem = listJson.scripts.find(s => s.name === 'dev');
    assert.ok(devItem);
    assert.strictEqual(devItem.status, 'running');
    assert.strictEqual(devItem.pid, runJson.pid);

    // 3. Re-running via absolute path must NOT spawn duplicate process
    const runDupRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(tmpDir)}`, {
      method: 'POST'
    });
    const runDupJson = await runDupRes.json();
    assert.strictEqual(runDupJson.pid, runJson.pid);

    // 4. GET /api/ps exposes the active script
    const psRes = await fetch(`http://127.0.0.1:${port}/api/ps`);
    const psJson = await psRes.json();
    assert.ok(psJson.scripts.some(s => s.name === 'dev' && s.pid === runJson.pid));

    // 5. Stopping via absolute path stops the UI-launched process
    const stopRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/stop?project=${encodeURIComponent(tmpDir)}`, {
      method: 'POST'
    });
    const stopJson = await stopRes.json();
    assert.strictEqual(stopJson.stopped, true);
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {}
  }
});

test('ScriptRunnerServer: resolves canonical dir and tracks status across file:// URI and lowercased Windows path', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-uri-test-'));
  const defaultDir = path.join(tmpRoot, 'DefaultHost');
  const targetDir = path.join(tmpRoot, 'TargetApp');
  fs.mkdirSync(defaultDir);
  fs.mkdirSync(targetDir);

  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.js');
  fs.writeFileSync(path.join(defaultDir, 'package.json'), JSON.stringify({ name: 'default-host', scripts: {} }));
  fs.writeFileSync(path.join(targetDir, 'package.json'), JSON.stringify({
    name: 'target-app',
    scripts: { dev: `node "${sleepFixture.replace(/\\/g, '/')}"` }
  }));

  const pkgWatcher = new PackageWatcher(defaultDir);
  const procMgr = new ProcessManager(defaultDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });
  server.projectResolver.projectMap.set('target-app', server.projectResolver.normalizeDiskPath(targetDir));

  const port = await server.start();
  const isCaseInsensitiveOs = process.platform === 'win32' || process.platform === 'darwin';
  const expectedDir = isCaseInsensitiveOs
    ? fs.realpathSync.native(targetDir)
    : path.normalize(targetDir);
  const fileUri = process.platform === 'win32'
    ? `file:///${expectedDir.toLowerCase().replace(/\\/g, '/').replace(/^([a-z]):/i, (_, d) => `${d.toLowerCase()}%3A`)}`
    : pathToFileURL(expectedDir).href;
  const variantPath = isCaseInsensitiveOs ? expectedDir.toLowerCase() : expectedDir;

  try {
    // 1. Discover scripts via file:// URI and check canonical dir
    const listUriRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(fileUri)}`);
    assert.strictEqual(listUriRes.status, 200);
    const listUriJson = await listUriRes.json();
    assert.strictEqual(listUriJson.dir, expectedDir);
    assert.ok(listUriJson.scripts.some(s => s.name === 'dev'));

    // 2. Run via file:// URI
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(fileUri)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(runRes.status, 200);
    const runJson = await runRes.json();
    assert.strictEqual(runJson.dir, expectedDir);
    assert.strictEqual(runJson.status, 'running');

    // 3. Query via lowercased path and label; both observe the same running PID
    for (const alias of [variantPath, 'target-app']) {
      const checkRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(alias)}`);
      const checkJson = await checkRes.json();
      assert.strictEqual(checkJson.dir, expectedDir);
      const devItem = checkJson.scripts.find(s => s.name === 'dev');
      assert.strictEqual(devItem.status, 'running');
      assert.strictEqual(devItem.pid, runJson.pid);
    }

    // 4. Stop via lowercased variant
    const stopRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/stop?project=${encodeURIComponent(variantPath)}`, {
      method: 'POST'
    });
    const stopJson = await stopRes.json();
    assert.strictEqual(stopJson.stopped, true);
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {}
  }
});

test('ScriptRunnerServer: emits WS sync snapshot, canonical dir/labels, and handles reset, restart, and stop-all', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ux-srv-'));
  const projDir = path.join(tmpRoot, 'AlphaService');
  fs.mkdirSync(projDir);
  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.js');
  const echoFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'echo.js');

  fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({
    name: 'alpha-service',
    scripts: {
      dev: `node "${sleepFixture.replace(/\\/g, '/')}"`,
      failTask: 'node -e "process.exit(2)"',
      echoTask: `node "${echoFixture.replace(/\\/g, '/')}"`
    }
  }));

  const pkgWatcher = new PackageWatcher(projDir);
  const procMgr = new ProcessManager(projDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });
  const canonicalDir = server.projectResolver.normalizeDiskPath(projDir);
  server.projectResolver._addProjectAlias('Alpha Display', canonicalDir);

  const port = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Trigger failTask via path (simulating CLI/MCP) and wait until it finishes failing
    await fetch(`${baseUrl}/api/scripts/failTask/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    for (let i = 0; i < 40; i++) {
      const checkRes = await fetch(`${baseUrl}/api/scripts?project=${encodeURIComponent(projDir)}`);
      const checkJson = await checkRes.json();
      const item = checkJson.scripts.find(s => s.name === 'failTask');
      if (item && item.status === 'failed') break;
      await new Promise(r => setTimeout(r, 100));
    }

    // 2. New WS connection must receive sync snapshot containing canonical dir and alias labels
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const msgs = [];
    ws.on('message', d => {
      try { msgs.push(JSON.parse(d.toString())); } catch {}
    });
    await new Promise(r => ws.on('open', r));
    await new Promise(r => setTimeout(r, 100));

    const syncMsg = msgs.find(m => m.type === 'sync');
    assert.ok(syncMsg, 'WS must send initial sync snapshot');
    assert.ok(Array.isArray(syncMsg.projects));
    const failedEntry = syncMsg.statuses.find(s => s.name === 'failTask');
    assert.ok(failedEntry, 'sync snapshot must include failed script');
    assert.strictEqual(failedEntry.dir, canonicalDir);
    assert.ok(failedEntry.labels.includes('Alpha Display'));

    // 3. Reset failed script status back to idle and verify WS broadcast
    const resetRes = await fetch(`${baseUrl}/api/scripts/failTask/reset?project=${encodeURIComponent('Alpha Display')}`, {
      method: 'POST'
    });
    const resetJson = await resetRes.json();
    assert.strictEqual(resetJson.reset, true);
    await new Promise(r => setTimeout(r, 80));
    const resetBroadcast = msgs.find(m => m.type === 'status' && m.scriptName === 'failTask' && m.statusInfo?.status === 'idle');
    assert.ok(resetBroadcast, 'reset must broadcast idle status');
    assert.ok(resetBroadcast.labels.includes('Alpha Display'));

    // 4. Start dev and test atomic restart + stop-all
    const runRes = await fetch(`${baseUrl}/api/scripts/dev/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    const runJson = await runRes.json();
    await new Promise(r => setTimeout(r, 150));

    const restartRes = await fetch(`${baseUrl}/api/scripts/dev/restart?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    const restartJson = await restartRes.json();
    assert.strictEqual(restartJson.status, 'running');
    assert.notStrictEqual(restartJson.pid, runJson.pid);

    await new Promise(r => setTimeout(r, 150));
    const stopAllRes = await fetch(`${baseUrl}/api/stop-all?project=${encodeURIComponent('Alpha Display')}`, {
      method: 'POST'
    });
    const stopAllJson = await stopAllRes.json();
    assert.strictEqual(stopAllJson.ok, true);
    assert.ok(stopAllJson.stoppedScripts.includes('dev'));

    ws.close();
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {}
  }
});

test('ScriptRunnerServer: enforces .scriptdeck.yaml policy, exposes /api/config, and allows forceManual', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-server-policy-'));
  const homeDir = path.join(tmpRoot, 'home');
  const projDir = path.join(tmpRoot, 'app');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(
    path.join(projDir, 'package.json'),
    JSON.stringify({ name: 'policy-app', scripts: { dev: 'node -e "console.log(1)"', danger: 'node -e "console.log(2)"' } }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(projDir, '.scriptdeck.yaml'),
    'scripts:\n  dev:\n    allowed: true\n    detach: true\n    description: Local server\n  danger:\n    allowed: false\n',
    'utf8'
  );

  const pkgWatcher = new PackageWatcher(projDir, { homeDir, env: {} });
  pkgWatcher.startWatching();
  const procMgr = new ProcessManager(projDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    runtimeOptions: { homeDir, env: {}, version: '1.2.0' },
    port: 0
  });

  const port = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const scriptsRes = await fetch(`${baseUrl}/api/scripts?project=${encodeURIComponent(projDir)}`);
    assert.strictEqual(scriptsRes.status, 200);
    const scriptsJson = await scriptsRes.json();
    assert.strictEqual(scriptsJson.enabled, true);
    assert.strictEqual(scriptsJson.hasConfigFile, true);
    const devItem = scriptsJson.scripts.find((s) => s.name === 'dev');
    const dangerItem = scriptsJson.scripts.find((s) => s.name === 'danger');
    assert.strictEqual(devItem.allowed, true);
    assert.strictEqual(devItem.detach, true);
    assert.strictEqual(devItem.description, 'Local server');
    assert.strictEqual(dangerItem.allowed, false);
    assert.strictEqual(dangerItem.allowedSource, 'explicit');

    // Disallowed script rejected without forceManual
    const blockedRes = await fetch(`${baseUrl}/api/scripts/danger/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(blockedRes.status, 403);
    const blockedJson = await blockedRes.json();
    assert.strictEqual(blockedJson.code, 'SCRIPT_DISALLOWED');

    // Manual override succeeds
    const manualRes = await fetch(`${baseUrl}/api/scripts/danger/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false, forceManual: true })
    });
    assert.strictEqual(manualRes.status, 200);
    const manualJson = await manualRes.json();
    assert.strictEqual(manualJson.ok, true);

    // Disable project via POST /api/config and verify PROJECT_DISABLED
    const cfgPost = await fetch(`${baseUrl}/api/config?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false })
    });
    assert.strictEqual(cfgPost.status, 200);
    const cfgJson = await cfgPost.json();
    assert.strictEqual(cfgJson.enabled, false);

    const disabledRun = await fetch(`${baseUrl}/api/scripts/dev/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(disabledRun.status, 403);
    const disabledJson = await disabledRun.json();
    assert.strictEqual(disabledJson.code, 'PROJECT_DISABLED');

    const cfgGet = await fetch(`${baseUrl}/api/config?project=${encodeURIComponent(projDir)}`);
    assert.strictEqual(cfgGet.status, 200);
    const cfgGetJson = await cfgGet.json();
    assert.strictEqual(cfgGetJson.enabled, false);
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
});
