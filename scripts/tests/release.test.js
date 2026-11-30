import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import {
  VERSION_MANIFEST_PATHS,
  computeNextVersion,
  formatChangelogEntry,
  prependChangelog,
  extractReleaseNotes,
  runRelease
} from '../release.js';
import { generateReleaseMetadata } from '../generate-manifest.js';
import { stageAntigravityPluginFiles } from '../package-release.js';

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-release-test-'));
  git(dir, ['init']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test User']);

  for (const rel of VERSION_MANIFEST_PATHS) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify({ name: rel, version: '1.0.0' }, null, 2) + '\n', 'utf8');
  }

  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'feat: initial commit']);
  git(dir, ['commit', '--allow-empty', '-m', 'fix(cli): resolve path casing']);
  return dir;
}

test('release: computeNextVersion and changelog formatting', () => {
  assert.strictEqual(computeNextVersion('1.0.0', 'patch'), '1.0.1');
  assert.strictEqual(computeNextVersion('1.0.0', 'minor'), '1.1.0');
  assert.strictEqual(computeNextVersion('1.2.3', 'major'), '2.0.0');
  assert.strictEqual(computeNextVersion('1.0.0', 'v2.5.0'), '2.5.0');
  assert.throws(() => computeNextVersion('1.0.0', 'badver'), /Invalid target version/);

  const entry = formatChangelogEntry('1.1.0', [
    { hash: '1111111abcdef', subject: 'feat: add self-updater' },
    { hash: '2222222abcdef', subject: 'fix(cli): quiet mcp output' },
    { hash: '3333333abcdef', subject: 'chore(release): v1.0.0' },
    { hash: '4444444abcdef', subject: 'docs: update readme' }
  ], { date: '2026-11-26' });

  assert.ok(entry.includes('## [1.1.0] - 2026-11-26'));
  assert.ok(entry.includes('### Features'));
  assert.ok(entry.includes('add self-updater (1111111)'));
  assert.ok(entry.includes('### Bug Fixes'));
  assert.ok(entry.includes('quiet mcp output (2222222)'));
  assert.ok(entry.includes('### Other Changes'));
  assert.ok(!entry.includes('chore(release): v1.0.0'));

  const combined = prependChangelog('# Changelog\n\n## [1.0.0] - 2026-11-20\n\n- init\n', entry);
  assert.ok(combined.indexOf('## [1.1.0]') < combined.indexOf('## [1.0.0]'));
});

test('release: rejects dirty working tree and supports --dry-run without mutating files', async () => {
  const dir = createTempRepo();
  try {
    // Dirty working tree -> --dry-run previews without failing or writing
    fs.writeFileSync(path.join(dir, 'dirty.txt'), 'dirty', 'utf8');
    const dry = await runRelease(['minor', '--dry-run'], { rootDir: dir, log: () => {} });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual(dry.nextVersion, '1.1.0');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.0');
    assert.strictEqual(fs.existsSync(path.join(dir, 'CHANGELOG.md')), false);

    // Non-dry-run must reject dirty working tree
    await assert.rejects(
      () => runRelease(['minor', '--no-push', '--skip-tests'], { rootDir: dir, log: () => {} }),
      /not clean/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release: syncs all manifests, generates CHANGELOG.md, commits, and creates annotated tag', async () => {
  const dir = createTempRepo();
  try {
    let testsRan = false;
    const res = await runRelease(['minor', '--no-push'], {
      rootDir: dir,
      date: '2026-11-26',
      log: () => {},
      runTestsFn: async () => { testsRan = true; }
    });

    assert.strictEqual(testsRan, true);
    assert.strictEqual(res.nextVersion, '1.1.0');
    assert.strictEqual(res.tagName, 'v1.1.0');

    for (const rel of VERSION_MANIFEST_PATHS) {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
      assert.strictEqual(pkg.version, '1.1.0', `Expected ${rel} bumped to 1.1.0`);
    }

    const changelog = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.ok(changelog.includes('## [1.1.0] - 2026-11-26'));
    assert.ok(changelog.includes('resolve path casing'));
    assert.strictEqual(git(dir, ['tag', '--list', 'v1.1.0']), 'v1.1.0');
    assert.strictEqual(git(dir, ['log', '-1', '--pretty=%s']), 'chore(release): v1.1.0');
    assert.strictEqual(git(dir, ['status', '--porcelain']), '');

    const extracted = extractReleaseNotes(changelog, '1.1.0');
    assert.ok(extracted.includes('resolve path casing'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generate-manifest: builds latest.json and SHA256SUMS.txt from platform archives', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-manifest-test-'));
  try {
    fs.writeFileSync(path.join(dir, 'scriptdeck-v1.2.0-win32-x64.zip'), 'win-zip-bytes');
    fs.writeFileSync(path.join(dir, 'scriptdeck-v1.2.0-linux-x64.tar.gz'), 'linux-tgz-bytes');

    const { manifest, manifestPath, checksumsPath } = generateReleaseMetadata({
      releasesDir: dir,
      version: '1.2.0',
      repo: 'arashi-dev/scriptdeck'
    });

    assert.strictEqual(manifest.version, '1.2.0');
    assert.strictEqual(manifest.tag, 'v1.2.0');
    assert.ok(manifest.platforms['win32-x64'].url.endsWith('/v1.2.0/scriptdeck-v1.2.0-win32-x64.zip'));
    assert.ok(manifest.platforms['linux-x64'].sha256.length === 64);
    assert.ok(fs.existsSync(manifestPath));
    assert.ok(fs.existsSync(checksumsPath));
    assert.ok(fs.readFileSync(checksumsPath, 'utf8').includes('scriptdeck-v1.2.0-win32-x64.zip'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('package-release: stageAntigravityPluginFiles bundles rules, both skills, and dist without hooks', () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-stage-agy-'));
  try {
    const srcAgy = path.resolve(import.meta.dirname, '../../apps/antigravity');
    stageAntigravityPluginFiles(srcAgy, dest);

    assert.strictEqual(fs.existsSync(path.join(dest, 'plugin.json')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'rules', 'AGENTS.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'skills', 'scriptdeck', 'SKILL.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'skills', 'scriptdeck-setup', 'SKILL.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'hooks.json')), false);
    assert.strictEqual(fs.existsSync(path.join(dest, 'hooks', 'pre-tool-use.mjs')), false);
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }
});
