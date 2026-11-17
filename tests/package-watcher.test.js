import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { PackageWatcher } from '../src/package-watcher.js';

test('package-watcher: reads scripts and detects updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-test-'));
  const pkgPath = path.join(tmpDir, 'package.json');

  fs.writeFileSync(pkgPath, JSON.stringify({
    name: 'test-project',
    scripts: {
      build: 'tsc',
      start: 'node index.js'
    }
  }, null, 2));

  const watcher = new PackageWatcher(tmpDir);
  const initial = watcher.startWatching();

  assert.strictEqual(initial.name, 'test-project');
  assert.strictEqual(initial.scripts.build, 'tsc');
  assert.strictEqual(initial.scripts.start, 'node index.js');

  // Test dynamic file change
  const changePromise = new Promise((resolve) => {
    watcher.once('change', (updated) => {
      resolve(updated);
    });
  });

  // Modify package.json
  fs.writeFileSync(pkgPath, JSON.stringify({
    name: 'test-project',
    scripts: {
      build: 'tsc',
      test: 'jest'
    }
  }, null, 2));

  const updated = await changePromise;
  assert.strictEqual(updated.scripts.test, 'jest');
  assert.strictEqual(updated.scripts.start, undefined);

  watcher.stopWatching();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
