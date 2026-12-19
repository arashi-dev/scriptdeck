import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import WebSocket, { type RawData } from 'ws';
import { PackageWatcher } from '../src/package-watcher.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { NotificationService } from '../src/notification-service.ts';
import { ScriptRunnerServer } from '../src/server.ts';
import { ProjectResolver } from '../src/project-resolver.ts';
import { FavoritesStore } from '../src/favorites-store.ts';

function rawToStr(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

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
    port: 0
  });

  const port = await server.start();
  assert.ok(port > 0);

  try {
    // 1. GET /api/scripts
    const res = await fetch(`http://127.0.0.1:${port}/api/scripts`);
    assert.strictEqual(res.status, 200);
    const data = (await res.json()) as { scripts: Array<{ name: string }> };
    assert.ok(Array.isArray(data.scripts));
    assert.ok(data.scripts.some((s) => s.name === 'test'));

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
  const promptFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'prompt.ts');
  pkgWatcher.getPackageDataForDir = () => ({
    exists: true,
    name: 'test-app',
    scripts: {
      ask: 'dummy'
    },
    packageManager: { name: 'bun', command: 'bun', runArgs: [promptFixture] },
    rawPackageJson: null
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
  await new Promise<void>((r) => {
    ws.on('open', () => r());
  });

  const receivedInputEchoes: Array<{ scriptName?: string; data?: string }> = [];
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(rawToStr(data)) as { type?: string; scriptName?: string; data?: string };
      if (msg.type === 'input_echo') {
        receivedInputEchoes.push(msg);
      }
    } catch {}
  });

  try {
    // 1. Run script 'ask' via REST
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/run`, { method: 'POST' });
    assert.strictEqual(runRes.status, 200);

    // Wait until first run prints READY_FOR_INPUT
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        const readyCount = procMgr
          .getLogs('ask', pkgWatcher.workspaceDir)
          .filter((l) => l.text.includes('READY_FOR_INPUT')).length;
        if (readyCount >= 1) {
          clearInterval(check);
          resolve();
        }
      }, 30);
    });

    // 2. Send stdin via REST POST /api/scripts/ask/input
    const inputRes = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'y' })
    });
    assert.strictEqual(inputRes.status, 200);
    const inputJson = (await inputRes.json()) as { ok: boolean; success: boolean };
    assert.strictEqual(inputJson.ok, true);
    assert.strictEqual(inputJson.success, true);

    // Wait for WS input_echo
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (receivedInputEchoes.length > 0) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    assert.strictEqual(receivedInputEchoes[0]?.scriptName, 'ask');
    assert.strictEqual(receivedInputEchoes[0]?.data, 'y');

    // Wait for process to exit successfully
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        const state = procMgr.getOrCreateScriptState('ask', pkgWatcher.workspaceDir);
        if (state.status === 'success') {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    // 3. Test sending input via WebSocket for a second run
    const runRes2 = await fetch(`http://127.0.0.1:${port}/api/scripts/ask/run`, { method: 'POST' });
    assert.strictEqual(runRes2.status, 200);
    // Wait until second run prints READY_FOR_INPUT
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        const readyCount = procMgr
          .getLogs('ask', pkgWatcher.workspaceDir)
          .filter((l) => l.text.includes('READY_FOR_INPUT')).length;
        if (readyCount >= 2) {
          clearInterval(check);
          resolve();
        }
      }, 30);
    });

    ws.send(
      JSON.stringify({
        type: 'input',
        scriptName: 'ask',
        data: 'n'
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (receivedInputEchoes.length >= 2) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    assert.strictEqual(receivedInputEchoes[1]?.scriptName, 'ask');
    assert.strictEqual(receivedInputEchoes[1]?.data, 'n');

    // Wait for process to exit with code 1 (cancelled)
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        const state = procMgr.getOrCreateScriptState('ask', pkgWatcher.workspaceDir);
        if (state.exitCode === 1) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    ws.close();
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
  }
}, 30000);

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
  await new Promise<void>((r) => {
    ws.on('open', () => r());
  });

  const wsMessages: Array<{ type?: string }> = [];
  ws.on('message', (data) => {
    try {
      wsMessages.push(JSON.parse(rawToStr(data)) as { type?: string });
    } catch {}
  });

  try {
    // 1. Initial GET /api/scripts should have isFavorite: false
    const res1 = await fetch(`http://127.0.0.1:${port}/api/scripts?project=demo-app`);
    const json1 = (await res1.json()) as { scripts: Array<{ name: string; isFavorite: boolean }> };
    const buildItem1 = json1.scripts.find((s) => s.name === 'build');
    assert.ok(buildItem1);
    assert.strictEqual(buildItem1.isFavorite, false);

    // 2. Toggle 'build' favorite on
    const toggleRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/favorite?project=demo-app`, {
      method: 'POST'
    });
    assert.strictEqual(toggleRes.status, 200);
    const toggleJson = (await toggleRes.json()) as {
      ok: boolean;
      script: string;
      isFavorite: boolean;
      favorites: string[];
    };
    assert.strictEqual(toggleJson.ok, true);
    assert.strictEqual(toggleJson.script, 'build');
    assert.strictEqual(toggleJson.isFavorite, true);
    assert.deepStrictEqual(toggleJson.favorites, ['build']);

    // 3. GET /api/scripts now reflects isFavorite: true on 'build'
    const res2 = await fetch(`http://127.0.0.1:${port}/api/scripts?project=demo-app`);
    const json2 = (await res2.json()) as { scripts: Array<{ name: string; isFavorite: boolean }> };
    const buildItem2 = json2.scripts.find((s) => s.name === 'build');
    assert.strictEqual(buildItem2?.isFavorite, true);

    // 4. GET /api/favorites returns favorites list
    const favsRes = await fetch(`http://127.0.0.1:${port}/api/favorites?project=demo-app`);
    const favsJson = (await favsRes.json()) as { favorites: string[] };
    assert.deepStrictEqual(favsJson.favorites, ['build']);

    // 5. Explicitly unstar 'build' via POST body
    const unstarRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/favorite?project=demo-app`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFavorite: false })
    });
    const unstarJson = (await unstarRes.json()) as { isFavorite: boolean; favorites: string[] };
    assert.strictEqual(unstarJson.isFavorite, false);
    assert.deepStrictEqual(unstarJson.favorites, []);

    // 6. Batch update favorites via POST /api/favorites
    const batchRes = await fetch(`http://127.0.0.1:${port}/api/favorites?project=demo-app`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorites: ['test', 'lint'] })
    });
    const batchJson = (await batchRes.json()) as { ok: boolean; favorites: string[] };
    assert.strictEqual(batchJson.ok, true);
    assert.deepStrictEqual(batchJson.favorites, ['test', 'lint']);

    // Wait for WS broadcast
    await new Promise((r) => setTimeout(r, 100));
    const favChangedMsgs = wsMessages.filter((m) => m.type === 'favorites_changed');
    assert.ok(favChangedMsgs.length >= 3);

    ws.close();
    await new Promise<void>((r) => {
      ws.on('close', () => r());
    });
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: broadcasts needs_interaction status over WebSocket and includes in /api/scripts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-srv-test-'));
  const pkgJsonPath = path.join(tmpDir, 'package.json');
  fs.writeFileSync(
    pkgJsonPath,
    JSON.stringify({
      name: 'prompt-test-project',
      scripts: {
        'interactive-cli': 'node index.js'
      }
    })
  );

  const pkgWatcher = new PackageWatcher(tmpDir);
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager(tmpDir);
  const notif = new NotificationService();

  const resolver = new ProjectResolver(tmpDir, { geminiDir: path.join(tmpDir, '.gemini') });
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    projectResolver: resolver,
    port: 0
  });

  const port = await server.start();
  assert.ok(port > 0);

  const wsMessages: Array<{
    type?: string;
    scriptName?: string;
    project?: string;
    statusInfo?: { status: string };
  }> = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
  await new Promise<void>((resolve) => {
    ws.on('open', () => resolve());
  });
  ws.on('message', (data) => {
    try {
      wsMessages.push(JSON.parse(rawToStr(data)) as (typeof wsMessages)[number]);
    } catch {}
  });

  try {
    // Simulate script transition to needs_interaction
    const state = procMgr.getOrCreateScriptState('interactive-cli', 'prompt-test-project');
    state.status = 'running';
    procMgr.evaluatePromptHooks('interactive-cli', 'Confirm deploy? [y/N] ', state, 'prompt-test-project');

    // Wait for WS message
    await new Promise((r) => setTimeout(r, 100));

    const statusMsg = wsMessages.find((m) => m.type === 'status' && m.scriptName === 'interactive-cli');
    assert.ok(statusMsg, 'should have received WS status message');
    assert.strictEqual(statusMsg.statusInfo?.status, 'needs_interaction');
    assert.strictEqual(statusMsg.project, 'prompt-test-project');

    // Check GET /api/scripts
    const res = await fetch(`http://127.0.0.1:${port}/api/scripts?project=prompt-test-project`);
    const data = (await res.json()) as {
      scripts: Array<{ name: string; status: string; prompt: string | null }>;
    };
    const cliItem = data.scripts.find((s) => s.name === 'interactive-cli');
    assert.ok(cliItem);
    assert.strictEqual(cliItem.status, 'needs_interaction');
    assert.strictEqual(cliItem.prompt, 'Confirm deploy? [y/N]');

    ws.close();
    await new Promise<void>((r) => {
      ws.on('close', () => r());
    });
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: shares script status, logs, and /api/ps across project label and absolute path', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-alias-test-'));
  const projLabel = path.basename(tmpDir);
  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.ts');
  fs.writeFileSync(
    path.join(tmpDir, 'package.json'),
    JSON.stringify({
      name: projLabel,
      scripts: { dev: `bun "${sleepFixture.replace(/\\/g, '/')}"` }
    })
  );

  const pkgWatcher = new PackageWatcher(tmpDir);
  const procMgr = new ProcessManager(tmpDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 58891
  });
  server.projectResolver.projectMap.set(projLabel.toLowerCase(), server.projectResolver.normalizeDiskPath(tmpDir) || tmpDir);

  const port = await server.start();

  try {
    // 1. UI launches script using project label
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(projLabel)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(runRes.status, 200);
    const runJson = (await runRes.json()) as { status: string; pid: number };
    assert.strictEqual(runJson.status, 'running');

    // 2. MCP/CLI queries using absolute path and must observe running status & pid
    const listRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(tmpDir)}`);
    const listJson = (await listRes.json()) as { scripts: Array<{ name: string; status: string; pid: number }> };
    const devItem = listJson.scripts.find((s) => s.name === 'dev');
    assert.ok(devItem);
    assert.strictEqual(devItem.status, 'running');
    assert.strictEqual(devItem.pid, runJson.pid);

    // 3. Re-running via absolute path must NOT spawn duplicate process
    const runDupRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(tmpDir)}`, {
      method: 'POST'
    });
    const runDupJson = (await runDupRes.json()) as { pid: number };
    assert.strictEqual(runDupJson.pid, runJson.pid);

    // 4. GET /api/ps exposes the active script
    const psRes = await fetch(`http://127.0.0.1:${port}/api/ps`);
    const psJson = (await psRes.json()) as { scripts: Array<{ name: string; pid: number }> };
    assert.ok(psJson.scripts.some((s) => s.name === 'dev' && s.pid === runJson.pid));

    // 5. Stopping via absolute path stops the UI-launched process
    const stopRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/stop?project=${encodeURIComponent(tmpDir)}`, {
      method: 'POST'
    });
    const stopJson = (await stopRes.json()) as { stopped: boolean };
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

  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.ts');
  fs.writeFileSync(path.join(defaultDir, 'package.json'), JSON.stringify({ name: 'default-host', scripts: {} }));
  fs.writeFileSync(
    path.join(targetDir, 'package.json'),
    JSON.stringify({
      name: 'target-app',
      scripts: { dev: `bun "${sleepFixture.replace(/\\/g, '/')}"` }
    })
  );

  const pkgWatcher = new PackageWatcher(defaultDir);
  const procMgr = new ProcessManager(defaultDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });
  server.projectResolver.projectMap.set('target-app', server.projectResolver.normalizeDiskPath(targetDir) || targetDir);

  const port = await server.start();
  const isCaseInsensitiveOs = process.platform === 'win32' || process.platform === 'darwin';
  const expectedDir = isCaseInsensitiveOs
    ? fs.realpathSync.native(targetDir)
    : path.normalize(targetDir);
  const fileUri =
    process.platform === 'win32'
      ? `file:///${expectedDir.toLowerCase().replace(/\\/g, '/').replace(/^([a-z]):/i, (_m, d: string) => `${d.toLowerCase()}%3A`)}`
      : pathToFileURL(expectedDir).href;
  const variantPath = isCaseInsensitiveOs ? expectedDir.toLowerCase() : expectedDir;

  try {
    // 1. Discover scripts via file:// URI and check canonical dir
    const listUriRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(fileUri)}`);
    assert.strictEqual(listUriRes.status, 200);
    const listUriJson = (await listUriRes.json()) as { dir: string; scripts: Array<{ name: string }> };
    assert.strictEqual(listUriJson.dir, expectedDir);
    assert.ok(listUriJson.scripts.some((s) => s.name === 'dev'));

    // 2. Run via file:// URI
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/dev/run?project=${encodeURIComponent(fileUri)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(runRes.status, 200);
    const runJson = (await runRes.json()) as { dir: string; status: string; pid: number };
    assert.strictEqual(runJson.dir, expectedDir);
    assert.strictEqual(runJson.status, 'running');

    // 3. Query via lowercased path and label; both observe the same running PID
    for (const alias of [variantPath, 'target-app']) {
      const checkRes = await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(alias)}`);
      const checkJson = (await checkRes.json()) as {
        dir: string;
        scripts: Array<{ name: string; status: string; pid: number }>;
      };
      assert.strictEqual(checkJson.dir, expectedDir);
      const devItem = checkJson.scripts.find((s) => s.name === 'dev');
      assert.strictEqual(devItem?.status, 'running');
      assert.strictEqual(devItem?.pid, runJson.pid);
    }

    // 4. Stop via lowercased variant
    const stopRes = await fetch(
      `http://127.0.0.1:${port}/api/scripts/dev/stop?project=${encodeURIComponent(variantPath)}`,
      { method: 'POST' }
    );
    const stopJson = (await stopRes.json()) as { stopped: boolean };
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
  const sleepFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sleep.ts');
  const echoFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'echo.ts');

  fs.writeFileSync(
    path.join(projDir, 'package.json'),
    JSON.stringify({
      name: 'alpha-service',
      scripts: {
        dev: `bun "${sleepFixture.replace(/\\/g, '/')}"`,
        failTask: 'node -e "process.exit(2)"',
        echoTask: `bun "${echoFixture.replace(/\\/g, '/')}"`
      }
    })
  );

  const pkgWatcher = new PackageWatcher(projDir);
  const procMgr = new ProcessManager(projDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });
  const canonicalDir = server.projectResolver.normalizeDiskPath(projDir) || projDir;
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
      const checkJson = (await checkRes.json()) as { scripts: Array<{ name: string; status: string }> };
      const item = checkJson.scripts.find((s) => s.name === 'failTask');
      if (item && item.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 100));
    }

    // 2. New WS connection must receive sync snapshot containing canonical dir and alias labels
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const msgs: Array<{
      type?: string;
      projects?: unknown[];
      statuses?: Array<{ name: string; dir: string; labels: string[] }>;
      scriptName?: string;
      statusInfo?: { status: string };
      labels?: string[];
    }> = [];
    ws.on('message', (d) => {
      try {
        msgs.push(JSON.parse(rawToStr(d)) as (typeof msgs)[number]);
      } catch {}
    });
    await new Promise<void>((r) => {
      ws.on('open', () => r());
    });
    await new Promise((r) => setTimeout(r, 100));

    const syncMsg = msgs.find((m) => m.type === 'sync');
    assert.ok(syncMsg, 'WS must send initial sync snapshot');
    assert.ok(Array.isArray(syncMsg.projects));
    const failedEntry = syncMsg.statuses?.find((s) => s.name === 'failTask');
    assert.ok(failedEntry, 'sync snapshot must include failed script');
    assert.strictEqual(failedEntry.dir, canonicalDir);
    assert.ok(failedEntry.labels.includes('Alpha Display'));

    // 3. Reset failed script status back to idle and verify WS broadcast
    const resetRes = await fetch(`${baseUrl}/api/scripts/failTask/reset?project=${encodeURIComponent('Alpha Display')}`, {
      method: 'POST'
    });
    const resetJson = (await resetRes.json()) as { reset: boolean };
    assert.strictEqual(resetJson.reset, true);
    await new Promise((r) => setTimeout(r, 80));
    const resetBroadcast = msgs.find(
      (m) => m.type === 'status' && m.scriptName === 'failTask' && m.statusInfo?.status === 'idle'
    );
    assert.ok(resetBroadcast, 'reset must broadcast idle status');
    assert.ok(resetBroadcast.labels?.includes('Alpha Display'));

    // 4. Start dev and test atomic restart + stop-all
    const runRes = await fetch(`${baseUrl}/api/scripts/dev/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    const runJson = (await runRes.json()) as { pid: number };
    await new Promise((r) => setTimeout(r, 150));

    const restartRes = await fetch(`${baseUrl}/api/scripts/dev/restart?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    const restartJson = (await restartRes.json()) as { status: string; pid: number };
    assert.strictEqual(restartJson.status, 'running');
    assert.notStrictEqual(restartJson.pid, runJson.pid);

    await new Promise((r) => setTimeout(r, 150));
    const stopAllRes = await fetch(`${baseUrl}/api/stop-all?project=${encodeURIComponent('Alpha Display')}`, {
      method: 'POST'
    });
    const stopAllJson = (await stopAllRes.json()) as { ok: boolean; stoppedScripts: string[] };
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
    const scriptsJson = (await scriptsRes.json()) as {
      enabled: boolean;
      hasConfigFile: boolean;
      scripts: Array<{
        name: string;
        allowed: boolean;
        allowedSource: string;
        detach: boolean;
        description: string;
      }>;
    };
    assert.strictEqual(scriptsJson.enabled, true);
    assert.strictEqual(scriptsJson.hasConfigFile, true);
    const devItem = scriptsJson.scripts.find((s) => s.name === 'dev');
    const dangerItem = scriptsJson.scripts.find((s) => s.name === 'danger');
    assert.strictEqual(devItem?.allowed, true);
    assert.strictEqual(devItem?.detach, true);
    assert.strictEqual(devItem?.description, 'Local server');
    assert.strictEqual(dangerItem?.allowed, false);
    assert.strictEqual(dangerItem?.allowedSource, 'explicit');

    // Disallowed script rejected without forceManual
    const blockedRes = await fetch(`${baseUrl}/api/scripts/danger/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(blockedRes.status, 403);
    const blockedJson = (await blockedRes.json()) as { code: string };
    assert.strictEqual(blockedJson.code, 'SCRIPT_DISALLOWED');

    // Manual override succeeds
    const manualRes = await fetch(`${baseUrl}/api/scripts/danger/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false, forceManual: true })
    });
    assert.strictEqual(manualRes.status, 200);
    const manualJson = (await manualRes.json()) as { ok: boolean };
    assert.strictEqual(manualJson.ok, true);

    // Disable project via POST /api/config and verify PROJECT_DISABLED
    const cfgPost = await fetch(`${baseUrl}/api/config?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false })
    });
    assert.strictEqual(cfgPost.status, 200);
    const cfgJson = (await cfgPost.json()) as { enabled: boolean };
    assert.strictEqual(cfgJson.enabled, false);

    const disabledRun = await fetch(`${baseUrl}/api/scripts/dev/run?project=${encodeURIComponent(projDir)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(disabledRun.status, 403);
    const disabledJson = (await disabledRun.json()) as { code: string };
    assert.strictEqual(disabledJson.code, 'PROJECT_DISABLED');

    const cfgGet = await fetch(`${baseUrl}/api/config?project=${encodeURIComponent(projDir)}`);
    assert.strictEqual(cfgGet.status, 200);
    const cfgGetJson = (await cfgGet.json()) as { enabled: boolean };
    assert.strictEqual(cfgGetJson.enabled, false);
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
});

test('ScriptRunnerServer: propagates exposed ports through /api/ps, /api/scripts, WebSocket STATUS and SYNC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-srv-ports-'));
  const srvScript = path.join(tmpDir, 'serve.ts');
  fs.writeFileSync(
    srvScript,
    `import http from 'node:http';
import net from 'node:net';
const s = net.createServer();
s.listen(0, '127.0.0.1', () => {
  const a = s.address();
  if (a && typeof a === 'object') console.log('ws://127.0.0.1:' + a.port);
});
setInterval(() => {}, 1000);
`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(tmpDir, 'package.json'),
    JSON.stringify({
      name: 'port-srv-test',
      scripts: {
        dev: `bun run ${JSON.stringify(srvScript)}`
      }
    }),
    'utf8'
  );

  const pkgWatcher = new PackageWatcher(tmpDir);
  pkgWatcher.readPackageJson();
  const procMgr = new ProcessManager(tmpDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });

  const port = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const wsMessages: Array<{ type?: string; statusInfo?: { ports?: Array<{ display: string }> } }> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    await new Promise<void>((resolve) => {
      ws.on('open', () => resolve());
    });
    ws.on('message', (raw) => {
      try {
        wsMessages.push(JSON.parse(rawToStr(raw)) as (typeof wsMessages)[number]);
      } catch {}
    });

    const runRes = await fetch(`${baseUrl}/api/scripts/dev/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usePty: false })
    });
    assert.strictEqual(runRes.status, 200);

    const deadline = Date.now() + 8000;
    let boundDisplay = '';
    while (Date.now() < deadline) {
      await procMgr.refreshPorts();
      const psRes = await fetch(`${baseUrl}/api/ps`);
      const psJson = (await psRes.json()) as { scripts: Array<{ name: string; ports?: Array<{ display: string }> }> };
      const devPs = psJson.scripts.find((s) => s.name === 'dev');
      if (devPs && Array.isArray(devPs.ports) && devPs.ports.length > 0) {
        boundDisplay = devPs.ports[0]?.display || '';
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    assert.ok(boundDisplay.startsWith('ws://127.0.0.1:'), `Expected ws:// endpoint, got: ${boundDisplay}`);

    // /api/scripts also returns ports
    const scriptsRes = await fetch(`${baseUrl}/api/scripts`);
    const scriptsJson = (await scriptsRes.json()) as { scripts: Array<{ name: string; ports?: Array<{ display: string }> }> };
    const devScript = scriptsJson.scripts.find((s) => s.name === 'dev');
    assert.strictEqual(devScript?.ports?.[0]?.display, boundDisplay);

    // WebSocket STATUS event received the port update
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(
      wsMessages.some(
        (m) => m.type === 'status' && m.statusInfo?.ports?.some((p) => p.display === boundDisplay)
      ),
      'Expected WebSocket status broadcast to contain exposed port'
    );

    // Fresh WebSocket SYNC snapshot includes current ports
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const syncMsg = await new Promise<{ type?: string; statuses?: Array<{ name: string; ports?: Array<{ display: string }> }> }>((resolve) => {
      ws2.on('message', (raw) => {
        const parsed = JSON.parse(rawToStr(raw)) as { type?: string; statuses?: Array<{ name: string; ports?: Array<{ display: string }> }> };
        if (parsed.type === 'sync') resolve(parsed);
      });
    });
    assert.strictEqual(
      syncMsg.statuses?.find((s) => s.name === 'dev')?.ports?.[0]?.display,
      boundDisplay
    );

    ws.close();
    ws2.close();
  } finally {
    await procMgr.stopAll();
    pkgWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});

test('ScriptRunnerServer: answers app ping with pong and terminates unresponsive WS clients', async () => {
  const pkgWatcher = new PackageWatcher(process.cwd());
  const procMgr = new ProcessManager(process.cwd());
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0,
    wsHeartbeatIntervalMs: 50
  });

  const port = await server.start();
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const pongPromise = new Promise<{ type?: string; ts?: number }>((resolve) => {
      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(rawToStr(raw)) as { type?: string; ts?: number };
          if (parsed.type === 'pong') resolve(parsed);
        } catch {}
      });
    });

    ws.send(JSON.stringify({ type: 'ping' }));
    const pong = await pongPromise;
    assert.strictEqual(pong.type, 'pong');
    assert.ok(typeof pong.ts === 'number');

    // Connect a raw TCP WebSocket client that ignores server ping frames
    const rawKey = crypto.randomBytes(16).toString('base64');
    const silentSocket = net.connect(port, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      silentSocket.once('connect', () => {
        silentSocket.write(
          `GET /api/stream HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${rawKey}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      silentSocket.once('data', () => resolve());
      silentSocket.once('error', reject);
    });

    const closedPromise = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1500);
      silentSocket.once('close', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });

    const wasTerminated = await closedPromise;
    assert.strictEqual(wasTerminated, true);
    assert.strictEqual(ws.readyState, WebSocket.OPEN);
    silentSocket.destroy();
    ws.close();
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
  }
});

test('ScriptRunnerServer: broadcasts projects_changed and watches newly added project manifests', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-srv-proj-reg-'));
  const geminiDir = path.join(tmpRoot, '.gemini');
  const mainDir = path.join(tmpRoot, 'MainApp');
  const newProjDir = path.join(tmpRoot, 'LateApp');
  fs.mkdirSync(path.join(geminiDir, 'config', 'projects'), { recursive: true });
  fs.mkdirSync(mainDir, { recursive: true });
  fs.mkdirSync(newProjDir, { recursive: true });
  fs.writeFileSync(path.join(mainDir, 'package.json'), JSON.stringify({ name: 'main-app', scripts: {} }));
  fs.writeFileSync(path.join(newProjDir, 'package.json'), JSON.stringify({ name: 'late-app', scripts: { dev: 'vite' } }));

  const resolver = new ProjectResolver(mainDir, { geminiDir });
  const pkgWatcher = new PackageWatcher(mainDir);
  const procMgr = new ProcessManager(mainDir);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    projectResolver: resolver,
    port: 0
  });

  const port = await server.start();
  resolver.startWatching();

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const msgs: Array<{ type?: string; projects?: Array<{ dir: string }>; dir?: string }> = [];
    ws.on('message', (raw) => {
      try {
        msgs.push(JSON.parse(rawToStr(raw)) as (typeof msgs)[number]);
      } catch {}
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    await new Promise((r) => setTimeout(r, 80));
    fs.writeFileSync(
      path.join(geminiDir, 'projects.json'),
      JSON.stringify({ projects: { [newProjDir]: 'Late Display' } })
    );

    const expectedNewDir = resolver.normalizeDiskPath(newProjDir) || newProjDir;
    for (let i = 0; i < 40; i++) {
      if (msgs.some((m) => m.type === 'projects_changed' && m.projects?.some((p) => p.dir === expectedNewDir))) {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(
      msgs.some((m) => m.type === 'projects_changed' && m.projects?.some((p) => p.dir === expectedNewDir)),
      'Expected projects_changed broadcast with new project'
    );

    // Newly watched project should also emit scripts_changed on package.json edit
    fs.writeFileSync(
      path.join(newProjDir, 'package.json'),
      JSON.stringify({ name: 'late-app', scripts: { dev: 'vite', build: 'tsc' } })
    );
    for (let i = 0; i < 40; i++) {
      if (msgs.some((m) => m.type === 'scripts_changed' && m.dir === expectedNewDir)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(
      msgs.some((m) => m.type === 'scripts_changed' && m.dir === expectedNewDir),
      'Expected scripts_changed for newly registered project'
    );

    ws.close();
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: /api/events SSE streams sync, broadcasts, and cleans up disconnected clients', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-sse-test-'));
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ name: 'sse-app', scripts: { hello: 'echo sse-ok' } }));
  const pkgWatcher = new PackageWatcher(tmpRoot);
  const procMgr = new ProcessManager(tmpRoot);
  const notif = new NotificationService();
  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });
  const port = await server.start();

  try {
    const events: Array<{ type?: string; scriptName?: string; favorite?: boolean }> = [];
    const sseReq = http.get(`http://127.0.0.1:${port}/api/events`);
    const sseRes = await new Promise<http.IncomingMessage>((resolve, reject) => {
      sseReq.once('response', resolve);
      sseReq.once('error', reject);
    });
    assert.strictEqual(sseRes.statusCode, 200);
    assert.ok(String(sseRes.headers['content-type'] || '').includes('text/event-stream'));

    let buffer = '';
    sseRes.setEncoding('utf8');
    sseRes.on('data', (chunk: string) => {
      buffer += chunk;
      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) {
            try {
              events.push(JSON.parse(line.slice(6)) as (typeof events)[number]);
            } catch {}
          }
        }
        sepIdx = buffer.indexOf('\n\n');
      }
    });

    for (let i = 0; i < 30 && !events.some((e) => e.type === 'sync'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(events.some((e) => e.type === 'sync'), 'Expected initial sync event over SSE');
    assert.strictEqual(server.sseClients.size, 1);

    server.broadcast({ type: 'status', scriptName: 'hello' });
    for (let i = 0; i < 30 && !events.some((e) => e.type === 'status' && e.scriptName === 'hello'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(events.some((e) => e.type === 'status' && e.scriptName === 'hello'));

    sseReq.destroy();
    for (let i = 0; i < 30 && server.sseClients.size > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.strictEqual(server.sseClients.size, 0);
  } finally {
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ScriptRunnerServer: tracks lastActiveProject on authoritative calls and exposes it in /api/projects and sync', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-last-active-'));
  const defaultDir = path.join(tmpRoot, 'default-ws');
  const projA = path.join(tmpRoot, 'proj-a');
  const projB = path.join(tmpRoot, 'proj-b');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });
  fs.writeFileSync(path.join(defaultDir, 'package.json'), JSON.stringify({ name: 'default-ws', scripts: { dev: 'echo def' } }));
  fs.writeFileSync(path.join(projA, 'package.json'), JSON.stringify({ name: 'proj-a', scripts: { dev: 'echo a' } }));
  fs.writeFileSync(path.join(projB, 'package.json'), JSON.stringify({ name: 'proj-b', scripts: { dev: 'echo b' } }));

  const pkgWatcher = new PackageWatcher(defaultDir);
  const procMgr = new ProcessManager(defaultDir);
  const notif = new NotificationService();
  const resolver = new ProjectResolver(defaultDir, { geminiDir: path.join(tmpRoot, '.gemini') });
  resolver._addProjectAlias('ProjA', projA);
  resolver._addProjectAlias('ProjB', projB);

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    projectResolver: resolver,
    port: 0
  });
  const port = await server.start();

  try {
    // 1. Initially null
    const initialRes = await fetch(`http://127.0.0.1:${port}/api/projects`);
    const initialJson = (await initialRes.json()) as { projects: unknown[]; lastActiveProject: { dir: string } | null };
    assert.strictEqual(initialJson.lastActiveProject, null);

    // 2. Non-authoritative fallback call (no ?project=) leaves lastActiveProject null
    await fetch(`http://127.0.0.1:${port}/api/scripts`);
    const afterFallback = (await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()) as {
      lastActiveProject: { dir: string } | null;
    };
    assert.strictEqual(afterFallback.lastActiveProject, null);

    // 3. Authoritative call updates lastActiveProject
    await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(projA)}`);
    const afterA = (await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()) as {
      lastActiveProject: { dir: string; labels: string[]; updatedAt: number } | null;
    };
    assert.ok(afterA.lastActiveProject);
    assert.strictEqual(afterA.lastActiveProject.dir.toLowerCase(), fs.realpathSync.native(projA).toLowerCase());
    assert.ok(typeof afterA.lastActiveProject.updatedAt === 'number');

    // 4. Subsequent non-authoritative call preserves ProjA
    await fetch(`http://127.0.0.1:${port}/api/scripts`);
    const afterUnscoped = (await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()) as {
      lastActiveProject: { dir: string } | null;
    };
    assert.strictEqual(afterUnscoped.lastActiveProject?.dir.toLowerCase(), fs.realpathSync.native(projA).toLowerCase());

    // 5. Passive Sidecar UI browse header does not overwrite lastActiveProject
    await fetch(`http://127.0.0.1:${port}/api/scripts?project=${encodeURIComponent(projB)}`, {
      headers: { 'X-ScriptDeck-Source': 'ui-browse' }
    });
    const afterBrowse = (await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()) as {
      lastActiveProject: { dir: string } | null;
    };
    assert.strictEqual(afterBrowse.lastActiveProject?.dir.toLowerCase(), fs.realpathSync.native(projA).toLowerCase());

    // 6. SSE initial sync event includes lastActiveProject
    const sseReq = http.get(`http://127.0.0.1:${port}/api/events`);
    const syncEvent = await new Promise<{ type?: string; lastActiveProject?: { dir: string } | null }>((resolve, reject) => {
      sseReq.once('error', reject);
      sseReq.once('response', (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buf += chunk;
          let idx = buf.indexOf('\n\n');
          while (idx !== -1) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            for (const line of block.split('\n')) {
              if (line.startsWith('data: ')) {
                sseReq.destroy();
                resolve(JSON.parse(line.slice(6)) as { type?: string; lastActiveProject?: { dir: string } | null });
                return;
              }
            }
            idx = buf.indexOf('\n\n');
          }
        });
      });
    });
    assert.strictEqual(syncEvent.type, 'sync');
    assert.strictEqual(syncEvent.lastActiveProject?.dir.toLowerCase(), fs.realpathSync.native(projA).toLowerCase());
  } finally {
    resolver.stopWatching();
    pkgWatcher.stopWatching();
    await server.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
