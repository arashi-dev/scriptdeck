import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CONFIG_SCHEMA_VERSION,
  getSchemaUrl,
  applySchemaHeader,
  readGlobalConfig,
  writeGlobalConfig,
  syncGlobalConfigOnUpdate,
  resolveEffectiveProjectConfig,
  updateProjectConfigDocument,
  applyProjectConfigPatch,
  validateConfigData,
  sanitizeMcpRunOptions,
  sanitizeMcpLogOptions,
  API_ROUTES,
  WS_EVENT_TYPES
} from '../src/index.ts';

test('API_ROUTES and WS_EVENT_TYPES expose config route and event', () => {
  assert.strictEqual(API_ROUTES.CONFIG, '/api/config');
  assert.strictEqual(WS_EVENT_TYPES.CONFIG_CHANGED, 'config_changed');
});

test('readGlobalConfig auto-migrates legacy config.json into config.yaml and drops hookEnforcement', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cfg-mig-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const sdDir = path.join(homeDir, '.scriptdeck');
    fs.mkdirSync(sdDir, { recursive: true });
    fs.writeFileSync(
      path.join(sdDir, 'config.json'),
      JSON.stringify({ globalRulesEnabled: true, hookEnforcement: true, updatedAt: '2026-11-28T00:00:00Z' }),
      'utf8'
    );

    const res = readGlobalConfig({ homeDir, env: {}, version: '1.2.3' });
    assert.strictEqual(res.migrated, true);
    assert.ok(fs.existsSync(path.join(sdDir, 'config.yaml')));
    assert.strictEqual(res.data.schema_version, CONFIG_SCHEMA_VERSION);
    assert.strictEqual(res.data.defaults?.allowed, true);
    assert.strictEqual(res.data.global?.global_rules_enabled, true);

    const rawYaml = fs.readFileSync(path.join(sdDir, 'config.yaml'), 'utf8');
    assert.ok(rawYaml.includes(`# yaml-language-server: $schema=${getSchemaUrl({ version: '1.2.3' })}`));
    assert.ok(!rawYaml.includes('hookEnforcement'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('syncGlobalConfigOnUpdate updates local schema copy and refreshes $schema header to new version', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cfg-sync-'));
  try {
    const homeDir = path.join(tmp, 'home');
    writeGlobalConfig((_doc, helpers) => {
      helpers.set(['defaults', 'allowed'], false);
      helpers.set(['global', 'selected_agents'], ['antigravity', 'claude']);
    }, { homeDir, env: {}, version: '1.0.1' });

    const before = fs.readFileSync(path.join(homeDir, '.scriptdeck', 'config.yaml'), 'utf8');
    assert.ok(before.includes('/v1.0.1/config.schema.json'));

    const synced = syncGlobalConfigOnUpdate({ homeDir, env: {}, version: '2.0.0' });
    assert.strictEqual(synced.updated, true);
    assert.ok(synced.schemaCopyPath);
    assert.ok(fs.existsSync(synced.schemaCopyPath));

    const after = fs.readFileSync(path.join(homeDir, '.scriptdeck', 'config.yaml'), 'utf8');
    assert.ok(after.includes('/v2.0.0/config.schema.json'));
    const reloaded = readGlobalConfig({ homeDir, env: {} });
    assert.strictEqual(reloaded.data.defaults?.allowed, false);
    assert.deepStrictEqual(reloaded.data.global?.selected_agents, ['antigravity', 'claude']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resolveEffectiveProjectConfig merges global -> monorepo root -> sub-package layers and preserves comments', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cfg-inherit-'));
  try {
    const homeDir = path.join(tmp, 'home');
    writeGlobalConfig((_doc, helpers) => {
      helpers.set(['defaults', 'allowed'], false);
      helpers.set(['defaults', 'timeout_seconds'], 60);
      helpers.set(['defaults', 'env', 'GLOBAL_VAR'], '1');
    }, { homeDir, env: {}, version: '1.5.0' });

    const repoRoot = path.join(tmp, 'monorepo');
    const webPkg = path.join(repoRoot, 'apps', 'web');
    fs.mkdirSync(webPkg, { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n', 'utf8');
    fs.writeFileSync(
      path.join(repoRoot, '.scriptdeck.yaml'),
      [
        '# team header comment',
        'defaults:',
        '  env:',
        '    SHARED_ENV: root',
        'scripts:',
        '  lint:',
        '    allowed: true',
        ''
      ].join('\n'),
      'utf8'
    );

    // Commented package config updated programmatically
    fs.writeFileSync(
      path.join(webPkg, '.scriptdeck.yaml'),
      [
        '# keep this web comment',
        'scripts:',
        '  dev:',
        '    allowed: true',
        '    detach: true',
        '    description: Start Next.js dev server',
        ''
      ].join('\n'),
      'utf8'
    );

    updateProjectConfigDocument(webPkg, (_doc, helpers) => {
      helpers.setScriptAllowed('build:prod', false);
    }, { homeDir, env: {}, version: '1.5.0' });

    const updatedRaw = fs.readFileSync(path.join(webPkg, '.scriptdeck.yaml'), 'utf8');
    assert.ok(updatedRaw.includes('# keep this web comment'));
    assert.ok(updatedRaw.includes('/v1.5.0/config.schema.json'));

    const resolved = resolveEffectiveProjectConfig(webPkg, { homeDir, env: {}, version: '1.5.0' });
    const devPolicy = resolved.resolveScriptPolicy('dev');
    assert.strictEqual(devPolicy.allowed, true);
    assert.strictEqual(devPolicy.allowedSource, 'explicit');
    assert.strictEqual(devPolicy.detach, true);
    assert.strictEqual(devPolicy.timeout_seconds, 60);
    assert.strictEqual(devPolicy.description, 'Start Next.js dev server');
    assert.deepStrictEqual(devPolicy.env, { GLOBAL_VAR: '1', SHARED_ENV: 'root' });

    const lintPolicy = resolved.resolveScriptPolicy('lint');
    assert.strictEqual(lintPolicy.allowed, true);
    assert.strictEqual(lintPolicy.allowedSource, 'explicit');

    const unknownPolicy = resolved.resolveScriptPolicy('nuke');
    assert.strictEqual(unknownPolicy.allowed, false);
    assert.strictEqual(unknownPolicy.allowedSource, 'default');

    // Unsetting explicit allowed removes empty script map cleanly
    updateProjectConfigDocument(webPkg, (_doc, helpers) => {
      helpers.setScriptAllowed('build:prod', null);
    }, { homeDir, env: {}, version: '1.5.0' });
    const afterUnset = resolveEffectiveProjectConfig(webPkg, { homeDir, env: {}, version: '1.5.0' });
    assert.strictEqual(afterUnset.resolveScriptPolicy('build:prod').allowedSource, 'default');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validateConfigData rejects unknown keys/invalid types and applyProjectConfigPatch updates safely', () => {
  assert.strictEqual(validateConfigData({ unknown_key: 1 }).valid, false);
  assert.strictEqual(validateConfigData({ defaults: { lines: 999 } }).valid, false);
  assert.strictEqual(validateConfigData({ scripts: { dev: { allowed: 'yes' } } }).valid, false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cfg-patch-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const projDir = path.join(tmp, 'proj');
    fs.mkdirSync(projDir, { recursive: true });

    const res = applyProjectConfigPatch(projDir, {
      enabled: false,
      defaults: { timeout_seconds: 90 },
      scripts: {
        test: { allowed: true, args: ['--watch=false'], allow_args: false }
      }
    }, { homeDir, env: {}, version: '1.1.0' });

    assert.strictEqual(res.enabled, false);
    assert.strictEqual(res.resolveScriptPolicy('test').timeout_seconds, 90);
    assert.strictEqual(res.resolveScriptPolicy('test').allow_args, false);

    assert.throws(() => {
      applyProjectConfigPatch(projDir, { defaults: { bad_field: true } }, { homeDir, env: {} });
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('sanitizeMcpRunOptions and sanitizeMcpLogOptions respect defaults and locked fields', () => {
  const policy = {
    enabled: true,
    allowed: true,
    detach: true,
    timeout_seconds: 120,
    pty: false,
    lines: 80,
    strip_ansi: false,
    args: ['--ci'],
    allow_args: false,
    env: { SECRET: 'keep' },
    cwd: 'apps/api'
  };

  const runOpts = sanitizeMcpRunOptions({
    detach: false,
    args: ['--extra'],
    env: { SECRET: 'hacked' },
    cwd: '/tmp',
    allowed: true
  }, policy) as unknown as Record<string, unknown>;

  assert.strictEqual(runOpts.detach, false);
  assert.strictEqual(runOpts.timeout_seconds, 120);
  assert.strictEqual(runOpts.usePty, false);
  assert.deepStrictEqual(runOpts.args, ['--ci']);
  assert.strictEqual(runOpts.rejectedRuntimeArgs, true);
  assert.strictEqual(runOpts.env, undefined);
  assert.strictEqual(runOpts.cwd, undefined);

  const logOpts = sanitizeMcpLogOptions({}, policy);
  assert.strictEqual(logOpts.lines, 80);
  assert.strictEqual(logOpts.strip_ansi, false);

  const headerUpdated = applySchemaHeader('# yaml-language-server: $schema=https://old\nenabled: true\n', { version: '3.0.0' });
  assert.ok(headerUpdated.startsWith('# yaml-language-server: $schema=https://github.com/arashi-dev/scriptdeck/releases/download/v3.0.0/config.schema.json'));
});

test('syncGlobalConfigOnUpdate reports migrated and schemaUpdated and honors dryRun', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-sync-upd-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const sdHome = path.join(homeDir, '.scriptdeck');
    fs.mkdirSync(sdHome, { recursive: true });
    fs.writeFileSync(path.join(sdHome, 'config.json'), JSON.stringify({
      defaultAllowed: false,
      globalRulesEnabled: true
    }), 'utf8');

    const dry = syncGlobalConfigOnUpdate({
      homeDir,
      scriptdeckHome: sdHome,
      version: '2.0.0',
      dryRun: true
    });
    assert.strictEqual(dry.updated, true);
    assert.strictEqual(dry.migrated, true);
    assert.strictEqual(dry.schemaUpdated, true);
    assert.strictEqual(fs.existsSync(path.join(sdHome, 'config.yaml')), false);
    assert.strictEqual(fs.existsSync(path.join(sdHome, 'config.schema.json')), false);

    const applied = syncGlobalConfigOnUpdate({
      homeDir,
      scriptdeckHome: sdHome,
      version: '2.0.0',
      dryRun: false
    });
    assert.strictEqual(applied.updated, true);
    assert.strictEqual(applied.migrated, true);
    assert.strictEqual(applied.schemaUpdated, true);
    assert.ok(fs.existsSync(path.join(sdHome, 'config.yaml')));
    assert.ok(fs.existsSync(path.join(sdHome, 'config.schema.json')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
