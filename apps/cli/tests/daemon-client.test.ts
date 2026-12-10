import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DaemonClient, discoverDaemonPort } from '../src/daemon-client.ts';

function startMockServer(tag: string): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', tag }));
        return;
      }
      if (req.url?.startsWith('/api/scripts')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ scripts: [{ name: 'dev', tag }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, port: addr.port });
    });
  });
}

test('DaemonClient: dynamically follows daemon.json port updates across requests', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-client-dyn-'));
  const scriptdeckHome = path.join(tmpRoot, '.scriptdeck');
  const sidecarDir = path.join(tmpRoot, '.gemini', 'config', 'sidecars', 'scriptdeck');
  fs.mkdirSync(scriptdeckHome, { recursive: true });
  fs.mkdirSync(sidecarDir, { recursive: true });

  const s1 = await startMockServer('first');
  const s2 = await startMockServer('second');

  try {
    const primaryFile = path.join(scriptdeckHome, 'daemon.json');
    fs.writeFileSync(primaryFile, JSON.stringify({ port: s1.port, pid: 111 }), 'utf8');

    const client = new DaemonClient(null, { homeDir: tmpRoot, scriptdeckHome, env: {} });
    assert.strictEqual(client.port, s1.port);

    const r1 = (await client.getScripts()) as { scripts: Array<{ tag: string }> };
    assert.strictEqual(r1.scripts[0]?.tag, 'first');

    // Simulate daemon transition updating daemon.json while client (e.g. MCP) stays alive
    fs.writeFileSync(primaryFile, JSON.stringify({ port: s2.port, pid: 222 }), 'utf8');

    const r2 = (await client.getScripts()) as { scripts: Array<{ tag: string }> };
    assert.strictEqual(client.port, s2.port);
    assert.strictEqual(r2.scripts[0]?.tag, 'second');
  } finally {
    s1.server.close();
    s2.server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('DaemonClient: explicit port and SCRIPTDECK_PORT take precedence over daemon.json', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-client-ovr-'));
  const scriptdeckHome = path.join(tmpRoot, '.scriptdeck');
  fs.mkdirSync(scriptdeckHome, { recursive: true });
  fs.writeFileSync(path.join(scriptdeckHome, 'daemon.json'), JSON.stringify({ port: 54399 }), 'utf8');

  try {
    assert.strictEqual(discoverDaemonPort(41000, { homeDir: tmpRoot, scriptdeckHome, env: {} }), 41000);
    assert.strictEqual(discoverDaemonPort(null, { homeDir: tmpRoot, scriptdeckHome, env: { SCRIPTDECK_PORT: '42000' } }), 42000);
    assert.strictEqual(
      discoverDaemonPort(null, { homeDir: tmpRoot, scriptdeckHome, env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809' } }),
      54399
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('DaemonClient: ensureDaemonRunning spawns core with --singleton and strips ANTIGRAVITY_SIDECAR_WEB_PORT', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-client-spawn-'));
  const scriptdeckHome = path.join(tmpRoot, '.scriptdeck');
  fs.mkdirSync(scriptdeckHome, { recursive: true });

  const s1 = await startMockServer('spawned-singleton');
  let spawnedArgs: string[] = [];
  let spawnedEnv: Record<string, unknown> = {};
  let spawnedOpts: Record<string, unknown> = {};

  try {
    const client = new DaemonClient(null, {
      homeDir: tmpRoot,
      scriptdeckHome,
      env: { ANTIGRAVITY_SIDECAR_WEB_PORT: '49809' },
      pollDelayMs: 20,
      maxRetries: 15,
      spawnFn: (_exec: string, args: string[], opts: Record<string, unknown>) => {
        spawnedArgs = args;
        spawnedOpts = opts || {};
        spawnedEnv = (opts.env || {}) as Record<string, unknown>;
        setTimeout(() => {
          fs.writeFileSync(path.join(scriptdeckHome, 'daemon.json'), JSON.stringify({ port: s1.port, pid: 333 }), 'utf8');
        }, 30);
        return { unref: () => {} };
      }
    });

    const health = await client.ensureDaemonRunning(true);
    assert.strictEqual(health.status, 'ok');
    assert.strictEqual(health.tag, 'spawned-singleton');
    assert.ok(spawnedArgs.includes('--singleton'));
    assert.strictEqual(spawnedOpts.windowsHide, true);
    assert.strictEqual(spawnedOpts.detached, true);
    assert.strictEqual(spawnedEnv.SCRIPTDECK_ROLE, 'singleton');
    assert.strictEqual(spawnedEnv.ANTIGRAVITY_SIDECAR_WEB_PORT, undefined);
    assert.strictEqual(client.port, s1.port);
  } finally {
    s1.server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
