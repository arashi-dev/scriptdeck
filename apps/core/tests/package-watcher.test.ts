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

test('package-watcher: watches Python/Cargo manifests, lazy .cargo and global dirs, enclosing root config, and recovers from watcher errors', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-watcher-resilient-'));
  const monoRoot = path.join(tmpRoot, 'mono');
  const subPkg = path.join(monoRoot, 'apps', 'web');
  const pyProj = path.join(tmpRoot, 'py-app');
  const globalDir = path.join(tmpRoot, 'late-global-cfg');

  fs.mkdirSync(path.join(monoRoot, '.git'), { recursive: true });
  fs.mkdirSync(subPkg, { recursive: true });
  fs.mkdirSync(pyProj, { recursive: true });
  fs.writeFileSync(path.join(monoRoot, 'package.json'), JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/*'] }));
  fs.writeFileSync(path.join(subPkg, 'package.json'), JSON.stringify({ name: 'web', scripts: { dev: 'vite' } }));
  fs.writeFileSync(path.join(pyProj, 'requirements.txt'), 'pytest\n');

  const watcher = new PackageWatcher(subPkg, { configDir: globalDir });
  try {
    watcher.startWatching();
    watcher.watchProjects([subPkg, pyProj]);
    await new Promise((r) => setTimeout(r, 120));

    // 1. Python requirements.txt change triggers change event
    const pyChange = new Promise<string>((resolve) => {
      const handler = (_u: PackageData, _o: PackageData, dir: string) => {
        if (path.basename(dir) === 'py-app') {
          watcher.off('change', handler);
          resolve(dir);
        }
      };
      watcher.on('change', handler);
    });
    fs.writeFileSync(path.join(pyProj, 'requirements.txt'), 'pytest\nuvicorn\n');
    await pyChange;

    // 2. Enclosing monorepo .scriptdeck.yaml triggers config_changed for nested subPkg
    const rootCfgEvt = new Promise<{ dir?: string; file?: string }>((resolve) => {
      const handler = (evt: { dir?: string; rootDir?: string; file?: string }) => {
        if (evt.rootDir && evt.dir && path.basename(evt.dir) === 'web') {
          watcher.off('config_changed', handler);
          resolve(evt);
        }
      };
      watcher.on('config_changed', handler);
    });
    fs.writeFileSync(path.join(monoRoot, '.scriptdeck.yaml'), 'defaults:\n  allowed: false\n');
    const rootEvt = await rootCfgEvt;
    assert.strictEqual(rootEvt.file, '.scriptdeck.yaml');

    // 3. Lazy global config directory created after startup attaches and emits config_changed
    const lateGlobalEvt = new Promise<{ global?: boolean }>((resolve) => {
      const handler = (evt: { global?: boolean }) => {
        if (evt.global) {
          watcher.off('config_changed', handler);
          resolve(evt);
        }
      };
      watcher.on('config_changed', handler);
    });
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(path.join(globalDir, 'config.yaml'), 'defaults:\n  allowed: true\n');
    const globalRes = await lateGlobalEvt;
    assert.strictEqual(globalRes.global, true);

    // 4. Watcher error recovery re-attaches watcher cleanly
    watcher.watcher?.emit('error', new Error('simulated EBUSY'));
    await new Promise((r) => setTimeout(r, 650));
    const recoveredChange = new Promise<PackageData>((resolve) => {
      const handler = (updated: PackageData, _o: PackageData, dir: string) => {
        if (path.basename(dir) === 'web') {
          watcher.off('change', handler);
          resolve(updated);
        }
      };
      watcher.on('change', handler);
    });
    fs.writeFileSync(path.join(subPkg, 'package.json'), JSON.stringify({ name: 'web', scripts: { dev: 'vite', build: 'tsc' } }));
    const updatedPkg = await recoveredChange;
    assert.strictEqual(updatedPkg.scripts.build, 'tsc');
  } finally {
    watcher.stopWatching();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
