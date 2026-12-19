import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PORT,
  DEFAULT_HOST,
  GITHUB_OWNER,
  GITHUB_REPO,
  NPM_PACKAGE_NAME,
  RELEASE_MANIFEST_URL,
  SCRIPT_STATUS,
  API_ROUTES,
  MCP_APP_RESOURCE_URI,
  MCP_APP_MIME_TYPE,
  WS_EVENT_TYPES,
  getApiBaseUrl,
  getWsStreamUrl,
  isActiveScriptStatus,
  isIdleScriptStatus,
  normalizeProjectKey,
  sortScriptsWithFavorites,
  formatEndpointAddress,
  formatExposedEndpoint,
  formatEndpointsCommaList,
  getEndpointBrowserUrl,
  type ExposedEndpoint,
  parseSemver,
  compareSemver,
  getRuntimeVersion,
  getInstallMode,
  getScriptDeckHome,
  getPlatformKey,
  getArchiveExtension,
  writeCurrentManifest,
  readCurrentManifest,
  ensureStagedLaunchers,
  pruneStagedVersions
} from '../src/index.ts';

test('shared package exports expected constants and route builders', () => {
  assert.strictEqual(DEFAULT_PORT, 54321);
  assert.strictEqual(DEFAULT_HOST, '127.0.0.1');
  assert.strictEqual(GITHUB_OWNER, 'arashi-dev');
  assert.strictEqual(GITHUB_REPO, 'scriptdeck');
  assert.strictEqual(NPM_PACKAGE_NAME, 'scriptdeck');
  assert.strictEqual(
    RELEASE_MANIFEST_URL,
    'https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json'
  );
  assert.strictEqual(API_ROUTES.SCRIPTS, '/api/scripts');
  assert.strictEqual(API_ROUTES.STREAM, '/api/stream');
  assert.strictEqual(API_ROUTES.EVENTS, '/api/events');
  assert.strictEqual(MCP_APP_RESOURCE_URI, 'ui://scriptdeck/deck.html');
  assert.strictEqual(MCP_APP_MIME_TYPE, 'text/html;profile=mcp-app');
  assert.strictEqual(API_ROUTES.PS, '/api/ps');
  assert.strictEqual(API_ROUTES.PROJECTS, '/api/projects');
  assert.strictEqual(API_ROUTES.STOP_ALL, '/api/stop-all');
  assert.strictEqual(API_ROUTES.UPDATE_STATUS, '/api/update/status');
  assert.strictEqual(API_ROUTES.UPDATE, '/api/update');
  assert.strictEqual(WS_EVENT_TYPES.LOG, 'log');
  assert.strictEqual(WS_EVENT_TYPES.STATUS, 'status');
  assert.strictEqual(WS_EVENT_TYPES.SYNC, 'sync');
  assert.strictEqual(WS_EVENT_TYPES.FAVORITES_CHANGED, 'favorites_changed');
  assert.strictEqual(WS_EVENT_TYPES.PROJECTS_CHANGED, 'projects_changed');
  assert.strictEqual(WS_EVENT_TYPES.UPDATE_STATUS, 'update_status');
  assert.strictEqual(SCRIPT_STATUS.NEEDS_INTERACTION, 'needs_interaction');
  assert.strictEqual(getApiBaseUrl(54321), 'http://127.0.0.1:54321');
  assert.strictEqual(getWsStreamUrl(54321), 'ws://127.0.0.1:54321/api/stream');
});

test('status helpers and normalizeProjectKey handle cross-platform inputs', () => {
  assert.strictEqual(isActiveScriptStatus('running'), true);
  assert.strictEqual(isActiveScriptStatus('needs_interaction'), true);
  assert.strictEqual(isActiveScriptStatus('failed'), false);
  assert.strictEqual(isIdleScriptStatus(undefined), true);
  assert.strictEqual(isIdleScriptStatus('idle'), true);
  assert.strictEqual(isIdleScriptStatus('stopped'), false);

  assert.strictEqual(normalizeProjectKey(null), '__default__');
  assert.strictEqual(normalizeProjectKey('  '), '__default__');
  assert.strictEqual(normalizeProjectKey('My-App'), 'my-app');
  assert.strictEqual(normalizeProjectKey('E:\\Arash\\Dev\\Project\\'), 'e:/arash/dev/project');
  assert.strictEqual(normalizeProjectKey('file:///E:/Arash/Dev/Project'), 'e:/arash/dev/project');
});

test('parseSemver and compareSemver handle standard, v-prefixed, and prerelease versions', () => {
  assert.deepStrictEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: [] });
  assert.strictEqual(parseSemver('not-a-version'), null);

  assert.strictEqual(compareSemver('1.0.0', '1.0.0'), 0);
  assert.strictEqual(compareSemver('v1.1.0', '1.0.9'), 1);
  assert.strictEqual(compareSemver('1.0.0', '1.0.1'), -1);
  assert.strictEqual(compareSemver('1.2.0', '1.2.0-beta.1'), 1);
  assert.strictEqual(compareSemver('1.2.0-alpha.2', '1.2.0-alpha.10'), -1);
  assert.strictEqual(compareSemver('1.2.0-beta.1', '1.2.0-alpha.9'), 1);
});

test('getRuntimeVersion and getInstallMode distinguish dev checkout vs staged runtime', () => {
  assert.ok(getRuntimeVersion());
  assert.strictEqual(getInstallMode({ env: {} }), 'dev');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-shared-test-'));
  try {
    const fakeHome = path.join(tmpRoot, 'home');
    const stagedVerDir = path.join(fakeHome, '.scriptdeck', 'versions', '2.3.4', 'core', 'src');
    fs.mkdirSync(stagedVerDir, { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.scriptdeck', 'versions', '2.3.4', 'runtime-manifest.json'),
      JSON.stringify({ version: '2.3.4' }),
      'utf8'
    );

    assert.strictEqual(getScriptDeckHome({ homeDir: fakeHome, env: {} }), path.join(fakeHome, '.scriptdeck'));
    assert.strictEqual(
      getInstallMode({ fromDir: stagedVerDir, homeDir: fakeHome, env: {} }),
      'staged'
    );
    assert.strictEqual(
      getRuntimeVersion({ fromDir: stagedVerDir, ignoreEnv: true }),
      '2.3.4'
    );
    assert.strictEqual(getPlatformKey('linux', 'arm64'), 'linux-arm64');
    assert.strictEqual(getArchiveExtension('win32'), 'zip');
    assert.strictEqual(getArchiveExtension('darwin'), 'tar.gz');

    writeCurrentManifest('v2.3.4', { homeDir: fakeHome, env: {} });
    assert.strictEqual(readCurrentManifest({ homeDir: fakeHome, env: {} })?.version, '2.3.4');

    const launchers = ensureStagedLaunchers({ homeDir: fakeHome, env: {} });
    assert.ok(fs.existsSync(launchers.launchCorePath));
    assert.ok(fs.existsSync(launchers.launchCliPath));
    assert.ok(fs.existsSync(launchers.cmdPath));
    assert.ok(fs.existsSync(launchers.posixPath));
    assert.ok(fs.readFileSync(launchers.launchCorePath, 'utf8').includes("'apps', 'core', 'dist', 'index.js'"));
    assert.ok(fs.readFileSync(launchers.launchCliPath, 'utf8').includes("'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'"));

    for (const v of ['1.0.0', '2.0.0', '2.3.0']) {
      fs.mkdirSync(path.join(fakeHome, '.scriptdeck', 'versions', v), { recursive: true });
    }
    const pruned = pruneStagedVersions('2.3.4', { homeDir: fakeHome, env: {}, keepRollbackCount: 1 });
    assert.deepStrictEqual(pruned.kept, ['2.3.4', '2.3.0']);
    assert.deepStrictEqual(pruned.removed, ['2.0.0', '1.0.0']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('sortScriptsWithFavorites: favorites top alpha-numeric, non-favorites non-idle first then idle alpha-numeric', () => {
  const scripts = [
    { name: 'format', status: 'idle', isFavorite: false },
    { name: 'test', status: 'running', isFavorite: false },
    { name: 'dev', status: 'idle', isFavorite: true },
    { name: 'lint', status: 'failed', isFavorite: false },
    { name: 'build', status: 'running', isFavorite: true },
    { name: 'clean', status: undefined, isFavorite: false },
    { name: 'check', status: 'success', isFavorite: false },
    { name: 'ask', status: 'needs_interaction', isFavorite: false },
    { name: 'preview', status: 'stopped', isFavorite: false },
    { name: 'alpha-idle', status: 'idle', isFavorite: false }
  ];

  const sorted = sortScriptsWithFavorites(scripts);
  assert.deepStrictEqual(
    sorted.map((s) => s.name),
    [
      // Favorites (alpha-numeric regardless of idle/running)
      'build',
      'dev',
      // Non-favorites non-idle (alpha-numeric)
      'ask',
      'check',
      'lint',
      'preview',
      'test',
      // Non-favorites idle (alpha-numeric)
      'alpha-idle',
      'clean',
      'format'
    ]
  );

  // Disallowed scripts always sort last regardless of favorite or running status
  const policySorted = sortScriptsWithFavorites([
    { name: 'nuke', status: 'idle', allowed: false, isFavorite: true },
    { name: 'dev', status: 'running', allowed: true },
    { name: 'build', status: 'idle', allowed: true },
    { name: 'deploy', status: 'running', allowed: false }
  ]);
  assert.deepStrictEqual(
    policySorted.map((s) => s.name),
    ['dev', 'build', 'nuke', 'deploy']
  );
});

test('endpoint formatting helpers handle IPv4, IPv6, plain fallback, and browser URLs', () => {
  assert.strictEqual(formatEndpointAddress('0.0.0.0', 3000), '0.0.0.0:3000');
  assert.strictEqual(formatEndpointAddress('::1', 4000), '[::1]:4000');
  assert.strictEqual(formatEndpointAddress('[::]', 5173), '[::]:5173');

  const httpEp: ExposedEndpoint = {
    ip: '0.0.0.0',
    port: 3000,
    transport: 'tcp',
    protocol: 'http',
    display: 'http://0.0.0.0:3000'
  };
  const wsEp: ExposedEndpoint = {
    ip: '127.0.0.1',
    port: 4000,
    transport: 'tcp',
    protocol: 'ws',
    display: 'ws://127.0.0.1:4000'
  };
  const plainEp: ExposedEndpoint = {
    ip: '::1',
    port: 8080,
    transport: 'tcp',
    protocol: null,
    display: '[::1]:8080'
  };

  assert.strictEqual(formatExposedEndpoint(httpEp), 'http://0.0.0.0:3000');
  assert.strictEqual(formatExposedEndpoint(wsEp), 'ws://127.0.0.1:4000');
  assert.strictEqual(formatExposedEndpoint(plainEp), '[::1]:8080');
  assert.strictEqual(
    formatEndpointsCommaList([httpEp, wsEp, plainEp]),
    'http://0.0.0.0:3000, ws://127.0.0.1:4000, [::1]:8080'
  );
  assert.strictEqual(formatEndpointsCommaList([]), '');

  assert.strictEqual(getEndpointBrowserUrl(httpEp), 'http://127.0.0.1:3000');
  assert.strictEqual(
    getEndpointBrowserUrl({ ip: '::', port: 5173, protocol: 'https' }),
    'https://127.0.0.1:5173'
  );
  assert.strictEqual(
    getEndpointBrowserUrl({ ip: '::1', port: 5173, protocol: 'http' }),
    'http://[::1]:5173'
  );
  assert.strictEqual(getEndpointBrowserUrl(wsEp), null);
  assert.strictEqual(getEndpointBrowserUrl(plainEp), null);
});
