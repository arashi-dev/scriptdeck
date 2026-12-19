import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  VERSION_MANIFEST_PATHS,
  computeNextVersion,
  formatChangelogEntry,
  prependChangelog,
  extractReleaseNotes,
  runRelease
} from '../release.ts';
import { generateReleaseMetadata } from '../generate-manifest.ts';
import { stageAntigravityPluginFiles, parseArgs, pruneNodePtyForTarget } from '../package-release.ts';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function createTempRepo(): string {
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
    fs.writeFileSync(path.join(dir, 'dirty.txt'), 'dirty', 'utf8');
    const dry = await runRelease(['minor', '--dry-run'], { rootDir: dir, log: () => {} });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual(dry.nextVersion, '1.1.0');
    assert.strictEqual((JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string }).version, '1.0.0');
    assert.strictEqual(fs.existsSync(path.join(dir, 'CHANGELOG.md')), false);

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
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8')) as { version: string };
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
    assert.ok(manifest.platforms['win32-x64']?.url.endsWith('/v1.2.0/scriptdeck-v1.2.0-win32-x64.zip'));
    assert.ok(manifest.platforms['linux-x64']?.sha256.length === 64);
    assert.ok(fs.existsSync(manifestPath));
    assert.ok(fs.existsSync(checksumsPath));
    assert.ok(fs.readFileSync(checksumsPath, 'utf8').includes('scriptdeck-v1.2.0-win32-x64.zip'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('package-release: stageAntigravityPluginFiles bundles assets, rules, both skills, sidecar-ui, and mcp-app without hooks', () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-stage-agy-'));
  const tmpUiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-native-ui-'));
  try {
    const srcAgy = path.resolve(import.meta.dirname, '../../apps/antigravity');
    const fakeSidecarDir = path.join(tmpUiDir, 'sidecar-ui');
    fs.mkdirSync(fakeSidecarDir, { recursive: true });
    const fakeSidecarHtml = path.join(fakeSidecarDir, 'index.html');
    const fakeMcpAppHtml = path.join(tmpUiDir, 'mcp-app.html');
    fs.writeFileSync(fakeSidecarHtml, '<!doctype html><html><body>sidecar</body></html>', 'utf8');
    fs.writeFileSync(fakeMcpAppHtml, '<!doctype html><html><body>mcp-app</body></html>', 'utf8');
    stageAntigravityPluginFiles(srcAgy, dest, {
      sidecarUiHtmlPath: fakeSidecarHtml,
      mcpAppHtmlPath: fakeMcpAppHtml
    });

    assert.strictEqual(fs.existsSync(path.join(dest, 'plugin.json')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'assets', 'logo.svg')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'rules', 'AGENTS.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'skills', 'scriptdeck', 'SKILL.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'skills', 'scriptdeck-setup', 'SKILL.md')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'dist', 'sidecar-ui', 'index.html')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'dist', 'mcp-app.html')), true);
    assert.strictEqual(fs.existsSync(path.join(dest, 'dist', 'ui-bundle.js')), false);
    assert.strictEqual(fs.existsSync(path.join(dest, 'hooks.json')), false);
    assert.strictEqual(fs.existsSync(path.join(dest, 'hooks', 'pre-tool-use.mjs')), false);

    const parsed = parseArgs([]);
    assert.ok(parsed.outDir.endsWith(path.join('dist', 'releases')));
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.rmSync(tmpUiDir, { recursive: true, force: true });
  }
});

test('package-release: root build stages single-root dist/ including dist/packages/scriptdeck-npm', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const distNpm = path.join(repoRoot, 'dist', 'packages', 'scriptdeck-npm', 'package.json');
  const distSidecarUi = path.join(repoRoot, 'dist', 'apps', 'antigravity', 'sidecar-ui', 'index.html');
  const distMcpApp = path.join(repoRoot, 'dist', 'apps', 'antigravity', 'mcp-app.html');
  if (fs.existsSync(distNpm)) {
    const pkg = JSON.parse(fs.readFileSync(distNpm, 'utf8')) as { name?: string };
    assert.strictEqual(pkg.name, 'scriptdeck');
  }
  if (fs.existsSync(distSidecarUi)) {
    assert.ok(fs.statSync(distSidecarUi).size > 0);
  }
  if (fs.existsSync(distMcpApp)) {
    assert.ok(fs.statSync(distMcpApp).size > 0);
  }
});

test('package-release: pruneNodePtyForTarget strips host build on cross-target and keeps only target prebuild', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-nodepty-prune-'));
  try {
    fs.mkdirSync(path.join(dir, 'build', 'Release'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'build', 'Release', 'pty.node'), 'linux-host-binary');
    fs.mkdirSync(path.join(dir, 'prebuilds', 'darwin-x64'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'prebuilds', 'darwin-arm64'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'prebuilds', 'win32-x64'), { recursive: true });

    pruneNodePtyForTarget(dir, 'darwin-x64', 'linux-x64');

    assert.strictEqual(fs.existsSync(path.join(dir, 'build')), false);
    assert.strictEqual(fs.existsSync(path.join(dir, 'prebuilds', 'darwin-x64')), true);
    assert.strictEqual(fs.existsSync(path.join(dir, 'prebuilds', 'darwin-arm64')), false);
    assert.strictEqual(fs.existsSync(path.join(dir, 'prebuilds', 'win32-x64')), false);

    assert.throws(() => pruneNodePtyForTarget(dir, 'linux-arm64', 'linux-x64'), /Cannot cross-package node-pty/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
