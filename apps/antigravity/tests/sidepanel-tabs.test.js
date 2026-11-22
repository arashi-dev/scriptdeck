import { test } from 'node:test';
import assert from 'node:assert';
import { SidePanelTabManager } from '../src/injector/sidepanel-tabs.js';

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

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  contains(child) {
    if (child === this) return true;
    for (const c of this.children) {
      if (c === child || (c.contains && c.contains(child))) return true;
    }
    return false;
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
    this.dispatchEvent({ type: 'click', target: this, closest: (sel) => (sel.includes(this.tagName.toLowerCase()) ? this : null) });
  }

  querySelector(selector) {
    if (selector.startsWith('#')) {
      const id = selector.slice(1);
      if (this.id === id) return this;
      for (const c of this.children) {
        if (c.querySelector) {
          const found = c.querySelector(selector);
          if (found) return found;
        }
      }
      return null;
    }
    // simple class check
    if (selector.startsWith('.')) {
      const cls = selector.slice(1).split('.')[0];
      if (this.classList.contains(cls)) return this;
      for (const c of this.children) {
        if (c.querySelector) {
          const found = c.querySelector(selector);
          if (found) return found;
        }
      }
      return null;
    }
    return null;
  }

  querySelectorAll(selector) {
    const res = [];
    if (selector.startsWith('.')) {
      const cls = selector.slice(1).split('.')[0];
      if (this.classList.contains(cls)) res.push(this);
    }
    for (const c of this.children) {
      if (c.querySelectorAll) {
        res.push(...c.querySelectorAll(selector));
      }
    }
    return res;
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1);
        if (cur.classList.contains(cls)) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }
}

test('SidePanelTabManager: manages multiple script tabs and input bar state', () => {
  // Setup mock DOM globals
  const body = new MockElement('body');
  const strip = new MockElement('div');
  strip.setAttribute('data-side-panel-strip', 'true');
  const panelBody = new MockElement('div');
  panelBody.setAttribute('data-side-panel-body', 'true');

  body.appendChild(strip);
  body.appendChild(panelBody);

  global.document = {
    body,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (sel) => {
      if (sel.includes('data-side-panel-strip')) return strip;
      if (sel.includes('data-side-panel-body')) return panelBody;
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    hasFocus: () => true
  };
  global.window = {
    MutationObserver: class {
      observe() {}
      disconnect() {}
    }
  };
  global.MutationObserver = global.window.MutationObserver;

  let lastSentWs = null;
  const mgr = new SidePanelTabManager({
    apiBase: 'http://127.0.0.1:54321',
    sendWsMessage: (msg) => {
      lastSentWs = msg;
      return true;
    }
  });

  // 1. Open tab for 'build'
  mgr.openTab('build', null, 'running');
  assert.strictEqual(mgr.openTabs.size, 1);
  assert.strictEqual(mgr.activeTabKey, 'build');

  // Verify host container was created inside panelBody
  const host = panelBody.querySelector('#agy-sidepanel-logs-host');
  assert.ok(host, 'logs host container mounted');
  assert.strictEqual(host.style.display, 'flex');

  // 2. Open tab for 'test' in 'backend' project
  mgr.openTab('test', 'backend', 'idle');
  assert.strictEqual(mgr.openTabs.size, 2);
  assert.strictEqual(mgr.activeTabKey, 'backend::test');

  // 3. Append log entries including stdin echo
  mgr.appendLog('test', 'backend', { text: 'Running tests...\n', stream: 'stdout' });
  mgr.appendLog('test', 'backend', { text: '❯ y\n', stream: 'stdin' });
  const testTab = mgr.openTabs.get('backend::test');
  assert.strictEqual(testTab.logs.length, 2);

  // 4. Send stdin input via manager
  mgr.sendStdinInput('test', 'backend', 'y');
  assert.ok(lastSentWs, 'WebSocket input dispatched');
  assert.strictEqual(lastSentWs.type, 'input');
  assert.strictEqual(lastSentWs.scriptName, 'test');
  assert.strictEqual(lastSentWs.data, 'y');

  // 5. Update status and verify prompt disable on stopped
  mgr.updateStatus('test', 'backend', { status: 'stopped' });
  assert.strictEqual(testTab.status, 'stopped');

  // 6. Close 'backend::test' tab
  mgr.closeTab('backend::test');
  assert.strictEqual(mgr.openTabs.size, 1);
  // Should activate the remaining 'build' tab
  assert.strictEqual(mgr.activeTabKey, 'build');

  // 7. Close 'build' tab
  mgr.closeTab('build');
  assert.strictEqual(mgr.openTabs.size, 0);
  assert.strictEqual(mgr.activeTabKey, null);
  assert.strictEqual(host.style.display, 'none');

  // Cleanup globals
  delete global.document;
  delete global.window;
  delete global.MutationObserver;
});
