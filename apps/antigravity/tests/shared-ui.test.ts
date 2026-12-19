import { test } from 'bun:test';
import assert from 'node:assert';
import { ProjectMatcher } from '../src/shared/project-matcher.ts';
import { ScriptDeckState } from '../src/shared/state.ts';
import { deriveProjectStatusSummary, formatStatusBreakdown, deriveGlobalDeckSummary } from '../src/shared/status-summary.ts';
import { ansiToHtml, stripAnsi, formatScriptDuration } from '../src/shared/formatters.ts';
import { renderScriptListHtml } from '../src/shared/deck-shell.ts';
import { getDeckStyles } from '../src/shared/deck-styles.ts';
import { renderUpdateBannerHtml } from '../src/shared/update-banner.ts';

test('ProjectMatcher: bridges workspace paths, aliases, and display labels across platforms', () => {
  const matcher = new ProjectMatcher();
  matcher.ingestProjects([
    { label: 'alpha-display', dir: 'E:\\dev\\AlphaApp', labels: ['AlphaApp', 'Alpha Display'], hasPackageJson: true }
  ]);
  matcher.registerProjectLabel('Alpha Display');

  const keyFromPath = matcher.resolveCanonicalKey({ project: 'e:\\dev\\alphaapp', dir: 'E:\\dev\\AlphaApp' });
  const keyFromLabel = matcher.resolveKeyForProjectLabel('Alpha Display');
  assert.strictEqual(keyFromPath, keyFromLabel);
  assert.strictEqual(matcher.matchesProject('Alpha Display', { dir: 'E:\\dev\\AlphaApp' }), true);
  assert.strictEqual(matcher.matchesProject('Alpha Display', { dir: 'E:\\dev\\BetaApp' }), false);
  assert.strictEqual(matcher.getDisplayLabel(keyFromPath), 'Alpha Display');
});

test('ScriptDeckState: sync snapshot, status events, favorites, and log tab ring state work consistently', () => {
  const state = new ScriptDeckState();
  state.setProjectScripts('AlphaApp', {
    dir: 'E:\\dev\\AlphaApp',
    labels: ['AlphaApp'],
    packageManager: 'pnpm',
    scripts: [
      { name: 'dev', status: 'running', pid: 100 },
      { name: 'build', status: 'idle', isFavorite: false }
    ]
  });

  state.applySyncSnapshot({
    projects: [{ label: 'AlphaApp', dir: 'E:\\dev\\AlphaApp', labels: ['AlphaApp'] }],
    statuses: [{ name: 'build', project: 'E:\\dev\\AlphaApp', status: 'failed', exitCode: 1 }]
  });

  const cached = state.getCachedProjectScripts('AlphaApp');
  assert.strictEqual(cached?.scripts.find((s) => s.name === 'dev')?.status, 'idle');
  assert.strictEqual(cached?.scripts.find((s) => s.name === 'build')?.status, 'failed');

  state.applyFavoritesEvent({ dir: 'E:\\dev\\AlphaApp', favorites: ['build'] });
  assert.strictEqual(cached?.scripts.find((s) => s.name === 'build')?.isFavorite, true);

  const tab1 = state.openOrFocusLogTab('dev', 'E:\\dev\\AlphaApp', [{ text: 'booting\n' }]);
  const tab2 = state.openOrFocusLogTab('dev', 'E:\\dev\\AlphaApp');
  assert.strictEqual(tab1.id, tab2.id);
  assert.strictEqual(state.appendLogEntry('dev', 'E:\\dev\\AlphaApp', { text: 'ready\n' }), true);
  assert.strictEqual(state.getActiveLogTab()?.lines.length, 2);

  state.closeLogTab(tab1.id);
  assert.strictEqual(state.getActiveLogTab(), null);
});

test('status-summary: prioritizes error > interaction > running and summarizes endpoints', () => {
  const mixed = deriveProjectStatusSummary([
    { name: 'dev', status: 'running', ports: [{ ip: '127.0.0.1', port: 3000, transport: 'tcp', protocol: 'http', display: 'http://127.0.0.1:3000' }] },
    { name: 'ask', status: 'needs_interaction' },
    { name: 'lint', status: 'failed', exitCode: 2 }
  ]);
  assert.strictEqual(mixed.colorType, 'error');
  assert.strictEqual(mixed.badgeCount, 3);
  assert.ok(formatStatusBreakdown(mixed).includes('1 running, 1 needs input, 1 failed'));
  assert.ok(formatStatusBreakdown(mixed).includes('http://127.0.0.1:3000'));

  const globalSummary = deriveGlobalDeckSummary([{ status: 'running' }, { status: 'needs_interaction' }]);
  assert.strictEqual(globalSummary.colorType, 'interaction');
  assert.strictEqual(globalSummary.activeCount, 2);
});

test('formatters: safely converts ANSI SGR colors and strips escape sequences', () => {
  const esc = String.fromCharCode(0x1b);
  const colored = `${esc}[32mOK${esc}[0m <tag>`;
  assert.strictEqual(stripAnsi(colored), 'OK <tag>');
  const html = ansiToHtml(colored);
  assert.ok(html.includes('<span style="color:'));
  assert.ok(html.includes('&lt;tag&gt;'));
  assert.strictEqual(formatScriptDuration({ status: 'success', durationMs: 450 }), '450ms');
});

test('renderScriptListHtml & renderUpdateBannerHtml: sorts favorites top alphanumerically, renders badges and updates', () => {
  const html = renderScriptListHtml([
    { name: 'zeta', command: 'echo z', status: 'idle', isFavorite: false },
    { name: 'beta', command: 'echo b', status: 'running', isFavorite: true, ports: [{ ip: '127.0.0.1', port: 5173, transport: 'tcp', protocol: 'http', display: 'http://127.0.0.1:5173' }] },
    { name: 'alpha', command: 'echo a', status: 'idle', isFavorite: true },
    { name: 'gamma', command: 'echo g', status: 'idle', allowed: false }
  ]);

  const alphaIdx = html.indexOf('data-script-row="alpha"');
  const betaIdx = html.indexOf('data-script-row="beta"');
  const zetaIdx = html.indexOf('data-script-row="zeta"');
  const gammaIdx = html.indexOf('data-script-row="gamma"');
  assert.ok(alphaIdx >= 0 && betaIdx > alphaIdx && zetaIdx > betaIdx && gammaIdx > zetaIdx);
  assert.ok(html.includes('disallowed'));
  assert.ok(html.includes('http://127.0.0.1:5173'));

  const updateHtml = renderUpdateBannerHtml({ updateInfo: { updateAvailable: true, latestVersion: '1.5.0' } });
  assert.ok(updateHtml.includes('ScriptDeck v1.5.0 available'));
});

test('ScriptDeckState & deck-styles: moves pinned project to index 0 and styles sticky chip with opaque background', () => {
  const state = new ScriptDeckState();
  state.applySyncSnapshot({
    projects: [
      { label: 'Alpha', dir: '/ws/alpha', labels: ['Alpha'] },
      { label: 'Beta', dir: '/ws/beta', labels: ['Beta'] },
      { label: 'Gamma', dir: '/ws/gamma', labels: ['Gamma'] }
    ],
    lastActiveProject: { dir: '/ws/gamma', labels: ['Gamma'] }
  });
  state.pinnedProjectKey = state.getCanonicalKey('/ws/gamma');
  state.pinnedProjectSource = 'daemon';

  const ordered = state.getOrderedProjects();
  assert.strictEqual(ordered[0]?.dir, '/ws/gamma');
  assert.strictEqual(ordered[1]?.dir, '/ws/alpha');
  assert.strictEqual(ordered[2]?.dir, '/ws/beta');

  const css = getDeckStyles();
  assert.ok(css.includes('.sd-project-chip-wrap.is-pinned'));
  assert.ok(css.includes('position: sticky'));
  assert.ok(css.includes('left: 0'));
  assert.ok(css.includes('background: var(--sd-bg)'));
});
