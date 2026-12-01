import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PackageWatcher, type PackageData } from '../src/package-watcher.ts';

test('package-watcher: reads scripts and detects updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-test-'));
  const pkgPath = path.join(tmpDir, 'package.json');

  fs.writeFileSync(
    pkgPath,
    JSON.stringify(
      {
        name: 'test-project',
        scripts: {
          build: 'tsc',
          start: 'node index.js'
        }
      },
      null,
      2
    )
  );

  const watcher = new PackageWatcher(tmpDir);
  const initial = watcher.startWatching();

  assert.strictEqual(initial.name, 'test-project');
  assert.strictEqual(initial.scripts.build, 'tsc');
  assert.strictEqual(initial.scripts.start, 'node index.js');

  // Test dynamic file change
  const changePromise = new Promise<PackageData>((resolve) => {
    watcher.once('change', (updated: PackageData) => {
      resolve(updated);
    });
  });

  // Modify package.json
  fs.writeFileSync(
    pkgPath,
    JSON.stringify(
      {
        name: 'test-project',
        scripts: {
          build: 'tsc',
          test: 'jest'
        }
      },
      null,
      2
    )
  );

  const updated = await changePromise;
  assert.strictEqual(updated.scripts.test, 'jest');
  assert.strictEqual(updated.scripts.start, undefined);

  watcher.stopWatching();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('package-watcher: canonicalizes workspaceDir and shares cache across casing variants', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-case-'));
  const defaultDir = path.join(tmpDir, 'DefaultWorkspace');
  const otherDir = path.join(tmpDir, 'OtherWorkspace');
  fs.mkdirSync(defaultDir);
  fs.mkdirSync(otherDir);

  fs.writeFileSync(
    path.join(defaultDir, 'package.json'),
    JSON.stringify({
      name: 'default-app',
      scripts: { dev: 'vite' }
    })
  );
  fs.writeFileSync(
    path.join(otherDir, 'package.json'),
    JSON.stringify({
      name: 'other-app',
      scripts: { test: 'vitest' }
    })
  );

  const watcher = new PackageWatcher(process.platform === 'win32' ? defaultDir.toLowerCase() : defaultDir);
  try {
    watcher.startWatching();
    if (process.platform === 'win32') {
      assert.strictEqual(watcher.workspaceDir, fs.realpathSync.native(defaultDir));
      const fromLower = watcher.getPackageDataForDir(defaultDir.toLowerCase());
      assert.strictEqual(fromLower.name, 'default-app');
      assert.strictEqual(watcher.dirCache.size, 0);

      const otherCanonical = watcher.getPackageDataForDir(otherDir);
      const otherLower = watcher.getPackageDataForDir(otherDir.toLowerCase());
      assert.strictEqual(otherCanonical.name, 'other-app');
      assert.strictEqual(otherLower, otherCanonical);
      assert.strictEqual(watcher.dirCache.size, 1);
    } else {
      assert.strictEqual(watcher.getPackageDataForDir(defaultDir).name, 'default-app');
      assert.strictEqual(watcher.getPackageDataForDir(otherDir).name, 'other-app');
    }
  } finally {
    watcher.stopWatching();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('package-watcher: proactively watches known multi-project directories and Cargo.toml/pyproject.toml', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-multi-'));
  const primaryDir = path.join(tmpRoot, 'primary');
  const rustDir = path.join(tmpRoot, 'rust-app');
  fs.mkdirSync(primaryDir);
  fs.mkdirSync(rustDir);

  fs.writeFileSync(path.join(primaryDir, 'package.json'), JSON.stringify({ name: 'primary', scripts: {} }));
  fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname = "rust-app"\nversion = "0.1.0"\n');

  const watcher = new PackageWatcher(primaryDir);
  try {
    watcher.startWatching();
    watcher.watchProjects([primaryDir, rustDir]);
    await new Promise((r) => setTimeout(r, 100));

    const changedPromise = new Promise<string>((resolve) => {
      const onChange = (_updated: PackageData, _old: PackageData, dir: string) => {
        if (path.basename(dir) === 'rust-app') {
          watcher.off('change', onChange);
          resolve(dir);
        }
      };
      watcher.on('change', onChange);
    });

    fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname = "rust-app"\nversion = "0.2.0"\n');
    const changedDir = await changedPromise;
    assert.strictEqual(path.basename(changedDir), 'rust-app');
  } finally {
    watcher.stopWatching();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('package-watcher: emits config_changed for .scriptdeck.yaml and global config.yaml', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-yaml-'));
  const projDir = path.join(tmpRoot, 'proj');
  const globalDir = path.join(tmpRoot, 'global-cfg');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({ name: 'proj', scripts: { dev: 'vite' } }));

  const watcher = new PackageWatcher(projDir, { configDir: globalDir });
  try {
    watcher.startWatching();
    await new Promise((r) => setTimeout(r, 100));

    const projEvent = new Promise<{ global?: boolean; file?: string }>((resolve) => {
      const handler = (evt: { global?: boolean; file?: string }) => {
        if (!evt.global) {
          watcher.off('config_changed', handler);
          resolve(evt);
        }
      };
      watcher.on('config_changed', handler);
    });

    fs.writeFileSync(path.join(projDir, '.scriptdeck.yaml'), 'scripts:\n  dev:\n    allowed: false\n');
    const evt1 = await projEvent;
    assert.strictEqual(evt1.file, '.scriptdeck.yaml');

    const globalEvent = new Promise<{ global?: boolean; file?: string }>((resolve) => {
      const handler = (evt: { global?: boolean; file?: string }) => {
        if (evt.global) {
          watcher.off('config_changed', handler);
          resolve(evt);
        }
      };
      watcher.on('config_changed', handler);
    });

    fs.writeFileSync(path.join(globalDir, 'config.yaml'), 'defaults:\n  allowed: false\n');
    const evt2 = await globalEvent;
    assert.strictEqual(evt2.global, true);
  } finally {
    watcher.stopWatching();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
