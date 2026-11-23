import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { ScriptRunnerServer } from '../src/server.js';
import { ProcessManager } from '../src/process-manager.js';
import { PackageWatcher } from '../src/package-watcher.js';
import { NotificationService } from '../src/notification-service.js';
import { ScriptDiscoveryRegistry } from '../src/discovery/registry.js';

test('ScriptRunnerServer: exposes multi-ecosystem scripts with runner and source', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-eco-server-'));

  // Create Rust project files
  fs.writeFileSync(path.join(tmpDir, 'Cargo.toml'), '[package]\nname = "my-rust-crate"\nversion = "0.1.0"\n');

  // Create Python pyproject.toml
  fs.writeFileSync(path.join(tmpDir, 'pyproject.toml'), `
[project.scripts]
serve = "api:run"
`);

  const packageWatcher = new PackageWatcher(tmpDir);
  const processManager = new ProcessManager(tmpDir);
  const notificationService = new NotificationService({ notify: () => {} });
  const discoveryRegistry = new ScriptDiscoveryRegistry();

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    discoveryRegistry,
    port: 0
  });

  const port = await server.start();

  try {
    const res = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/scripts`, (r) => {
        let data = '';
        r.on('data', chunk => data += chunk);
        r.on('end', () => resolve({ statusCode: r.statusCode, body: JSON.parse(data) }));
      }).on('error', reject);
    });

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.scripts));

    const cargoRun = res.body.scripts.find(s => s.name === 'run');
    assert.ok(cargoRun, 'Expected cargo run script');
    assert.strictEqual(cargoRun.runner, 'cargo');
    assert.strictEqual(cargoRun.source, 'Cargo.toml');
    assert.strictEqual(cargoRun.command, 'cargo run');

    const pyServe = res.body.scripts.find(s => s.name === 'serve');
    assert.ok(pyServe, 'Expected python serve script');
    assert.strictEqual(pyServe.runner, 'python');
    assert.strictEqual(pyServe.source, 'pyproject.toml');
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
