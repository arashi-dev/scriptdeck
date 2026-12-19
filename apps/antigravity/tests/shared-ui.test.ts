import { test } from 'bun:test';
import assert from 'node:assert';
import { ProjectMatcher } from '../src/shared/project-matcher.ts';
import { ScriptDeckState } from '../src/shared/state.ts';
import { deriveProjectStatusSummary, formatStatusBreakdown, deriveGlobalDeckSummary } from '../src/shared/status-summary.ts';
import { ansiToHtml, stripAnsi, formatScriptDuration } from '../src/shared/formatters.ts';
import { renderScriptListHtml } from '../src/shared/deck-shell.ts';
import { getDeckStyles } from '../src/shared/deck-styles.ts';
import { renderUpdateBannerHtml } from '../src/shared/update-banner.ts';
import { detectBinaryPrompt } from '../src/shared/prompt-utils.ts';
import { clearMemoryPrefs, readPref, writePref } from '../src/shared/storage.ts';
import { LogViewportUpdater, patchScriptList, updateDurationNodes } from '../src/shared/dom-patch.ts';
import { icons } from '../src/shared/icons.ts';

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

test('ScriptDeckState & deck-styles: moves pinned project to index 0 and maps full SEP-1865 + AGY tokens', () => {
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
  for (const token of [
    '--color-background-primary',
    '--color-background-secondary',
    '--color-background-tertiary',
    '--color-background-inverse',
    '--color-background-info',
    '--color-background-danger',
    '--color-background-warning',
    '--color-background-success',
    '--color-text-primary',
    '--color-text-secondary',
    '--color-text-tertiary',
    '--color-text-inverse',
    '--color-text-info',
    '--color-text-danger',
    '--color-text-warning',
    '--color-text-success',
    '--color-border-primary',
    '--color-border-secondary',
    '--color-ring-primary',
    '--font-sans',
    '--agy-bg',
    '--agy-text-main',
    '.sd-ws-trigger',
    '.sd-prompt-card',
    '.sd-split-handle',
    '.sd-jump-latest',
    '.sd-logs-output.is-wrap',
    ':focus-visible'
  ]) {
    assert.ok(css.includes(token), `Expected CSS to include ${token}`);
  }

  // Ensure inline SVG icons render cleanly without raw Unicode action glyphs
  assert.ok(icons.play().includes('<svg'));
  assert.ok(icons.brandLogo().includes('<svg'));
  assert.strictEqual(/[▶⏹↻★☆×]/.test(icons.play() + icons.stop() + icons.restart() + icons.star() + icons.close()), false);
});

test('detectBinaryPrompt: detects yes/no variants and default choices', () => {
  assert.deepStrictEqual(detectBinaryPrompt('Apply migrations? [y/N]'), { isBinary: true, defaultChoice: 'no' });
  assert.deepStrictEqual(detectBinaryPrompt('Continue? [Y/n]'), { isBinary: true, defaultChoice: 'yes' });
  assert.deepStrictEqual(detectBinaryPrompt('Overwrite file? [y/n]'), { isBinary: true, defaultChoice: null });
  assert.deepStrictEqual(detectBinaryPrompt('Proceed? (y/n)'), { isBinary: true, defaultChoice: null });
  assert.deepStrictEqual(detectBinaryPrompt('Proceed? (Y/n)'), { isBinary: true, defaultChoice: 'yes' });
  assert.deepStrictEqual(detectBinaryPrompt('Enter API token:'), { isBinary: false, defaultChoice: null });
  assert.deepStrictEqual(detectBinaryPrompt(null), { isBinary: false, defaultChoice: null });
});

test('storage: falls back cleanly to memory when localStorage throws or is absent', () => {
  clearMemoryPrefs();
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError: blocked');
    }
  });
  try {
    assert.strictEqual(readPref('scriptdeck.splitRatio', '0.44'), '0.44');
    writePref('scriptdeck.splitRatio', '0.62');
    assert.strictEqual(readPref('scriptdeck.splitRatio', '0.44'), '0.62');
  } finally {
    if (origDesc) Object.defineProperty(globalThis, 'localStorage', origDesc);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test('ScriptDeckState: drawer mode, split clamping, pending actions, and cross-workspace attention ordering', () => {
  const state = new ScriptDeckState();
  assert.strictEqual(state.setSplitRatio(0.95), 0.78);
  assert.strictEqual(state.setSplitRatio(0.05), 0.22);
  state.setDrawerMode('maximized');
  assert.strictEqual(state.drawerMode, 'maximized');

  state.setPendingAction('ws-a', 'dev', 'stop', true);
  assert.strictEqual(state.isActionPending('ws-a', 'dev', 'stop'), true);
  assert.strictEqual(state.isScriptBusy('ws-a', 'dev'), true);
  state.setPendingAction('ws-a', 'dev', 'stop', false);
  assert.strictEqual(state.isScriptBusy('ws-a', 'dev'), false);

  state.applySyncSnapshot({
    projects: [
      { label: 'Alpha', dir: '/ws/alpha', labels: ['Alpha'] },
      { label: 'Beta', dir: '/ws/beta', labels: ['Beta'] },
      { label: 'Gamma', dir: '/ws/gamma', labels: ['Gamma'] }
    ],
    statuses: [
      { name: 'dev', dir: '/ws/alpha', status: 'running' },
      { name: 'migrate', dir: '/ws/beta', status: 'needs_interaction', prompt: 'Proceed? [y/N]' },
      { name: 'check', dir: '/ws/gamma', status: 'failed', exitCode: 101 }
    ]
  });

  const attention = state.getAttentionTasks();
  assert.deepStrictEqual(attention.map((t) => t.name), ['check', 'migrate', 'dev']);
  assert.strictEqual(state.getBackgroundAttentionSeverity(state.getCanonicalKey('/ws/alpha')), 'error');
  assert.strictEqual(state.getBackgroundAttentionSeverity(state.getCanonicalKey('/ws/gamma')), 'interaction');
  assert.strictEqual(state.getBackgroundAttentionSeverity(null), 'error');
});

test('renderScriptListHtml & dom-patch: renders prompt card, exit code, description, and patches incrementally', () => {
  const html = renderScriptListHtml([
    {
      name: 'migrate',
      command: 'pnpm migrate',
      description: 'Run pending DB migrations',
      status: 'needs_interaction',
      prompt: 'Apply 3 migrations? [y/N]'
    },
    {
      name: 'check',
      command: 'cargo check',
      status: 'failed',
      exitCode: 101
    }
  ]);

  assert.ok(html.includes('Run pending DB migrations'));
  assert.ok(html.includes('Apply 3 migrations? [y/N]'));
  assert.ok(html.includes('data-prompt-reply="yes"'));
  assert.ok(html.includes('data-prompt-reply="no"'));
  assert.ok(html.includes('exit 101'));
  assert.ok(html.includes('data-action="reset"'));

  // Minimal DOM mock for incremental duration tick & log append verification
  const durEl = {
    textContent: '1s',
    style: { display: '' },
    getAttribute: (k: string) => (k === 'data-duration' ? 'dev' : null)
  };
  const mockContainer = {
    innerHTML: '',
    querySelectorAll: (sel: string) => (sel === '[data-duration]' ? [durEl] : [])
  } as unknown as HTMLElement;
  const changed = updateDurationNodes(mockContainer, [
    { name: 'dev', status: 'running', startedAt: Date.now() - 5000 }
  ]);
  assert.strictEqual(changed, true);
  assert.ok(durEl.textContent.endsWith('s') && durEl.textContent !== '1s');

  // Verify LogViewportUpdater incremental append vs filter rebuild
  const appendedNodes: Array<{ className: string; innerHTML: string }> = [];
  const fakeOut = {
    innerHTML: '',
    scrollTop: 0,
    scrollHeight: 120,
    querySelector: () => null,
    appendChild(node: { children?: Array<{ className: string; innerHTML: string }> }) {
      if (node.children) appendedNodes.push(...node.children);
    }
  } as unknown as HTMLElement;
  const fakeDoc = {
    createElement() {
      return { className: '', innerHTML: '' };
    },
    createDocumentFragment() {
      const children: Array<{ className: string; innerHTML: string }> = [];
      return {
        childNodes: children,
        children,
        appendChild(c: { className: string; innerHTML: string }) {
          children.push(c);
        }
      };
    }
  } as unknown as Document;

  const updater = new LogViewportUpdater();
  const tab = {
    id: 'a::dev',
    scriptName: 'dev',
    project: '/ws/a',
    canonicalKey: 'a',
    lines: [{ text: 'first\n' }],
    followScroll: true,
    version: 1
  };
  const r1 = updater.render(fakeOut, fakeDoc, tab, '');
  assert.strictEqual(r1.rebuilt, true);
  assert.strictEqual(r1.matchedCount, 1);

  tab.lines.push({ text: 'second\n' });
  const r2 = updater.render(fakeOut, fakeDoc, tab, '');
  assert.strictEqual(r2.rebuilt, false);
  assert.strictEqual(appendedNodes.length, 1);
  assert.ok(appendedNodes[0]?.innerHTML.includes('second'));

  const r3 = updater.render(fakeOut, fakeDoc, tab, 'second');
  assert.strictEqual(r3.rebuilt, true);
  assert.strictEqual(r3.matchedCount, 1);

  // Fallback patchScriptList cleanly updates innerHTML on minimal container
  patchScriptList(mockContainer, fakeDoc, [{ name: 'build', command: 'vite build', status: 'idle' }]);
  assert.ok(mockContainer.innerHTML.includes('data-script-row="build"'));
});
