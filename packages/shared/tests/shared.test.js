import test from 'node:test';
import assert from 'node:assert';
import {
  DEFAULT_PORT,
  DEFAULT_HOST,
  SCRIPT_STATUS,
  API_ROUTES,
  WS_EVENT_TYPES,
  getApiBaseUrl,
  getWsStreamUrl,
  isActiveScriptStatus,
  isIdleScriptStatus,
  normalizeProjectKey,
  sortScriptsWithFavorites
} from '../src/index.js';

test('shared package exports expected constants and route builders', () => {
  assert.strictEqual(DEFAULT_PORT, 54321);
  assert.strictEqual(DEFAULT_HOST, '127.0.0.1');
  assert.strictEqual(API_ROUTES.SCRIPTS, '/api/scripts');
  assert.strictEqual(API_ROUTES.STREAM, '/api/stream');
  assert.strictEqual(API_ROUTES.PS, '/api/ps');
  assert.strictEqual(API_ROUTES.PROJECTS, '/api/projects');
  assert.strictEqual(API_ROUTES.STOP_ALL, '/api/stop-all');
  assert.strictEqual(WS_EVENT_TYPES.LOG, 'log');
  assert.strictEqual(WS_EVENT_TYPES.STATUS, 'status');
  assert.strictEqual(WS_EVENT_TYPES.SYNC, 'sync');
  assert.strictEqual(WS_EVENT_TYPES.FAVORITES_CHANGED, 'favorites_changed');
  assert.strictEqual(WS_EVENT_TYPES.PROJECTS_CHANGED, 'projects_changed');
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
});
