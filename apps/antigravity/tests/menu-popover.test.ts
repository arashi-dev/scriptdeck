import { test } from 'bun:test';
import assert from 'node:assert';
import { renderPopover, renderPopoverStateMessage } from '../src/injector/menu-popover.ts';

class MockElement {
  tagName: string;
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  classList: { add: (...classes: string[]) => void; remove: (...classes: string[]) => void; contains: (c: string) => boolean };
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  innerHTML = '';
  scrollTop = 0;
  id = '';

  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    const set = new Set<string>();
    this.classList = {
      add: (...classes) => classes.forEach((c) => set.add(c)),
      remove: (...classes) => classes.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
    };
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) || null;
  }

  setAttribute(name: string, val: string): void {
    this.attributes.set(name, String(val));
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  addEventListener(event: string, fn: (e: unknown) => void): void {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event)?.push(fn);
  }

  dispatchEvent(event: { type: string; [key: string]: unknown }): void {
    const handlers = this.listeners.get(event.type) || [];
    for (const h of handlers) h(event);
  }

  click(): void {
    this.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
      target: this,
      closest: () => null
    });
  }

  querySelector(selector: string): MockElement | null {
    if (selector === '.agy-script-list') {
      return this.children.find((c) => c.classList.contains('agy-script-list')) || null;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    if (selector === '[data-action]') {
      const results: MockElement[] = [];
      const traverse = (el: MockElement) => {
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
    querySelector(selector: string) {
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

  renderPopover(popoverEl as unknown as HTMLElement, {
    scripts,
    project: 'my-project',
    packageManager: 'pnpm'
  });

  assert.ok(popoverEl.innerHTML.includes('data-action="stop"'));
  assert.ok(popoverEl.innerHTML.includes('title="Stop script"'));
  assert.ok(popoverEl.innerHTML.includes('aria-label="Stop dev"'));
  assert.ok(popoverEl.innerHTML.includes('title="Attach in terminal"'));

  assert.ok(popoverEl.innerHTML.includes('data-action="run"'));
  assert.ok(popoverEl.innerHTML.includes('title="Run script"'));
  assert.ok(popoverEl.innerHTML.includes('aria-label="Run build"'));
  assert.ok(popoverEl.innerHTML.includes('title="View logs in terminal"'));

  assert.ok(popoverEl.innerHTML.includes('<svg class="agy-action-icon"'));
  assert.ok(popoverEl.innerHTML.includes('class="agy-btn-action terminal-btn icon-btn"'));
});

test('menu-popover: wires icon button clicks to callbacks', () => {
  let ranScript: string | null = null;
  let stoppedScript: string | null = null;
  let loggedScript: string | null = null;

  const root = new MockElement('div');
  const list = new MockElement('div');
  list.classList.add('agy-script-list');
  list.scrollTop = 100;
  root.appendChild(list);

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

  renderPopover(root as unknown as HTMLElement, {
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

  renderPopover(popoverEl as unknown as HTMLElement, {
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

  assert.ok(popoverEl.innerHTML.includes('data-action="stop" data-name="setup"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="restart" data-name="setup"'));
  assert.ok(popoverEl.innerHTML.includes('Continue setup? (y/n)'));
  assert.ok(popoverEl.innerHTML.includes('data-action="send-input" data-name="setup" data-value="y"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="send-input" data-name="setup" data-value="n"'));

  assert.ok(popoverEl.innerHTML.includes('id="agy-btn-popover-stop-all"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="reset" data-name="check"'));
  assert.ok(popoverEl.innerHTML.includes('agy-runner-pill">cargo'));
  assert.ok(popoverEl.innerHTML.includes('exit 1'));
});

test('menu-popover: search filtering and keyboard navigation actions work with ownerDocument incremental DOM', () => {
  interface MiniDoc {
    activeElement: MiniNode | null;
    createElement: (tag: string) => MiniNode;
  }

  class MiniNode {
    tagName: string;
    ownerDocument: MiniDoc;
    children: MiniNode[] = [];
    parentElement: MiniNode | null = null;
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<(e: unknown) => void>>();
    style: Record<string, string> = {};
    value = '';
    scrollTop = 0;
    textContent = '';
    private _className = '';
    private _innerHTML = '';

    constructor(tag: string, doc: MiniDoc) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
    }
    get className() { return this._className; }
    set className(v: string) { this._className = v; }
    get classList() {
      return {
        contains: (c: string) => this._className.split(/\s+/).includes(c)
      };
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v: string) {
      this._innerHTML = v;
      if (this.tagName === 'DIV' && v.includes('class="agy-script-list"')) {
        this.children = [];
        const header = new MiniNode('div', this.ownerDocument);
        header.className = 'agy-popover-header';
        const title = new MiniNode('span', this.ownerDocument);
        title.className = 'project-title';
        const pm = new MiniNode('span', this.ownerDocument);
        pm.className = 'agy-pm-badge';
        const stopAll = new MiniNode('button', this.ownerDocument);
        stopAll.setAttribute('id', 'agy-btn-popover-stop-all');
        header.appendChild(title);
        header.appendChild(pm);
        header.appendChild(stopAll);

        const connSlot = new MiniNode('div', this.ownerDocument);
        connSlot.setAttribute('id', 'agy-popover-connection-slot');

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
        this.appendChild(connSlot);
        this.appendChild(searchWrap);
        this.appendChild(list);
        this.appendChild(footer);
      }
    }
    setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); }
    getAttribute(k: string) { return this.attributes.get(k) || null; }
    appendChild(c: MiniNode) { c.parentElement = this; this.children.push(c); return c; }
    insertBefore(node: MiniNode, ref: MiniNode | null) {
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
    addEventListener(evt: string, fn: (e: unknown) => void) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt)?.push(fn);
    }
    dispatchEvent(evt: { type: string; [key: string]: unknown }) {
      for (const fn of this.listeners.get(evt.type) || []) fn(evt);
    }
    querySelector(sel: string): MiniNode | null {
      const match = (el: MiniNode) => {
        if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
        if (sel.startsWith('#')) return el.getAttribute('id') === sel.slice(1);
        return false;
      };
      const walk = (el: MiniNode): MiniNode | null => {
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

  const miniDoc: MiniDoc = {
    activeElement: null,
    createElement: (tag: string) => new MiniNode(tag, miniDoc)
  };
  const pop = new MiniNode('div', miniDoc);

  let ran: string | null = null;
  let restarted: string | null = null;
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
    onRun: (n: string) => { ran = n; },
    onRestart: (n: string) => { restarted = n; },
    onClose: () => { closed = true; }
  };

  renderPopover(pop as unknown as HTMLElement, baseOpts);

  const list = pop.querySelector('.agy-script-list')!;
  assert.strictEqual(list.children.length, 1);
  assert.strictEqual(list.children[0]?.getAttribute('data-script'), 'build');
  assert.strictEqual(pop.querySelector('.agy-popover-count')?.textContent, '1/3');

  const searchElBefore = pop.querySelector('.agy-search-input');
  renderPopover(pop as unknown as HTMLElement, { ...baseOpts, searchQuery: '' });
  const searchElAfter = pop.querySelector('.agy-search-input');
  assert.strictEqual(searchElBefore, searchElAfter);
  assert.strictEqual(list.children.length, 3);

  pop.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: true,
    target: searchElAfter,
    preventDefault() {}
  });
  assert.strictEqual(restarted, 'dev');

  renderPopover(pop as unknown as HTMLElement, { ...baseOpts, searchQuery: '', selectedIndex: 1 });
  pop.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    target: searchElAfter,
    preventDefault() {}
  });
  assert.strictEqual(ran, 'build');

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

  renderPopover(popoverEl as unknown as HTMLElement, {
    project: 'web',
    packageManager: 'pnpm',
    projectEnabled: false,
    scripts: [
      { name: 'nuke', command: 'rm -rf dist', status: 'idle', allowed: false, isFavorite: true },
      { name: 'build', command: 'vite build', status: 'idle', allowed: true },
      { name: 'dev', command: 'vite', status: 'running', allowed: true }
    ]
  });

  assert.ok(popoverEl.innerHTML.includes('agy-disabled-project-badge'));
  assert.ok(popoverEl.innerHTML.includes('Disabled'));
  assert.ok(popoverEl.innerHTML.includes('agy-project-disabled-banner'));

  assert.ok(popoverEl.innerHTML.includes('agy-script-item disallowed'));
  assert.ok(popoverEl.innerHTML.includes('agy-disallowed-badge'));
  assert.ok(popoverEl.innerHTML.includes('Excluded from ScriptDeck 1-at-a-time runner'));
  assert.ok(popoverEl.innerHTML.includes('Run manually (excluded from 1-at-a-time runner)'));
  const devIdx = popoverEl.innerHTML.indexOf('data-script="dev"');
  const buildIdx = popoverEl.innerHTML.indexOf('data-script="build"');
  const nukeIdx = popoverEl.innerHTML.indexOf('data-script="nuke"');
  assert.ok(devIdx < nukeIdx && buildIdx < nukeIdx, 'disallowed script must sort after allowed scripts');
});

test('menu-popover: renders exposed ports with http open URL rewrite, ws/plain copy, and overflow toggle', () => {
  const popoverEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };

  renderPopover(popoverEl as unknown as HTMLElement, {
    project: 'web',
    packageManager: 'pnpm',
    scripts: [
      {
        name: 'dev',
        command: 'vite',
        status: 'running',
        ports: [
          { ip: '0.0.0.0', port: 3000, transport: 'tcp', protocol: 'http', display: 'http://0.0.0.0:3000' },
          { ip: '127.0.0.1', port: 4000, transport: 'tcp', protocol: 'ws', display: 'ws://127.0.0.1:4000' },
          { ip: '127.0.0.1', port: 9229, transport: 'tcp', protocol: null, display: '127.0.0.1:9229' }
        ]
      }
    ]
  });

  assert.ok(popoverEl.innerHTML.includes('agy-script-ports'));
  assert.ok(popoverEl.innerHTML.includes('http://0.0.0.0:3000'));
  assert.ok(popoverEl.innerHTML.includes('data-action="open-port" data-url="http://127.0.0.1:3000"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="copy-port" data-display="ws://127.0.0.1:4000"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="copy-port" data-display="127.0.0.1:9229"'));
  assert.ok(popoverEl.innerHTML.includes('data-action="toggle-ports-expand"'));
});

test('menu-popover: omits refresh and retry buttons and renders compact connection banner during recovery', () => {
  const msgEl = { innerHTML: '' };
  renderPopoverStateMessage(msgEl as unknown as HTMLElement, {
    project: 'web',
    message: 'Reconnecting to plugin daemon...',
    isLoading: true,
    isError: true
  });
  assert.ok(!msgEl.innerHTML.includes('agy-btn-popover-refresh'));
  assert.ok(!msgEl.innerHTML.includes('agy-btn-popover-retry'));
  assert.ok(msgEl.innerHTML.includes('Reconnecting to plugin daemon...'));

  const listEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  renderPopover(listEl as unknown as HTMLElement, {
    project: 'web',
    scripts: [{ name: 'dev', command: 'vite', status: 'running' }],
    connectionState: { status: 'reconnecting', isRecovering: false, message: 'Reconnecting to daemon...' }
  });
  assert.ok(!listEl.innerHTML.includes('agy-btn-popover-refresh'));
  assert.ok(listEl.innerHTML.includes('agy-connection-banner'));
  assert.ok(listEl.innerHTML.includes('Reconnecting to daemon...'));
  assert.ok(listEl.innerHTML.includes('data-script="dev"'));

  const connectedEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  renderPopover(connectedEl as unknown as HTMLElement, {
    project: 'web',
    scripts: [{ name: 'dev', command: 'vite', status: 'running' }],
    connectionState: { status: 'connected', isRecovering: false, message: null }
  });
  assert.ok(!connectedEl.innerHTML.includes('agy-connection-banner'));
});
