import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createSidecarHttpTransport } from '../src/sidecar-ui/main.ts';
import { ScriptDeckShell, type DeckTransport } from '../src/shared/deck-shell.ts';

interface MockElement {
  id: string;
  innerHTML: string;
  textContent: string;
  className: string;
  scrollTop: number;
  scrollHeight: number;
  value: string;
  style: Record<string, string>;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev?: unknown) => void>>;
  addEventListener: (evt: string, cb: (ev?: unknown) => void) => void;
  setAttribute: (name: string, val: string) => void;
  getAttribute: (name: string) => string | null;
  closest: (sel: string) => MockElement | null;
}

function createMockElement(id = ''): MockElement {
  const el: MockElement = {
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    scrollTop: 0,
    scrollHeight: 200,
    value: '',
    style: {},
    attrs: new Map(),
    listeners: new Map(),
    addEventListener(evt, cb) {
      const list = this.listeners.get(evt) || [];
      list.push(cb);
      this.listeners.set(evt, list);
    },
    setAttribute(name, val) {
      this.attrs.set(name, val);
    },
    getAttribute(name) {
      return this.attrs.get(name) ?? null;
    },
    closest() {
      return null;
    }
  };
  return el;
}

function createMockDocument() {
  const byId = new Map<string, MockElement>();
  const ensure = (id: string) => {
    let el = byId.get(id);
    if (!el) {
      el = createMockElement(id);
      byId.set(id, el);
    }
    return el;
  };
  for (const id of [
    'sd-global-pill',
    'sd-stop-all-btn',
    'sd-connection-banner',
    'sd-update-slot',
    'sd-tasks-popover',
    'sd-ws-trigger',
    'sd-ws-popover',
    'sd-ws-list',
    'sd-search-input',
    'sd-context-bar',
    'sd-context-path',
    'sd-pm-badge',
    'sd-proj-disabled-badge',
    'sd-scripts-scroll',
    'sd-scripts-list',
    'sd-split-handle',
    'sd-logs-pane',
    'sd-tabs-list',
    'sd-logs-toolbar',
    'sd-logs-body',
    'sd-logs-output',
    'sd-log-search-input',
    'sd-log-match-count',
    'sd-log-wrap-btn',
    'sd-log-copy-btn',
    'sd-log-clear-btn',
    'sd-log-collapse-btn',
    'sd-log-maximize-btn',
    'sd-copy-attach-btn',
    'sd-jump-latest-btn',
    'sd-stdin-form',
    'sd-stdin-input',
    'sd-refresh-btn',
    'sd-footer-count',
    'sd-main'
  ]) {
    ensure(id);
  }
  return {
    visibilityState: 'visible',
    hasFocus: () => true,
    getElementById(id: string) {
      return byId.get(id) ?? null;
    },
    addEventListener() {},
    elements: byId
  };
}

test('createSidecarHttpTransport: uses relative /api/* routes cleanly', async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, method: init?.method || 'GET', ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (url.startsWith('/api/projects')) {
      return new Response(JSON.stringify({ projects: [{ label: 'demo', dir: '/demo' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, scripts: [], favorites: ['dev'] }), { status: 200 });
  }) as typeof fetch;

  try {
    const transport = createSidecarHttpTransport();
    const projs = await transport.listProjects();
    assert.strictEqual(projs[0]?.label, 'demo');

    await transport.toggleFavorite('dev', '/demo');
    await transport.setViewState?.({ activeScript: 'dev', project: '/demo', isFocused: true });
    assert.ok(calls.some((c) => c.url.startsWith('/api/scripts/dev/favorite?project=%2Fdemo') && c.method === 'POST'));
    assert.ok(calls.some((c) => c.url === '/api/view-state' && c.method === 'POST'));

    const payload = await transport.getProjectsPayload?.();
    assert.strictEqual(payload?.projects[0]?.label, 'demo');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('createSidecarHttpTransport: marks getScripts and getLogs as ui-browse so tab peeking does not poison lastActiveProject', async () => {
  const capturedHeaders: Array<{ url: string; source: string | null }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const hdrs = new Headers(init?.headers);
    capturedHeaders.push({ url, source: hdrs.get('X-ScriptDeck-Source') });
    return new Response(JSON.stringify({ ok: true, scripts: [], logs: [] }), { status: 200 });
  }) as typeof fetch;

  try {
    const transport = createSidecarHttpTransport();
    await transport.getScripts('/demo');
    await transport.getLogs('dev', '/demo', 50);
    await transport.runScript('dev', '/demo');
    await transport.clearLogs?.('dev', '/demo');
    await transport.resetScript?.('dev', '/demo');

    assert.strictEqual(capturedHeaders.find((h) => h.url.startsWith('/api/scripts?'))?.source, 'ui-browse');
    assert.strictEqual(capturedHeaders.find((h) => h.url.includes('/logs?'))?.source, 'ui-browse');
    assert.strictEqual(capturedHeaders.find((h) => h.url.includes('/run?'))?.source, null);
    assert.strictEqual(capturedHeaders.find((h) => h.url.includes('/clear?'))?.source, null);
    assert.strictEqual(capturedHeaders.find((h) => h.url.includes('/reset?'))?.source, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('ScriptDeckShell: layered resolution, non-pinning fallback, Option B session lock, and sticky pinned first tab', async () => {
  const createTransport = (lastActiveProject: { dir: string; labels?: string[] } | null, runningDir?: string): DeckTransport => ({
    kind: 'sidecar-sse',
    async listProjects() {
      return [
        { label: 'ProjA', dir: '/workspace/proj-a', labels: ['ProjA'] },
        { label: 'ProjB', dir: '/workspace/proj-b', labels: ['ProjB'] },
        { label: 'ProjC', dir: '/workspace/proj-c', labels: ['ProjC'] }
      ];
    },
    async getProjectsPayload() {
      return {
        projects: [
          { label: 'ProjA', dir: '/workspace/proj-a', labels: ['ProjA'] },
          { label: 'ProjB', dir: '/workspace/proj-b', labels: ['ProjB'] },
          { label: 'ProjC', dir: '/workspace/proj-c', labels: ['ProjC'] }
        ],
        lastActiveProject
      };
    },
    async getPs() {
      return runningDir ? [{ name: 'dev', project: runningDir, dir: runningDir, status: 'running' }] : [];
    },
    async getScripts(proj) {
      return { dir: proj || '/workspace/proj-a', packageManager: 'npm', scripts: [] };
    },
    async runScript() {},
    async stopScript() {},
    async restartScript() {},
    async stopAll() {},
    async toggleFavorite() {
      return { isFavorite: true, favorites: [] };
    },
    async getLogs() {
      return { logs: [] };
    },
    async sendInput() {}
  });

  // 1. Explicit host signal wins over daemon lastActiveProject and pins first
  const doc1 = createMockDocument();
  const shell1 = new ScriptDeckShell(createMockElement('r1') as unknown as HTMLElement, createTransport({ dir: '/workspace/proj-b', labels: ['ProjB'] }), doc1 as unknown as Document);
  shell1.state.initialHostProjectRef = '/workspace/proj-c';
  await shell1.mount();
  shell1.destroy();

  assert.strictEqual(shell1.state.pinnedProjectSource, 'host');
  assert.strictEqual(shell1.state.activeProject, '/workspace/proj-c');
  assert.strictEqual(shell1.state.getOrderedProjects()[0]?.dir, '/workspace/proj-c');
  shell1.state.workspaceMenuOpen = true;
  shell1.renderAll();
  const wsList1 = doc1.elements.get('sd-ws-list')!.innerHTML;
  assert.ok(wsList1.indexOf('data-pinned="true"') !== -1);
  assert.ok(wsList1.indexOf('ProjC') < wsList1.indexOf('ProjA'));

  // 2. Manual switch keeps pinned project anchored first
  await shell1.selectProject('/workspace/proj-a');
  assert.strictEqual(shell1.state.activeProject, '/workspace/proj-a');
  assert.strictEqual(shell1.state.getOrderedProjects()[0]?.dir, '/workspace/proj-c');
  assert.ok(doc1.elements.get('sd-ws-list')!.innerHTML.indexOf('ProjC') < doc1.elements.get('sd-ws-list')!.innerHTML.indexOf('ProjA'));

  // 3. Option B: subsequent sync with newer lastActiveProject does NOT re-pin or hijack active tab
  shell1.applyServerEvent({
    type: 'sync',
    lastActiveProject: { dir: '/workspace/proj-b', labels: ['ProjB'] },
    projects: [
      { label: 'ProjA', dir: '/workspace/proj-a', labels: ['ProjA'] },
      { label: 'ProjB', dir: '/workspace/proj-b', labels: ['ProjB'] },
      { label: 'ProjC', dir: '/workspace/proj-c', labels: ['ProjC'] }
    ]
  });
  assert.strictEqual(shell1.state.activeProject, '/workspace/proj-a');
  assert.strictEqual(shell1.state.getOrderedProjects()[0]?.dir, '/workspace/proj-c');

  // 4. Daemon lastActiveProject used and pinned when host signal is absent
  const doc2 = createMockDocument();
  const shell2 = new ScriptDeckShell(createMockElement('r2') as unknown as HTMLElement, createTransport({ dir: '/workspace/proj-b', labels: ['ProjB'] }), doc2 as unknown as Document);
  await shell2.mount();
  shell2.destroy();
  assert.strictEqual(shell2.state.pinnedProjectSource, 'daemon');
  assert.strictEqual(shell2.state.activeProject, '/workspace/proj-b');
  assert.strictEqual(shell2.state.getOrderedProjects()[0]?.dir, '/workspace/proj-b');
  shell2.state.workspaceMenuOpen = true;
  shell2.renderAll();
  assert.ok(doc2.elements.get('sd-ws-list')!.innerHTML.includes('Last active project (pinned)'));

  // 5. No host signal and no daemon lastActiveProject selects running project WITHOUT pinning
  const doc3 = createMockDocument();
  const shell3 = new ScriptDeckShell(createMockElement('r3') as unknown as HTMLElement, createTransport(null, '/workspace/proj-b'), doc3 as unknown as Document);
  await shell3.mount();
  shell3.destroy();
  assert.strictEqual(shell3.state.pinnedProjectKey, null);
  assert.strictEqual(shell3.state.pinnedProjectSource, null);
  assert.strictEqual(shell3.state.activeProject, '/workspace/proj-b');
  shell3.state.workspaceMenuOpen = true;
  shell3.renderAll();
  assert.strictEqual(doc3.elements.get('sd-ws-list')!.innerHTML.includes('data-pinned="true"'), false);
});

test('ScriptDeckShell: preserves per-project scroll, updates live SSE logs/favorites, and tracks active log view state', async () => {
  const doc = createMockDocument();
  const root = createMockElement('root');
  const viewStates: Array<Record<string, unknown>> = [];

  const mockTransport: DeckTransport = {
    kind: 'sidecar-sse',
    async listProjects() {
      return [
        { label: 'ProjA', dir: '/workspace/proj-a', labels: ['ProjA'] },
        { label: 'ProjB', dir: '/workspace/proj-b', labels: ['ProjB'] }
      ];
    },
    async getPs() {
      return [{ name: 'dev', project: '/workspace/proj-a', dir: '/workspace/proj-a', status: 'running' }];
    },
    async getScripts(proj) {
      if (proj === '/workspace/proj-b') {
        return {
          dir: '/workspace/proj-b',
          packageManager: 'pnpm',
          scripts: [{ name: 'test', status: 'idle', isFavorite: false }]
        };
      }
      return {
        dir: '/workspace/proj-a',
        packageManager: 'npm',
        scripts: [{ name: 'dev', status: 'running', isFavorite: false }]
      };
    },
    async runScript() {},
    async stopScript() {},
    async restartScript() {},
    async stopAll() {},
    async toggleFavorite() {
      return { isFavorite: true, favorites: ['dev'] };
    },
    async getLogs() {
      return { logs: [{ text: 'line-1\n' }] };
    },
    async sendInput() {},
    async setViewState(patch) {
      viewStates.push(patch);
    }
  };

  const shell = new ScriptDeckShell(root as unknown as HTMLElement, mockTransport, doc as unknown as Document);
  await shell.mount();
  shell.destroy();

  const scrollEl = doc.elements.get('sd-scripts-scroll')!;
  scrollEl.scrollTop = 180;
  for (const cb of scrollEl.listeners.get('scroll') || []) cb();

  await shell.selectProject('/workspace/proj-b');
  assert.strictEqual(scrollEl.scrollTop, 0);

  await shell.selectProject('/workspace/proj-a');
  assert.strictEqual(scrollEl.scrollTop, 180);

  await shell.openLogs('dev', '/workspace/proj-a');
  assert.strictEqual(shell.state.getActiveLogTab()?.scriptName, 'dev');
  assert.strictEqual(viewStates[viewStates.length - 1]?.activeScript, 'dev');

  shell.applyServerEvent({ type: 'log', scriptName: 'dev', dir: '/workspace/proj-a', entry: { text: 'line-2\n' } });
  assert.ok(doc.elements.get('sd-logs-output')!.innerHTML.includes('line-2'));

  shell.applyServerEvent({ type: 'favorites_changed', dir: '/workspace/proj-a', favorites: ['dev'] });
  assert.strictEqual(shell.state.getCachedProjectScripts('/workspace/proj-a')?.scripts[0]?.isFavorite, true);

  // Stdin draft value is preserved across live status events
  const stdinEl = doc.elements.get('sd-stdin-input')!;
  stdinEl.value = 'my-draft-reply';
  shell.applyServerEvent({ type: 'status', scriptName: 'dev', dir: '/workspace/proj-a', statusInfo: { name: 'dev', status: 'running' } });
  assert.strictEqual(stdinEl.value, 'my-draft-reply');

  // Escape unwinds popovers -> filter -> maximized mode
  shell.state.workspaceMenuOpen = true;
  shell.handleKeydown({ key: 'Escape', preventDefault() {}, target: { tagName: 'DIV' } } as unknown as KeyboardEvent);
  assert.strictEqual(shell.state.workspaceMenuOpen, false);

  shell.state.searchFilter = 'de';
  shell.handleKeydown({ key: 'Escape', preventDefault() {}, target: { tagName: 'DIV' } } as unknown as KeyboardEvent);
  assert.strictEqual(shell.state.searchFilter, '');

  shell.state.setDrawerMode('maximized');
  shell.handleKeydown({ key: 'Escape', preventDefault() {}, target: { tagName: 'DIV' } } as unknown as KeyboardEvent);
  assert.strictEqual(shell.state.drawerMode, 'split');

  // Clear active logs empties tab buffer and increments version
  const clearedCount = { n: 0 };
  mockTransport.clearLogs = async () => { clearedCount.n += 1; };
  await shell.handleClearActiveLogs();
  assert.strictEqual(clearedCount.n, 1);
  assert.strictEqual(shell.state.getActiveLogTab()?.lines.length, 0);
});

test('sidecar-ui build: compiles self-contained index.html bundle without external CDN dependencies', () => {
  const htmlPath = path.resolve(import.meta.dirname, '../../../dist/apps/antigravity/sidecar-ui/index.html');
  assert.strictEqual(fs.existsSync(htmlPath), true, 'Expected dist/apps/antigravity/sidecar-ui/index.html to be built');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.ok(html.includes('<script type="module">'));
  assert.strictEqual(/<script[^>]+src="https?:/i.test(html), false);
});
