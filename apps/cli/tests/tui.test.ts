import { test } from 'bun:test';
import assert from 'node:assert';
import {
  createTuiState,
  formatAllowedLabel,
  renderTuiFrame,
  handleTuiKey,
  type TuiActions
} from '../src/tui.ts';

test('tui: formatAllowedLabel distinguishes explicit vs inherited allowance', () => {
  assert.strictEqual(formatAllowedLabel({ allowed: true, allowedSource: 'explicit' }), 'yes');
  assert.strictEqual(formatAllowedLabel({ allowed: false, allowedSource: 'explicit' }), 'no');
  assert.strictEqual(formatAllowedLabel({ allowed: true, allowedSource: 'default' }), 'yes (default)');
  assert.strictEqual(formatAllowedLabel({ allowed: false, allowedSource: 'default' }), 'no (default)');
});

test('tui: renderTuiFrame prints columns, policy tags, and empty-manifest message cleanly', () => {
  const state = createTuiState({
    dir: '/workspace/demo',
    enabled: true,
    defaults: { allowed: true },
    scripts: [
      {
        name: 'dev',
        runner: 'pnpm',
        allowed: true,
        allowedSource: 'explicit',
        status: 'running',
        detach: true,
        timeout_seconds: 45,
        rawCommand: 'vite'
      },
      {
        name: 'build:staging',
        runner: 'pnpm',
        allowed: false,
        allowedSource: 'explicit',
        status: 'idle',
        detach: false,
        timeout_seconds: 60,
        rawCommand: 'vite build'
      }
    ]
  });

  const frame = renderTuiFrame(state, { cols: 110, rows: 20, noColor: true });
  assert.ok(frame.includes('SCRIPT'));
  assert.ok(frame.includes('ALLOWED'));
  assert.ok(frame.includes('STATUS'));
  assert.ok(frame.includes('pnpm dev'));
  assert.ok(frame.includes('yes'));
  assert.ok(frame.includes('pnpm build:staging'));
  assert.ok(frame.includes('no'));
  assert.ok(frame.includes('[Space] allow/disallow'));

  const emptyState = createTuiState({ dir: '/workspace/empty', scripts: [] });
  const emptyFrame = renderTuiFrame(emptyState, { noColor: true });
  assert.ok(emptyFrame.includes('No supported script manifests found'));
});

test('tui: handleTuiKey handles navigation, filtering, toggles, and manual run on disallowed scripts', async () => {
  const calls: unknown[][] = [];
  const state = createTuiState({
    dir: '/workspace/demo',
    scripts: [
      { name: 'dev', allowed: true, allowedSource: 'explicit' },
      { name: 'start', allowed: false, allowedSource: 'explicit' }
    ]
  });

  const actions: TuiActions = {
    onToggleAllow: (s) => {
      calls.push(['toggle', s.name]);
    },
    onUnsetAllow: (s) => {
      calls.push(['unset', s.name]);
    },
    onRun: (s, opts) => {
      calls.push(['run', s.name, opts.detach]);
    },
    onStop: (s) => {
      calls.push(['stop', s.name]);
    },
    onLogs: (s) => {
      calls.push(['logs', s.name]);
    },
    onEditConfig: () => {
      calls.push(['edit']);
    }
  };

  // Move down to disallowed `start`
  await handleTuiKey(state, '\x1b[B', actions);
  assert.strictEqual(state.selectedIndex, 1);

  // Run disallowed script attached and detached
  await handleTuiKey(state, 'r', actions);
  await handleTuiKey(state, 'd', actions);
  assert.deepStrictEqual(calls.slice(0, 2), [
    ['run', 'start', false],
    ['run', 'start', true]
  ]);

  // Toggle allow, unset default, stop, logs, edit
  await handleTuiKey(state, ' ', actions);
  await handleTuiKey(state, 'u', actions);
  await handleTuiKey(state, 'x', actions);
  await handleTuiKey(state, 'l', actions);
  await handleTuiKey(state, 'e', actions);
  assert.deepStrictEqual(calls.slice(2), [
    ['toggle', 'start'],
    ['unset', 'start'],
    ['stop', 'start'],
    ['logs', 'start'],
    ['edit']
  ]);

  // Filter mode
  await handleTuiKey(state, '/', actions);
  assert.strictEqual(state.isFiltering, true);
  await handleTuiKey(state, 'd', actions);
  await handleTuiKey(state, 'e', actions);
  await handleTuiKey(state, '\r', actions);
  assert.strictEqual(state.isFiltering, false);
  assert.strictEqual(state.filterQuery, 'de');

  // Quit
  const quitRes = await handleTuiKey(state, 'q', actions);
  assert.strictEqual(quitRes.exit, true);
});
