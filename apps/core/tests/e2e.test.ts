import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket, { type RawData } from 'ws';
import { PackageWatcher } from '../src/package-watcher.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { NotificationService, type NotifyPayload } from '../src/notification-service.ts';
import { ScriptRunnerServer } from '../src/server.ts';

function rawToStr(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

test('End-to-end: concurrent script execution, WS log streaming, and notifications', async () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-e2e-'));
  fs.writeFileSync(
    path.join(fixtureDir, 'package.json'),
    JSON.stringify({
      name: 'e2e-fixture',
      packageManager: 'npm@10.0.0',
      scripts: {
        build: 'bun -e "console.log(\'Build completed\')"'
      }
    }),
    'utf8'
  );

  const pkgWatcher = new PackageWatcher(fixtureDir);
  pkgWatcher.readPackageJson();

  const procMgr = new ProcessManager(fixtureDir);
  let notificationDispatched: ({ scriptName: string } & NotifyPayload) | null = null;
  const notif = new NotificationService();
  notif.notify = (scriptName: string, exitInfo: NotifyPayload) => {
    notificationDispatched = { scriptName, ...exitInfo };
    return true;
  };

  const server = new ScriptRunnerServer({
    packageWatcher: pkgWatcher,
    processManager: procMgr,
    notificationService: notif,
    port: 0
  });

  const port = await server.start();

  try {
    // 1. Connect WebSocket client
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream`);
    const receivedLogs: Array<{ entry: { text: string } }> = [];

    await new Promise<void>((resolve) => {
      ws.on('open', () => resolve());
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(rawToStr(data)) as { type?: string; entry?: { text: string } };
        if (msg.type === 'log' && msg.entry) {
          receivedLogs.push({ entry: msg.entry });
        }
      } catch {}
    });

    // 2. Run 'build' script via REST API
    const runRes = await fetch(`http://127.0.0.1:${port}/api/scripts/build/run`, {
      method: 'POST'
    });
    assert.strictEqual(runRes.status, 200);
    const runData = (await runRes.json()) as { ok: boolean };
    assert.strictEqual(runData.ok, true);

    // 3. Wait for process exit event
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (notificationDispatched) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    // Verify notification was sent with duration and status
    const dispatched = notificationDispatched as { scriptName: string } & NotifyPayload | null;
    assert.ok(dispatched);
    assert.strictEqual(dispatched.scriptName, 'build');
    assert.strictEqual(dispatched.status, 'success');
    assert.strictEqual(dispatched.exitCode, 0);

    // Verify WebSocket captured log entries
    assert.ok(receivedLogs.length > 0);
    const buildLogText = receivedLogs.map((l) => l.entry.text).join('');
    assert.ok(buildLogText.includes('Build completed'));

    ws.close();
  } finally {
    await procMgr.stopAll();
    await server.stop();
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});
