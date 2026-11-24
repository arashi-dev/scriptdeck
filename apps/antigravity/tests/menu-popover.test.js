import { test } from 'node:test';
import assert from 'node:assert';
import { renderPopover } from '../src/injector/menu-popover.js';

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    const set = new Set();
    this.classList = {
      add: (...classes) => classes.forEach(c => set.add(c)),
      remove: (...classes) => classes.forEach(c => set.delete(c)),
      contains: (c) => set.has(c)
    };
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.innerHTML = '';
    this.scrollTop = 0;
  }

  getAttribute(name) {
    return this.attributes.get(name) || null;
  }

  setAttribute(name, val) {
    this.attributes.set(name, String(val));
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  addEventListener(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }

  dispatchEvent(event) {
    const handlers = this.listeners.get(event.type) || [];
    for (const h of handlers) h(event);
  }

  click() {
    this.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
      target: this,
      closest: () => null
    });
  }

  querySelector(selector) {
    if (selector === '.agy-script-list') {
      const found = this.children.find(c => c.classList.contains('agy-script-list'));
      return found || null;
    }
    if (selector === '#agy-btn-popover-refresh') {
      return this.children.find(c => c.id === 'agy-btn-popover-refresh') || null;
    }
    return null;
  }

  querySelectorAll(selector) {
    if (selector === '[data-action]') {
      const results = [];
      const traverse = (el) => {
        if (el.attributes?.has('data-action')) results.push(el);
        for (const child of el.children || []) traverse(child);
      };
      traverse(this);
      return results;
    }
    return [];
  }
}

test('menu-popover: renders compact icon buttons for run, stop, and terminal logs', () => {
  const popoverEl = {
    innerHTML: '',
    querySelector(selector) {
      if (selector === '.agy-script-list') return { scrollTop: 42 };
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };

  const scripts = [
    { name: 'dev', command: 'vite', status: 'running', durationMs: 12500 },
    { name: 'build', command: 'tsc', status: 'idle' }
  ];

  renderPopover(popoverEl, {
    scripts,
    project: 'my-project',
    packageManager: 'pnpm'
  });

  // Verify running script actions
  assert.ok(popoverEl.innerHTML.includes('data-action="stop"'));
  assert.ok(popoverEl.innerHTML.includes('title="Stop script"'));
  assert.ok(popoverEl.innerHTML.includes('aria-label="Stop dev"'));
  assert.ok(popoverEl.innerHTML.includes('title="Attach in terminal"'));

  // Verify idle script actions
  assert.ok(popoverEl.innerHTML.includes('data-action="run"'));
  assert.ok(popoverEl.innerHTML.includes('title="Run script"'));
  assert.ok(popoverEl.innerHTML.includes('aria-label="Run build"'));
  assert.ok(popoverEl.innerHTML.includes('title="View logs in terminal"'));

  // Verify SVG icon markup presence
  assert.ok(popoverEl.innerHTML.includes('<svg class="agy-action-icon"'));
  assert.ok(popoverEl.innerHTML.includes('class="agy-btn-action terminal-btn icon-btn"'));
});

test('menu-popover: wires icon button clicks to callbacks', () => {
  let ranScript = null;
  let stoppedScript = null;
  let loggedScript = null;

  // Build a popover element that supports querying child action buttons
  const root = new MockElement('div');
  const list = new MockElement('div');
  list.classList.add('agy-script-list');
  list.scrollTop = 100;
  root.appendChild(list);

  // Subclasses that simulate parse HTML buttons
  const runBtn = new MockElement('button');
  runBtn.setAttribute('data-action', 'run');
  runBtn.setAttribute('data-name', 'start');
  root.appendChild(runBtn);

  const stopBtn = new MockElement('button');
  stopBtn.setAttribute('data-action', 'stop');
  stopBtn.setAttribute('data-name', 'dev');
  root.appendChild(stopBtn);

  const logsBtn = new MockElement('button');
  logsBtn.setAttribute('data-action', 'logs');
  logsBtn.setAttribute('data-name', 'dev');
  root.appendChild(logsBtn);

  renderPopover(root, {
    scripts: [
      { name: 'start', status: 'idle' },
      { name: 'dev', status: 'running' }
    ],
    project: 'demo',
    onRun: (name, project) => { ranScript = `${name}@${project}`; },
    onStop: (name, project) => { stoppedScript = `${name}@${project}`; },
    onOpenLogs: (name, project) => { loggedScript = `${name}@${project}`; }
  });

  runBtn.click();
  assert.strictEqual(ranScript, 'start@demo');

  stopBtn.click();
  assert.strictEqual(stoppedScript, 'dev@demo');

  logsBtn.click();
  assert.strictEqual(loggedScript, 'dev@demo');
});
