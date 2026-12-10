import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  UPDATE_CACHE_TTL_MS,
  checkForUpdates,
  getCachedUpdateStatus,
  selectPlatformAsset,
  verifyFileSha256,
  extractArchive,
  prepareUpdate,
  commitPreparedUpdate,
  cancelPreparedUpdate,
  applyUpdate,
  formatCliUpdateNotice,
  type CommitUpdateResult,
  type ReleaseManifest,
  type UpdaterOptions
} from '../src/updater.ts';
import { readCurrentManifest } from '@scriptdeck/shared';

const execFileAsync = promisify(execFile);

function makeTempEnv() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-updater-test-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const currentVerDir = path.join(scriptdeckHome, 'versions', '1.0.0');
  fs.mkdirSync(currentVerDir, { recursive: true });
  fs.writeFileSync(
    path.join(currentVerDir, 'runtime-manifest.json'),
    JSON.stringify({ version: '1.0.0' }),
    'utf8'
  );
  return { tmpRoot, homeDir, scriptdeckHome, currentVerDir };
}

test('updater: checkForUpdates caches manifest within TTL and refreshes when expired', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    let fetchCalls = 0;
    let now = 1_000_000;

    const fakeFetch: NonNullable<UpdaterOptions['fetchImpl']> = async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({
          version: '1.2.0',
          notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v1.2.0',
          publishedAt: '2026-11-26T00:00:00Z',
          platforms: {}
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const opts: UpdaterOptions = {
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      fetchImpl: fakeFetch,
      nowFn: () => now
    };

    const first = await checkForUpdates(opts);
    assert.strictEqual(fetchCalls, 1);
    assert.strictEqual(first.currentVersion, '1.0.0');
    assert.strictEqual(first.latestVersion, '1.2.0');
    assert.strictEqual(first.updateAvailable, true);
    assert.strictEqual(first.fromCache, false);

    // Within TTL: reuse cache without network
    now += 60_000;
    const second = await checkForUpdates(opts);
    assert.strictEqual(fetchCalls, 1);
    assert.strictEqual(second.fromCache, true);
    assert.strictEqual(second.updateAvailable, true);

    // Synchronous cached lookup works
    const syncCached = getCachedUpdateStatus(opts);
    assert.strictEqual(syncCached.updateAvailable, true);
    assert.strictEqual(syncCached.latestVersion, '1.2.0');
    assert.ok(formatCliUpdateNotice(syncCached)?.includes('scriptdeck update'));

    // Expired TTL triggers fresh fetch
    now += UPDATE_CACHE_TTL_MS + 1000;
    const third = await checkForUpdates(opts);
    assert.strictEqual(fetchCalls, 2);
    assert.strictEqual(third.fromCache, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: checkForUpdates fails safe when offline or network fails', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    const res = await checkForUpdates({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      fetchImpl: async () => {
        throw new Error('ENOTFOUND github.com');
      }
    });

    assert.strictEqual(res.updateAvailable, false);
    assert.strictEqual(res.latestVersion, null);
    assert.ok(res.error?.includes('ENOTFOUND'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: applyUpdate refuses dev checkout mode', async () => {
  const res = await applyUpdate({
    env: {},
    manifest: {
      version: '9.9.9',
      platforms: {}
    }
  });
  assert.ok(res);
  assert.strictEqual(res.ok, false);
  assert.strictEqual('code' in res ? res.code : undefined, 'DEV_MODE');
});

test('updater: applyUpdate validates SHA-256, rejects mismatches, stages new version, and prunes old versions keeping 1 rollback', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    // Seed an older 0.9.0 version that should be pruned once 1.3.0 is installed
    const oldVerDir = path.join(scriptdeckHome, 'versions', '0.9.0');
    fs.mkdirSync(oldVerDir, { recursive: true });

    // Create sample archive directory and pack as .tar.gz using bsdtar/tar
    const payloadSrc = path.join(tmpRoot, 'payload-src');
    fs.mkdirSync(path.join(payloadSrc, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime-manifest.json'), JSON.stringify({ version: '1.3.0' }), 'utf8');
    fs.writeFileSync(
      path.join(payloadSrc, 'apps', 'antigravity', 'plugin.json'),
      JSON.stringify({ name: 'scriptdeck', version: '1.3.0' }),
      'utf8'
    );
    fs.writeFileSync(path.join(payloadSrc, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');

    const archivePath = path.join(tmpRoot, 'scriptdeck-1.3.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadSrc, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    assert.strictEqual(verifyFileSha256(archivePath, sha256), sha256);

    const platKey = `${process.platform}-${process.arch}`;
    const badManifest: ReleaseManifest = {
      version: '1.3.0',
      platforms: {
        [platKey]: { url: 'https://example.invalid/scriptdeck-1.3.0.tar.gz', sha256: '0'.repeat(64) }
      }
    };

    const fakeFetch: NonNullable<UpdaterOptions['fetchImpl']> = async () => new Response(archiveBuf, { status: 200 });

    await assert.rejects(
      () =>
        applyUpdate({
          homeDir,
          scriptdeckHome,
          fromDir: currentVerDir,
          ignoreEnv: true,
          manifest: badManifest,
          fetchImpl: fakeFetch
        }),
      /SHA-256 verification failed/
    );

    const goodManifest: ReleaseManifest = {
      version: '1.3.0',
      notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v1.3.0',
      platforms: {
        [platKey]: { url: 'https://example.invalid/scriptdeck-1.3.0.tar.gz', sha256 }
      }
    };

    const result = (await applyUpdate({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      manifest: goodManifest,
      fetchImpl: fakeFetch
    })) as CommitUpdateResult;

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.targetVersion, '1.3.0');
    assert.strictEqual(readCurrentManifest({ scriptdeckHome, homeDir })?.version, '1.3.0');
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'versions', '1.3.0', 'runtime-manifest.json')));
    assert.ok(fs.existsSync(path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck', 'plugin.json')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'launch-core.mjs')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'launch-cli.mjs')));
    assert.deepStrictEqual(result.keptVersions, ['1.3.0', '1.0.0']);
    assert.deepStrictEqual(result.removedVersions, ['0.9.0']);
    assert.strictEqual(fs.existsSync(oldVerDir), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: selectPlatformAsset falls back from win32-arm64 to win32-x64 and triggers detached swapper viaDaemon', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    const manifest: ReleaseManifest = {
      version: '1.4.0',
      platforms: {
        'win32-x64': { url: 'https://example.invalid/win32-x64.zip', sha256: 'abc' }
      }
    };
    const picked = selectPlatformAsset(manifest, 'win32', 'arm64');
    assert.strictEqual(picked.url, 'https://example.invalid/win32-x64.zip');
    assert.strictEqual(picked.ext, 'zip');

    // Also test detached swapper invocation path when viaDaemon=true
    const payloadSrc = path.join(tmpRoot, 'payload-src');
    fs.mkdirSync(payloadSrc, { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime-manifest.json'), JSON.stringify({ version: '1.4.0' }), 'utf8');
    const archivePath = path.join(tmpRoot, 'scriptdeck-1.4.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadSrc, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    let spawnedCmd: { cmd: string; args: string[]; opts: Record<string, unknown> } | null = null;
    const platKey = `${process.platform}-${process.arch}`;
    const res = (await applyUpdate({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      viaDaemon: true,
      daemonPort: 54999,
      daemonPid: 999999,
      manifest: {
        version: '1.4.0',
        platforms: {
          [platKey]: { url: 'https://example.invalid/scriptdeck-1.4.0.tar.gz', sha256 }
        }
      },
      fetchImpl: async () => new Response(archiveBuf, { status: 200 }),
      spawnFn: (cmd: string, args: string[], opts: Record<string, unknown>) => {
        spawnedCmd = { cmd, args, opts: opts || {} };
        return { unref() {} };
      }
    })) as CommitUpdateResult;

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.restarting, true);
    const spawned = spawnedCmd as { cmd: string; args: string[]; opts: Record<string, unknown> } | null;
    assert.ok(spawned);
    assert.strictEqual(spawned.opts.windowsHide, true);
    assert.strictEqual(spawned.opts.detached, true);
    assert.ok(spawned.args[0] && fs.existsSync(spawned.args[0]));
    const swapperText = fs.readFileSync(spawned.args[0], 'utf8');
    assert.ok(swapperText.includes('windowsHide: true'));
    assert.strictEqual(readCurrentManifest({ scriptdeckHome, homeDir })?.version, '1.4.0');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: applyUpdate syncs ~/.scriptdeck/config.schema.json and updates config.yaml $schema URL', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    fs.writeFileSync(
      path.join(scriptdeckHome, 'config.yaml'),
      '# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v1.0.0/config.schema.json\nschema_version: 1\ndefaults:\n  allowed: false\n',
      'utf8'
    );

    const payloadSrc = path.join(tmpRoot, 'payload-schema');
    fs.mkdirSync(path.join(payloadSrc, 'packages', 'shared', 'schemas'), { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime-manifest.json'), JSON.stringify({ version: '1.5.0' }), 'utf8');
    fs.writeFileSync(path.join(payloadSrc, 'packages', 'shared', 'schemas', 'config.schema.json'), '{"title":"v1.5.0"}', 'utf8');

    const archivePath = path.join(tmpRoot, 'scriptdeck-1.5.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadSrc, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    const platKey = `${process.platform}-${process.arch}`;
    const res = await applyUpdate({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      viaDaemon: false,
      manifest: {
        version: '1.5.0',
        platforms: {
          [platKey]: { url: 'https://example.invalid/scriptdeck-1.5.0.tar.gz', sha256 }
        }
      },
      fetchImpl: async () => new Response(archiveBuf, { status: 200 })
    });

    assert.ok(res);
    assert.strictEqual(res.ok, true);
    const syncedSchema = fs.readFileSync(path.join(scriptdeckHome, 'config.schema.json'), 'utf8');
    assert.strictEqual(syncedSchema, '{"title":"v1.5.0"}');
    const syncedYaml = fs.readFileSync(path.join(scriptdeckHome, 'config.yaml'), 'utf8');
    assert.ok(syncedYaml.includes('/v1.5.0/config.schema.json'));
    assert.ok(syncedYaml.includes('allowed: false'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: prepareUpdate + cancelPreparedUpdate cleans staging without mutating current.json, and same-version force defers swap when daemon runs', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    fs.writeFileSync(path.join(scriptdeckHome, 'current.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');

    const payloadSrc = path.join(tmpRoot, 'payload-same');
    fs.mkdirSync(path.join(payloadSrc, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime-manifest.json'), JSON.stringify({ version: '1.0.0', repaired: true }), 'utf8');
    fs.writeFileSync(
      path.join(payloadSrc, 'scripts', 'setup-agent.js'),
      `export async function syncStagedIntegrations({ dryRun }) {
        return {
          ok: true,
          dryRun: Boolean(dryRun),
          steps: ['mock_sync'],
          rulesResults: [],
          rulesChanges: [],
          configMigrated: false,
          schemaUpdated: true,
          newlyDetectedClients: [{ id: 'cursor', label: 'Cursor' }],
          warnings: ['mock-warning'],
          errors: [],
          hasImpactfulChanges: false
        };
      }`,
      'utf8'
    );

    const archivePath = path.join(tmpRoot, 'scriptdeck-1.0.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadSrc, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    const platKey = `${process.platform}-${process.arch}`;
    const manifest: ReleaseManifest = {
      version: '1.0.0',
      platforms: {
        [platKey]: { url: 'https://example.invalid/scriptdeck-1.0.0.tar.gz', sha256 }
      }
    };
    const fetchImpl: NonNullable<UpdaterOptions['fetchImpl']> = async () => new Response(archiveBuf, { status: 200 });

    // 1. Prepare and cancel leaves current.json untouched and deletes stagingDir
    const prep1 = await prepareUpdate({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      force: true,
      manifest,
      fetchImpl
    });
    assert.strictEqual(prep1.ok, true);
    if (!prep1.ok || prep1.alreadyUpToDate) {
      throw new Error('Expected prepared update payload');
    }
    assert.strictEqual(prep1.sameVersionRepair, true);
    assert.ok(fs.existsSync(prep1.stagingDir));
    const clients = prep1.syncPlan.newlyDetectedClients as Array<{ id: string }>;
    assert.strictEqual(clients[0]?.id, 'cursor');
    cancelPreparedUpdate(prep1);
    assert.strictEqual(fs.existsSync(prep1.stagingDir), false);
    assert.strictEqual(readCurrentManifest({ scriptdeckHome, homeDir })?.version, '1.0.0');

    // 2. Prepare and commit while daemon runs defers directory swap into swapper script
    const prep2 = await prepareUpdate({
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      force: true,
      manifest,
      fetchImpl
    });
    if (!prep2.ok || prep2.alreadyUpToDate) {
      throw new Error('Expected prepared update payload');
    }
    let swapperPath = '';
    const committed = (await commitPreparedUpdate(prep2, {
      homeDir,
      scriptdeckHome,
      fromDir: currentVerDir,
      ignoreEnv: true,
      viaDaemon: true,
      daemonPort: 54999,
      daemonPid: 999999,
      spawnFn: (_cmd: string, args: string[]) => {
        swapperPath = args[0] || '';
        return { unref() {} };
      }
    })) as CommitUpdateResult;
    assert.strictEqual(committed.ok, true);
    assert.strictEqual(committed.restarting, true);
    assert.deepStrictEqual(committed.warnings, ['mock-warning']);
    assert.ok(fs.existsSync(prep2.stagingDir));
    const swapScript = fs.readFileSync(swapperPath, 'utf8');
    assert.ok(swapScript.includes('cfg.stagingDir && cfg.targetDir'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: propagates integration sync errors instead of swallowing them', async () => {
  const { tmpRoot, homeDir, scriptdeckHome, currentVerDir } = makeTempEnv();
  try {
    const payloadSrc = path.join(tmpRoot, 'payload-err');
    fs.mkdirSync(path.join(payloadSrc, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime-manifest.json'), JSON.stringify({ version: '1.6.0' }), 'utf8');
    fs.writeFileSync(
      path.join(payloadSrc, 'scripts', 'setup-agent.js'),
      `export async function syncStagedIntegrations({ dryRun }) {
        if (!dryRun) throw new Error('boom-sync-failure');
        return { ok: true, dryRun: true, steps: [], rulesResults: [], rulesChanges: [], configMigrated: false, schemaUpdated: false, newlyDetectedClients: [], warnings: [], errors: [], hasImpactfulChanges: false };
      }`,
      'utf8'
    );

    const archivePath = path.join(tmpRoot, 'scriptdeck-1.6.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadSrc, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    const platKey = `${process.platform}-${process.arch}`;
    await assert.rejects(
      () =>
        applyUpdate({
          homeDir,
          scriptdeckHome,
          fromDir: currentVerDir,
          ignoreEnv: true,
          manifest: {
            version: '1.6.0',
            platforms: { [platKey]: { url: 'https://example.invalid/scriptdeck-1.6.0.tar.gz', sha256 } }
          },
          fetchImpl: async () => new Response(archiveBuf, { status: 200 })
        }),
      /boom-sync-failure/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('updater: extractArchive uses -WindowStyle Hidden on win32 PowerShell fallback', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-upd-ps-'));
  const execCalls: Array<{ file: string; args: string[] }> = [];
  try {
    await extractArchive(path.join(tmpRoot, 'test.zip'), path.join(tmpRoot, 'dest'), {
      platform: 'win32',
      execFileFn: async (file: string, args: string[]) => {
        execCalls.push({ file, args });
        if (file === 'tar') throw new Error('tar missing');
      }
    });
    assert.strictEqual(execCalls.length, 2);
    assert.strictEqual(execCalls[1]?.file, 'powershell');
    assert.ok(execCalls[1]?.args.includes('-WindowStyle'));
    assert.ok(execCalls[1]?.args.includes('Hidden'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
