import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveHookTarget, runPluginHook } from '../hooks/pre-tool-use.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-agy-hook-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('antigravity hook: resolves cli-path.json, staged current.json, and path fallback cleanly', () => {
  withTempDir((tmpDir) => {
    const hookDir = path.join(tmpDir, 'plugin', 'hooks');
    const homeDir = path.join(tmpDir, 'home');
    const scriptdeckHome = path.join(homeDir, '.scriptdeck');
    fs.mkdirSync(hookDir, { recursive: true });

    // 1. Falls back to PATH when nothing is configured
    const fallback = resolveHookTarget({ hookDir, homeDir, scriptdeckHome, env: {} });
    assert.strictEqual(fallback.kind, 'path-bin');

    // 2. Staged ~/.scriptdeck/current.json resolves staged apps/cli/src/hook.js
    const stagedHook = path.join(scriptdeckHome, 'versions', '1.0.1', 'apps', 'cli', 'src', 'hook.js');
    fs.mkdirSync(path.dirname(stagedHook), { recursive: true });
    fs.writeFileSync(stagedHook, 'export async function runHookCommand() {}', 'utf8');
    fs.writeFileSync(path.join(scriptdeckHome, 'current.json'), JSON.stringify({ version: '1.0.1' }), 'utf8');

    const stagedResolved = resolveHookTarget({ hookDir, homeDir, scriptdeckHome, env: {} });
    assert.strictEqual(stagedResolved.kind, 'module');
    assert.strictEqual(stagedResolved.path, stagedHook);

    // 3. Explicit hooks/cli-path.json takes precedence for dev checkouts
    const devHook = path.join(tmpDir, 'repo', 'apps', 'cli', 'src', 'hook.js');
    const devBin = path.join(tmpDir, 'repo', 'apps', 'cli', 'bin', 'scriptdeck.js');
    fs.mkdirSync(path.dirname(devHook), { recursive: true });
    fs.mkdirSync(path.dirname(devBin), { recursive: true });
    fs.writeFileSync(devHook, 'export async function runHookCommand() {}', 'utf8');
    fs.writeFileSync(devBin, '', 'utf8');
    fs.writeFileSync(path.join(hookDir, 'cli-path.json'), JSON.stringify({ cliEntry: devBin }), 'utf8');

    const devResolved = resolveHookTarget({ hookDir, homeDir, scriptdeckHome, env: {} });
    assert.strictEqual(devResolved.kind, 'module');
    assert.strictEqual(devResolved.path, devHook);
  });
});

test('antigravity hook: executes resolved module and fails open when runtime fails or is missing', async () => {
  await withTempDir(async (tmpDir) => {
    const hookDir = path.join(tmpDir, 'plugin', 'hooks');
    const homeDir = path.join(tmpDir, 'home');
    const repoDir = path.join(tmpDir, 'repo');
    fs.mkdirSync(hookDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({
      name: 'demo',
      scripts: { dev: 'vite dev' }
    }), 'utf8');

    // Point cli-path.json to real repo hook.js via real apps/cli/bin/scriptdeck.js
    const realCliBin = path.resolve(__dirname, '../../cli/bin/scriptdeck.js');
    fs.writeFileSync(path.join(hookDir, 'cli-path.json'), JSON.stringify({ cliEntry: realCliBin }), 'utf8');

    let out = '';
    await runPluginHook({
      hookDir,
      homeDir,
      env: {},
      readStdin: () => JSON.stringify({
        toolCall: { name: 'run_command', args: { CommandLine: 'pnpm dev', IsDaemon: true } },
        cwd: repoDir
      }),
      writeStdout: (s) => { out += s; }
    });
    const denied = JSON.parse(out);
    assert.strictEqual(denied.decision, 'deny');
    assert.ok(denied.reason.includes('"dev"'));

    // Missing runtime / broken PATH fallback must fail open
    const emptyHookDir = path.join(tmpDir, 'missing-hooks');
    fs.mkdirSync(emptyHookDir, { recursive: true });
    let failOpenOut = '';
    await runPluginHook({
      hookDir: emptyHookDir,
      homeDir,
      scriptdeckHome: path.join(tmpDir, 'missing-sd'),
      env: {},
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
      readStdin: () => '{"toolCall":{"name":"run_command","args":{"CommandLine":"pnpm dev"}}}',
      writeStdout: (s) => { failOpenOut += s; }
    });
    assert.deepStrictEqual(JSON.parse(failOpenOut), { decision: 'allow' });
  });
});
