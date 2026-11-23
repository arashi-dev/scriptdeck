import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { ScriptDiscoveryRegistry } from '../src/discovery/registry.js';

test('ScriptDiscoveryRegistry: discovers node scripts via NodeProvider', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-test-'));
  const pkgPath = path.join(tmpDir, 'package.json');

  fs.writeFileSync(pkgPath, JSON.stringify({
    name: 'sample-app',
    packageManager: 'pnpm@9.0.0',
    scripts: {
      build: 'tsc -b',
      start: 'node dist/index.js'
    }
  }, null, 2));

  const registry = new ScriptDiscoveryRegistry();
  const scripts = registry.discover(tmpDir);

  assert.strictEqual(scripts.length, 2);
  const buildScript = scripts.find(s => s.name === 'build');
  assert.ok(buildScript);
  assert.strictEqual(buildScript.runner, 'pnpm');
  assert.strictEqual(buildScript.source, 'package.json');
  assert.strictEqual(buildScript.rawCommand, 'tsc -b');
  assert.strictEqual(buildScript.command, 'pnpm run build');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
