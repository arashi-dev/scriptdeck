import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { detectPackageManager, buildScriptCommand } from '../src/pm-detector.ts';

test('pm-detector: respects packageManager field', () => {
  const resPnpm = detectPackageManager('/dummy', { packageManager: 'pnpm@9.1.0' });
  assert.strictEqual(resPnpm.name, 'pnpm');
  assert.deepStrictEqual(buildScriptCommand(resPnpm, 'build'), { command: 'pnpm', args: ['run', 'build'] });

  const resYarn = detectPackageManager('/dummy', { packageManager: 'yarn@4.1.0' });
  assert.strictEqual(resYarn.name, 'yarn');
  assert.deepStrictEqual(buildScriptCommand(resYarn, 'test'), { command: 'yarn', args: ['test'] });

  const resBun = detectPackageManager('/dummy', { packageManager: 'bun@1.1.0' });
  assert.strictEqual(resBun.name, 'bun');
  assert.deepStrictEqual(buildScriptCommand(resBun, 'dev'), { command: 'bun', args: ['run', 'dev'] });
});

test('pm-detector: detects lockfiles correctly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));

  try {
    // 1. Fallback when empty
    assert.strictEqual(detectPackageManager(tmpDir, {}).name, 'npm');

    // 2. pnpm-lock.yaml
    fs.writeFileSync(path.join(tmpDir, 'pnpm-lock.yaml'), '');
    assert.strictEqual(detectPackageManager(tmpDir, {}).name, 'pnpm');
    fs.unlinkSync(path.join(tmpDir, 'pnpm-lock.yaml'));

    // 3. yarn.lock
    fs.writeFileSync(path.join(tmpDir, 'yarn.lock'), '');
    assert.strictEqual(detectPackageManager(tmpDir, {}).name, 'yarn');
    fs.unlinkSync(path.join(tmpDir, 'yarn.lock'));

    // 4. bun.lockb
    fs.writeFileSync(path.join(tmpDir, 'bun.lockb'), '');
    assert.strictEqual(detectPackageManager(tmpDir, {}).name, 'bun');
    fs.unlinkSync(path.join(tmpDir, 'bun.lockb'));

    // 5. package-lock.json
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '');
    assert.strictEqual(detectPackageManager(tmpDir, {}).name, 'npm');
    fs.unlinkSync(path.join(tmpDir, 'package-lock.json'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
