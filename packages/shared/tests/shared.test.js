import test from 'node:test';
import assert from 'node:assert';
import {
  DEFAULT_PORT,
  DEFAULT_HOST,
  API_ROUTES,
  WS_EVENT_TYPES,
  getApiBaseUrl,
  getWsStreamUrl
} from '../src/index.js';

test('shared package exports expected constants and route builders', () => {
  assert.strictEqual(DEFAULT_PORT, 54321);
  assert.strictEqual(DEFAULT_HOST, '127.0.0.1');
  assert.strictEqual(API_ROUTES.SCRIPTS, '/api/scripts');
  assert.strictEqual(API_ROUTES.STREAM, '/api/stream');
  assert.strictEqual(WS_EVENT_TYPES.LOG, 'log');
  assert.strictEqual(WS_EVENT_TYPES.STATUS, 'status');
  assert.strictEqual(getApiBaseUrl(54321), 'http://127.0.0.1:54321');
  assert.strictEqual(getWsStreamUrl(54321), 'ws://127.0.0.1:54321/api/stream');
});
