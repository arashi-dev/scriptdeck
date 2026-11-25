import { test } from 'node:test';
import assert from 'node:assert';
import { ScriptDeckState } from '../src/injector/state.js';
import {
  deriveGlobalDeckSummary,
  mountSidebarStatusPill,
  buildCommandDeckItems,
  renderCommandDeckOverlay
} from '../src/injector/command-deck.js';

test('deriveGlobalDeckSummary: aggregates running, interaction, and failed tasks across workspace', () => {
  const summary = deriveGlobalDeckSummary([
    { name: 'dev', status: 'running' },
    { name: 'ask', status: 'needs_interaction' },
    { name: 'build', status: 'failed' },
    { name: 'lint', status: 'success' }
  ]);

  assert.strictEqual(summary.runningCount, 1);
  assert.strictEqual(summary.interactionCount, 1);
  assert.strictEqual(summary.failedCount, 1);
  assert.strictEqual(summary.activeCount, 2);
  assert.strictEqual(summary.attentionCount, 3);
  assert.strictEqual(summary.colorType, 'error');
});

test('mountSidebarStatusPill: mounts status pill into sidebar and wires toggle click', () => {
  const sidebar = {
    children: [],
    appendChild(el) {
      el.parentElement = this;
      this.children.push(el);
      return el;
    }
  };
  let createdPill = null;
  const listeners = new Map();
  const mockDoc = {
    body: { appendChild() {} },
    querySelector(sel) {
      if (sel === '[data-testid="conversation-list-sidebar"]') return sidebar;
      return null;
    },
    getElementById(id) {
      return id === 'agy-global-deck-pill' ? createdPill : null;
    },
    createElement() {
      createdPill = {
        id: '',
        type: '',
        title: '',
        className: '',
        innerHTML: '',
        style: {},
        parentElement: null,
        addEventListener(evt, fn) { listeners.set(evt, fn); }
      };
      return createdPill;
    }
  };

  let toggled = false;
  const pill = mountSidebarStatusPill(
    mockDoc,
    { runningCount: 2, interactionCount: 0, failedCount: 1, colorType: 'error' },
    () => { toggled = true; }
  );

  assert.ok(pill);
  assert.strictEqual(sidebar.children.length, 1);
  assert.strictEqual(pill.className, 'has-error');
  assert.ok(pill.innerHTML.includes('ScriptDeck'));

  listeners.get('click')({ stopPropagation() {}, preventDefault() {} });
  assert.strictEqual(toggled, true);
});

test('buildCommandDeckItems & renderCommandDeckOverlay: prioritizes active/failed items and filters across projects', () => {
  const state = new ScriptDeckState();
  state.applySyncSnapshot({
    projects: [
      { label: 'web', dir: 'E:\\dev\\web', labels: ['web'] },
      { label: 'api', dir: 'E:\\dev\\api', labels: ['api'] }
    ],
    statuses: [
      { name: 'serve', project: 'api', dir: 'E:\\dev\\api', labels: ['api'], status: 'running', startedAt: Date.now() - 3000 },
      { name: 'migrate', project: 'api', dir: 'E:\\dev\\api', labels: ['api'], status: 'failed', exitCode: 1 }
    ]
  });

  state.setProjectScripts('web', {
    dir: 'E:\\dev\\web',
    labels: ['web'],
    packageManager: { name: 'pnpm' },
    scripts: [
      { name: 'dev', command: 'pnpm run dev', runner: 'pnpm', status: 'idle' },
      { name: 'build', command: 'pnpm run build', runner: 'pnpm', status: 'idle' }
    ]
  });

  const all = buildCommandDeckItems({ state, searchQuery: '' });
  assert.strictEqual(all.attentionItems.length, 2);
  assert.strictEqual(all.catalogItems.length, 2);
  assert.strictEqual(all.flatItems.length, 4);

  // Filter by project name 'api'
  const apiOnly = buildCommandDeckItems({ state, searchQuery: 'api' });
  assert.strictEqual(apiOnly.attentionItems.length, 2);
  assert.strictEqual(apiOnly.catalogItems.length, 0);

  // Render overlay mock
  const overlayEl = { innerHTML: '' };
  renderCommandDeckOverlay(overlayEl, { state, searchQuery: 'dev', selectedIndex: 0 });
  assert.ok(overlayEl.innerHTML.includes('data-deck-item="dev"'));
  assert.ok(!overlayEl.innerHTML.includes('data-deck-item="serve"'));
});
