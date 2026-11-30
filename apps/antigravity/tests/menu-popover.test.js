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

test('menu-popover: renders needs_interaction Stop/Restart/prompt controls, Stop All, Dismiss, and mixed runner pills', () => {
  const popoverEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };

  renderPopover(popoverEl, {
    scripts: [
      {
        name: 'setup',
        command: 'node setup.js',
        runner: 'pnpm',
        status: 'needs_interaction',
        prompt: 'Continue setup? (y/n)'
      },
      {
        name: 'check',
        command: 'cargo check',
        runner: 'cargo',
        status: 'failed',
        exitCode: 1
      }
    ],
    project: 'hybrid-repo',
    packageManager: 'pnpm'
  });

  // needs_interaction must show Stop, Restart, Attach, and Yes/No prompt chips
  assert.ok(popoverEl.innerHTML.includes('data-action="stop" data-name="setup"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="restart" data-name="setup"'));
  assert.ok(popoverEl.innerHTML.includes('Continue setup? (y/n)'));
  assert.ok(popoverEl.innerHTML.includes('data-action="send-input" data-name="setup" data-value="y"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="send-input" data-name="setup" data-value="n"'));

  // Stop All in header + Dismiss on failed + mixed runner pills
  assert.ok(popoverEl.innerHTML.includes('id="agy-btn-popover-stop-all"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="reset" data-name="check"'));
  assert.ok(popoverEl.innerHTML.includes('agy-runner-pill">cargo'));
  assert.ok(popoverEl.innerHTML.includes('exit 1'));
});

test('menu-popover: search filtering and keyboard navigation actions work with ownerDocument incremental DOM', () => {
  class MiniNode {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
      this.children = [];
      this.parentElement = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.value = '';
      this.scrollTop = 0;
      this._className = '';
      this._innerHTML = '';
    }
    get className() { return this._className; }
    set className(v) { this._className = v; }
    get classList() {
      return {
        contains: (c) => this._className.split(/\s+/).includes(c)
      };
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = v;
      if (this.tagName === 'DIV' && v.includes('class="agy-script-list"')) {
        // Parse shell placeholders for incremental test
        this.children = [];
        const header = new MiniNode('div', this.ownerDocument);
        header.className = 'agy-popover-header';
        const title = new MiniNode('span', this.ownerDocument);
        title.className = 'project-title';
        const pm = new MiniNode('span', this.ownerDocument);
        pm.className = 'agy-pm-badge';
        const stopAll = new MiniNode('button', this.ownerDocument);
        stopAll.setAttribute('id', 'agy-btn-popover-stop-all');
        const refresh = new MiniNode('button', this.ownerDocument);
        refresh.setAttribute('id', 'agy-btn-popover-refresh');
        header.appendChild(title);
        header.appendChild(pm);
        header.appendChild(stopAll);
        header.appendChild(refresh);

        const searchWrap = new MiniNode('div', this.ownerDocument);
        const searchInput = new MiniNode('input', this.ownerDocument);
        searchInput.className = 'agy-search-input';
        searchWrap.appendChild(searchInput);

        const list = new MiniNode('div', this.ownerDocument);
        list.className = 'agy-script-list';

        const footer = new MiniNode('div', this.ownerDocument);
        const count = new MiniNode('span', this.ownerDocument);
        count.className = 'agy-popover-count';
        footer.appendChild(count);

        this.appendChild(header);
        this.appendChild(searchWrap);
        this.appendChild(list);
        this.appendChild(footer);
      }
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) || null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    insertBefore(node, ref) {
      if (node.parentElement === this) {
        this.children = this.children.filter((x) => x !== node);
      }
      node.parentElement = this;
      if (!ref) this.children.push(node);
      else {
        const idx = this.children.indexOf(ref);
        if (idx === -1) this.children.push(node);
        else this.children.splice(idx, 0, node);
      }
      return node;
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
        this.parentElement = null;
      }
    }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    dispatchEvent(evt) {
      for (const fn of this.listeners.get(evt.type) || []) fn(evt);
    }
    querySelector(sel) {
      const match = (el) => {
        if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
        if (sel.startsWith('#')) return el.getAttribute('id') === sel.slice(1);
        return false;
      };
      const walk = (el) => {
        for (const c of el.children) {
          if (match(c)) return c;
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(this);
    }
  }

  const miniDoc = {
    activeElement: null,
    createElement: (tag) => new MiniNode(tag, miniDoc)
  };
  const pop = new MiniNode('div', miniDoc);

  let ran = null;
  let restarted = null;
  let closed = false;

  const baseOpts = {
    scripts: [
      { name: 'build', command: 'tsc', status: 'idle' },
      { name: 'dev', command: 'vite', status: 'running' },
      { name: 'test', command: 'vitest', status: 'idle' }
    ],
    project: 'web',
    searchQuery: 'bu',
    selectedIndex: 0,
    onRun: (n) => { ran = n; },
    onRestart: (n) => { restarted = n; },
    onClose: () => { closed = true; }
  };

  renderPopover(pop, baseOpts);

  const list = pop.querySelector('.agy-script-list');
  assert.strictEqual(list.children.length, 1);
  assert.strictEqual(list.children[0].getAttribute('data-script'), 'build');
  assert.strictEqual(pop.querySelector('.agy-popover-count').textContent, '1/3');

  // Re-render preserves search input DOM node instance
  const searchElBefore = pop.querySelector('.agy-search-input');
  renderPopover(pop, { ...baseOpts, searchQuery: '' });
  const searchElAfter = pop.querySelector('.agy-search-input');
  assert.strictEqual(searchElBefore, searchElAfter);
  assert.strictEqual(list.children.length, 3);

  // Keyboard Enter on selected idle row ('dev' is active first? No, non-idle 'dev' is index 0!)
  // Wait: 'dev' is running -> non-idle -> index 0! Shift+Enter restarts 'dev'
  pop.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: true,
    target: searchElAfter,
    preventDefault() {}
  });
  assert.strictEqual(restarted, 'dev');

  // Selecting index 1 ('build' idle) and pressing Enter runs 'build'
  renderPopover(pop, { ...baseOpts, searchQuery: '', selectedIndex: 1 });
  pop.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    target: searchElAfter,
    preventDefault() {}
  });
  assert.strictEqual(ran, 'build');

  // Escape closes
  pop.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    target: searchElAfter,
    preventDefault() {}
  });
  assert.strictEqual(closed, true);
});

test('menu-popover: sorts disallowed scripts last with muted class/badge and shows disabled project indicator', () => {
  const popoverEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };

  renderPopover(popoverEl, {
    project: 'web',
    packageManager: 'pnpm',
    projectEnabled: false,
    scripts: [
      { name: 'nuke', command: 'rm -rf dist', status: 'idle', allowed: false, isFavorite: true },
      { name: 'build', command: 'vite build', status: 'idle', allowed: true },
      { name: 'dev', command: 'vite', status: 'running', allowed: true }
    ]
  });

  // Disabled project badge and banner rendered
  assert.ok(popoverEl.innerHTML.includes('agy-disabled-project-badge'));
  assert.ok(popoverEl.innerHTML.includes('Disabled'));
  assert.ok(popoverEl.innerHTML.includes('agy-project-disabled-banner'));

  // Disallowed script gets muted row class, disallowed badge, and appears after allowed scripts
  assert.ok(popoverEl.innerHTML.includes('agy-script-item disallowed'));
  assert.ok(popoverEl.innerHTML.includes('agy-disallowed-badge'));
  const devIdx = popoverEl.innerHTML.indexOf('data-script="dev"');
  const buildIdx = popoverEl.innerHTML.indexOf('data-script="build"');
  const nukeIdx = popoverEl.innerHTML.indexOf('data-script="nuke"');
  assert.ok(devIdx < nukeIdx && buildIdx < nukeIdx, 'disallowed script must sort after allowed scripts');
});
