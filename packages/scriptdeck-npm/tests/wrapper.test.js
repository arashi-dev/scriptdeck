import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  assertSupportedNodeVersion,
  selectPlatformAsset,
  verifySha256,
  installFromManifest,
  runBootstrap
} from '../src/index.js';

const execFileAsync = promisify(execFile);

test('scriptdeck-npm: asserts Node.js >= 18 and validates platform selection', () => {
  assert.strictEqual(assertSupportedNodeVersion('18.19.0'), 18);
  assert.strictEqual(assertSupportedNodeVersion('24.1.0'), 24);
  assert.throws(() => assertSupportedNodeVersion('16.20.2'), /Node\.js >= 18 is required/);

  const manifest = {
    version: '1.2.3',
    platforms: {
      'win32-x64': { url: 'https://example.invalid/win.zip', sha256: 'ABC' },
      'linux-x64': { url: 'https://example.invalid/linux.tar.gz', sha256: 'DEF' }
    }
  };
  assert.strictEqual(selectPlatformAsset(manifest, 'win32', 'arm64').url, 'https://example.invalid/win.zip');
  assert.strictEqual(selectPlatformAsset(manifest, 'linux', 'x64').ext, 'tar.gz');
  assert.throws(() => selectPlatformAsset(manifest, 'freebsd', 'x64'), /No ScriptDeck release archive/);
});

test('scriptdeck-npm: installFromManifest stages archive, verifies SHA-256, and delegates setup', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-npm-test-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const payloadDir = path.join(tmpRoot, 'payload');

  try {
    fs.mkdirSync(path.join(payloadDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(payloadDir, 'scripts', 'setup-agent.js'), '// setup', 'utf8');
    const archivePath = path.join(tmpRoot, 'scriptdeck-1.5.0.tar.gz');
    await execFileAsync('tar', ['-czf', archivePath, '-C', payloadDir, '.']);
    const archiveBuf = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');

    assert.strictEqual(verifySha256(archivePath, sha256), sha256);

    const platKey = `${process.platform}-${process.arch}`;
    const manifest = {
      version: '1.5.0',
      platforms: {
        [platKey]: {
          url: 'https://example.invalid/scriptdeck-1.5.0.tar.gz',
          sha256
        }
      }
    };

    const fakeFetch = async (url) => {
      if (url.endsWith('latest.json')) {
        return { ok: true, status: 200, json: async () => manifest };
      }
      return { ok: true, status: 200, arrayBuffer: async () => archiveBuf };
    };

    let setupInvocation = null;
    const res = await installFromManifest({
      homeDir,
      scriptdeckHome,
      setupArgs: ['--global-rule'],
      fetchImpl: fakeFetch,
      log: () => {},
      runSetupFn: async (info) => { setupInvocation = info; }
    });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.version, '1.5.0');
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'versions', '1.5.0', 'runtime-manifest.json')));
    assert.deepStrictEqual(setupInvocation.setupArgs, ['--global-rule']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('scriptdeck-npm: runBootstrap delegates runtime commands when already installed', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-npm-fwd-'));
  const scriptdeckHome = path.join(tmpRoot, '.scriptdeck');
  fs.mkdirSync(scriptdeckHome, { recursive: true });
  fs.writeFileSync(path.join(scriptdeckHome, 'current.json'), JSON.stringify({ version: '1.5.0' }), 'utf8');
  fs.writeFileSync(path.join(scriptdeckHome, 'launch-cli.mjs'), '// launcher', 'utf8');

  try {
    let delegated = null;
    await runBootstrap(['ps', '--json'], {
      scriptdeckHome,
      delegateFn: async (info) => { delegated = info; }
    });

    assert.ok(delegated);
    assert.deepStrictEqual(delegated.argv, ['ps', '--json']);
    assert.ok(delegated.launchCli.endsWith('launch-cli.mjs'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
