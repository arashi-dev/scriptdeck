import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  assertSupportedNodeVersion,
  selectPlatformAsset,
  verifySha256,
  installFromManifest,
  runBootstrap
} from '../src/index.ts';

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

    const fakeFetch = (async (url: string | URL | Request) => {
      const target = typeof url === 'string' ? url : (url instanceof URL ? url.href : url.url);
      if (target.endsWith('latest.json')) {
        return { ok: true, status: 200, json: async () => manifest } as unknown as Response;
      }
      return { ok: true, status: 200, arrayBuffer: async () => archiveBuf } as unknown as Response;
    }) as typeof globalThis.fetch;

    let setupInvocation: { setupScript: string; targetDir: string; version: string; setupArgs: string[] } | undefined;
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
    if (!setupInvocation) throw new Error('Expected setupInvocation');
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
    let delegated: { launchCli: string; argv: string[] } | undefined;
    await runBootstrap(['ps', '--json'], {
      scriptdeckHome,
      delegateFn: async (info) => { delegated = info; }
    });

    if (!delegated) throw new Error('Expected delegated');
    assert.deepStrictEqual(delegated.argv, ['ps', '--json']);
    assert.ok(delegated.launchCli.endsWith('launch-cli.mjs'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('scriptdeck-npm: win32 PowerShell zip fallback passes -WindowStyle Hidden', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-npm-ps-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const archiveBuf = Buffer.from('fake-zip-bytes');
  const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');
  const execCalls: Array<{ file: string; args: string[] }> = [];

  try {
    const manifest = {
      version: '1.5.0',
      platforms: {
        'win32-x64': { url: 'https://example.invalid/win.zip', sha256 }
      }
    };
    const fakeFetch = (async (url: string | URL | Request) => {
      const target = typeof url === 'string' ? url : (url instanceof URL ? url.href : url.url);
      if (target.endsWith('latest.json')) {
        return { ok: true, status: 200, json: async () => manifest } as unknown as Response;
      }
      return { ok: true, status: 200, arrayBuffer: async () => archiveBuf } as unknown as Response;
    }) as typeof globalThis.fetch;

    await installFromManifest({
      homeDir,
      scriptdeckHome,
      platform: 'win32',
      arch: 'x64',
      fetchImpl: fakeFetch,
      log: () => {},
      execFileFn: async (file: string, args: string[]) => {
        execCalls.push({ file, args });
        if (file === 'tar') throw new Error('tar failed');
        // Simulate Expand-Archive creating staged setup script
        const destIdx = args[args.length - 1]?.match(/-DestinationPath '([^']+)'/)?.[1];
        if (destIdx) {
          fs.mkdirSync(path.join(destIdx, 'scripts'), { recursive: true });
          fs.writeFileSync(path.join(destIdx, 'scripts', 'setup-agent.js'), '// setup', 'utf8');
        }
      },
      runSetupFn: async () => {}
    });

    assert.strictEqual(execCalls.length, 2);
    assert.strictEqual(execCalls[1]?.file, 'powershell');
    assert.ok(execCalls[1]?.args.includes('-WindowStyle'));
    assert.ok(execCalls[1]?.args.includes('Hidden'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
