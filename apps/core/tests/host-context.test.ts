import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createConversationProjectResolver, discoverLsEndpoints } from '../src/host-context.ts';
import { SidecarBridgeServer } from '../src/bridge-server.ts';

test('discoverLsEndpoints: prefers loopback env vars and filters non-loopback or dead hub PIDs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-host-ctx-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'hub_alive.json'),
      JSON.stringify({ pid: process.pid, httpPort: 54329, csrfToken: 'hub-csrf-alive' })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'hub_dead.json'),
      JSON.stringify({ pid: 999999, httpPort: 54330, csrfToken: 'hub-csrf-dead' })
    );

    const endpoints = discoverLsEndpoints({
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:54328',
        ANTIGRAVITY_CSRF_TOKEN: 'env-csrf'
      },
      daemonDir: tmpDir
    });

    assert.strictEqual(endpoints[0]?.source, 'env');
    assert.strictEqual(endpoints[0]?.port, 54328);
    assert.ok(endpoints.some((e) => e.source === 'hub' && e.port === 54329));
    assert.strictEqual(endpoints.some((e) => e.port === 54330), false);

    // Rejects non-loopback env address
    const nonLoopback = discoverLsEndpoints({
      env: {
        ANTIGRAVITY_LS_ADDRESS: 'example.com:443',
        ANTIGRAVITY_CSRF_TOKEN: 'secret'
      },
      daemonDir: path.join(tmpDir, 'missing')
    });
    assert.strictEqual(nonLoopback.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createConversationProjectResolver: calls GetConversation, extracts metadata.projectId, and caches results', async () => {
  let calls = 0;
  let capturedHeaders: http.IncomingHttpHeaders = {};
  let capturedBody = '';

  const mockLs = http.createServer((req, res) => {
    calls += 1;
    capturedHeaders = req.headers;
    req.setEncoding('utf8');
    let body = '';
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      capturedBody = body;
      if (req.url === '/product.v1.ConversationService/GetConversation') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'conv-123',
            metadata: { projectId: '7efe89ae-9e35-4bf1-9a96-03f05ec2b6fa' }
          })
        );
      } else {
        res.writeHead(404);
        res.end();
      }
    });
  });

  await new Promise<void>((resolve) => mockLs.listen(0, '127.0.0.1', () => resolve()));
  const lsPort = (mockLs.address() as AddressInfo).port;

  try {
    const resolver = createConversationProjectResolver({
      env: {
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${lsPort}`,
        ANTIGRAVITY_CSRF_TOKEN: 'test-csrf'
      },
      daemonDir: path.join(os.tmpdir(), 'scriptdeck-nonexistent-daemon-dir')
    });

    assert.strictEqual(await resolver('../bad-id'), null);
    assert.strictEqual(calls, 0);

    const first = await resolver('conv-123');
    const second = await resolver('conv-123');
    assert.strictEqual(first, '7efe89ae-9e35-4bf1-9a96-03f05ec2b6fa');
    assert.strictEqual(second, '7efe89ae-9e35-4bf1-9a96-03f05ec2b6fa');
    assert.strictEqual(calls, 1);
    assert.strictEqual(capturedHeaders['connect-protocol-version'], '1');
    assert.strictEqual(capturedHeaders['x-antigravity-csrf-token'], 'test-csrf');
    assert.deepStrictEqual(JSON.parse(capturedBody), { conversationId: 'conv-123' });
  } finally {
    await new Promise<void>((resolve) => mockLs.close(() => resolve()));
  }
});

test('SidecarBridgeServer: injects __SCRIPTDECK_HOST_PROJECT_ID__ from conversationId unless ?project= is explicit', async () => {
  const resolvedIds: string[] = [];
  const bridge = new SidecarBridgeServer({
    port: 0,
    getTargetPort: () => null,
    getSidecarUiHtml: () => '<!doctype html><html><head></head><body><div id="app"></div></body></html>',
    resolveConversationProjectId: async (id) => {
      resolvedIds.push(id);
      return id === 'conv-a' ? 'proj-uuid-<safe>' : null;
    }
  });
  const port = await bridge.start();

  try {
    const htmlWithConv = await (await fetch(`http://127.0.0.1:${port}/?token=x&conversationId=conv-a`)).text();
    assert.ok(htmlWithConv.includes('window.__SCRIPTDECK_HOST_PROJECT_ID__ = "proj-uuid-\\u003csafe>";'));

    const htmlWithExplicitProject = await (
      await fetch(`http://127.0.0.1:${port}/?project=E:/repo&conversationId=conv-b`)
    ).text();
    assert.strictEqual(htmlWithExplicitProject.includes('__SCRIPTDECK_HOST_PROJECT_ID__'), false);
    assert.deepStrictEqual(resolvedIds, ['conv-a']);
  } finally {
    await bridge.stop();
  }
});
