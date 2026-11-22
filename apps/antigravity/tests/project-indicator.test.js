import { test } from 'node:test';
import assert from 'node:assert';
import {
  deriveProjectStatusSummary,
  formatStatusBreakdown,
  computeStatusPopoverPlacement,
  createOrUpdateProjectBadge,
  mountProjectIndicators
} from '../src/injector/project-indicator.js';

test('deriveProjectStatusSummary: computes counts and visibility accurately', () => {
  // 1. Empty / no tasks -> not visible
  const s0 = deriveProjectStatusSummary([]);
  assert.strictEqual(s0.isVisible, false);
  assert.strictEqual(s0.runningCount, 0);

  // 2. Running healthy tasks -> blue/running
  const s1 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'watch', status: 'running' }
  ]);
  assert.strictEqual(s1.isVisible, true);
  assert.strictEqual(s1.runningCount, 2);
  assert.strictEqual(s1.healthyRunningCount, 2);
  assert.strictEqual(s1.interactionCount, 0);
  assert.strictEqual(s1.colorType, 'running');

  // 3. Needs interaction -> yellow/interaction
  const s2 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'deploy', status: 'needs_interaction' }
  ]);
  assert.strictEqual(s2.isVisible, true);
  assert.strictEqual(s2.runningCount, 2);
  assert.strictEqual(s2.healthyRunningCount, 1);
  assert.strictEqual(s2.interactionCount, 1);
  assert.strictEqual(s2.colorType, 'interaction');

  // 4. Failed task -> red/error (precedence over interaction and running)
  const s3 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'deploy', status: 'needs_interaction' },
    { name: 'build', status: 'failed', exitCode: 1 }
  ]);
  assert.strictEqual(s3.isVisible, true);
  assert.strictEqual(s3.runningCount, 2); // 1 running + 1 needs_interaction
  assert.strictEqual(s3.failedCount, 1);
  assert.strictEqual(s3.colorType, 'error');

  // 5. Success and finished tasks tracked
  const s4 = deriveProjectStatusSummary([
    { name: 'lint', status: 'success', exitCode: 0 },
    { name: 'test', exitCode: 0 }
  ]);
  assert.strictEqual(s4.isVisible, false); // 0 running
  assert.strictEqual(s4.finishedCount, 2);
});

test('formatStatusBreakdown: renders status popover HTML with colored pills and counts', () => {
  const summary = {
    runningCount: 6,
    healthyRunningCount: 2,
    interactionCount: 1,
    finishedCount: 0,
    failedCount: 3,
    colorType: 'error',
    isVisible: true
  };

  const html = formatStatusBreakdown('dahir-website', summary);
  assert.ok(html.includes('dahir-website'), 'includes project label');
  assert.ok(html.includes('6 tasks running'), 'includes running count');
  assert.ok(html.includes('2 running'), 'includes healthy count');
  assert.ok(html.includes('1 need interaction'), 'includes interaction count');
  assert.ok(html.includes('3 failed'), 'includes failed count');
  assert.ok(html.includes('agy-dot-running'));
  assert.ok(html.includes('agy-dot-warning'));
  assert.ok(html.includes('agy-dot-error'));
});

test('computeStatusPopoverPlacement: safely positions popover to the right of anchor', () => {
  const anchorRect = { top: 200, bottom: 224, left: 100, right: 124 };
  const pos = computeStatusPopoverPlacement(anchorRect, 220, 110);

  // Right of anchor: 124 + 8 = 132px
  assert.strictEqual(pos.left, '132px');
  assert.strictEqual(pos.top, '196px');
});

test('createOrUpdateProjectBadge: attaches badge with correct styles and auto-hides when count is 0', () => {
  // Create mock DOM structure
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName;
      this.attributes = new Map();
      this.style = {};
      this.children = [];
      this.listeners = new Map();
      this.textContent = '';
      this.className = '';
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) || null; }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    querySelector(sel) {
      if (sel === '.relative.inline-flex' || sel.includes('relative')) {
        return this.children.find(c => c.className.includes('relative') || c.className.includes('inline-flex')) || null;
      }
      if (sel === '.agy-project-task-badge') {
        return this.children.find(c => c.className.includes('agy-project-task-badge')) || null;
      }
      return null;
    }
    querySelectorAll(sel) {
      return this.children.filter(c => c.className && c.className.includes(sel.replace('.', '')));
    }
    getBoundingClientRect() {
      return { top: 100, bottom: 124, left: 20, right: 44 };
    }
  }

  const mockDoc = {
    createElement(tag) { return new MockElement(tag); },
    body: new MockElement('body'),
    getElementById() { return null; }
  };

  const header = new MockElement('button');
  const iconContainer = new MockElement('div');
  iconContainer.className = 'relative inline-flex items-center';
  header.appendChild(iconContainer);

  // 1. When runningCount > 0, badge is mounted with count
  const summaryActive = {
    runningCount: 3,
    colorType: 'running',
    isVisible: true
  };

  const badge = createOrUpdateProjectBadge(header, 'test-project', summaryActive, { document: mockDoc });
  assert.ok(badge, 'badge should be created');
  assert.strictEqual(badge.textContent, '3');
  assert.strictEqual(badge.style.display, 'inline-flex');
  assert.ok(badge.className.includes('agy-badge-running'));

  // 2. When updated to error, class switches
  const summaryError = {
    runningCount: 3,
    colorType: 'error',
    isVisible: true
  };
  createOrUpdateProjectBadge(header, 'test-project', summaryError, { document: mockDoc });
  assert.ok(badge.className.includes('agy-badge-error'));

  // 3. When count drops to 0, badge is hidden
  const summaryIdle = {
    runningCount: 0,
    colorType: 'running',
    isVisible: false
  };
  createOrUpdateProjectBadge(header, 'test-project', summaryIdle, { document: mockDoc });
  assert.strictEqual(badge.style.display, 'none');
});

test('createOrUpdateProjectBadge: idempotent updates avoid redundant DOM property assignments', () => {
  let textContentSetCount = 0;
  let classNameSetCount = 0;
  let setAttributeCount = 0;

  class MonitoredElement {
    constructor(tagName) {
      this.tagName = tagName;
      this.attributes = new Map();
      this.style = {};
      this.children = [];
      this.listeners = new Map();
      this._textContent = '';
      this._className = '';
    }
    get textContent() { return this._textContent; }
    set textContent(v) {
      textContentSetCount++;
      this._textContent = v;
    }
    get className() { return this._className; }
    set className(v) {
      classNameSetCount++;
      this._className = v;
    }
    setAttribute(k, v) {
      setAttributeCount++;
      this.attributes.set(k, String(v));
    }
    getAttribute(k) { return this.attributes.get(k) || null; }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    querySelector(sel) {
      if (sel === '.relative.inline-flex' || sel.includes('relative')) {
        return this.children.find(c => c.className.includes('relative') || c.className.includes('inline-flex')) || null;
      }
      if (sel === '.agy-project-task-badge') {
        return this.children.find(c => c.className.includes('agy-project-task-badge')) || null;
      }
      return null;
    }
    querySelectorAll(sel) {
      return this.children.filter(c => c.className && c.className.includes(sel.replace('.', '')));
    }
    getBoundingClientRect() {
      return { top: 100, bottom: 124, left: 20, right: 44 };
    }
  }

  const mockDoc = {
    createElement(tag) { return new MonitoredElement(tag); },
    body: new MonitoredElement('body'),
    getElementById() { return null; }
  };

  const header = new MonitoredElement('button');
  const iconContainer = new MonitoredElement('div');
  iconContainer.className = 'relative inline-flex items-center';
  header.appendChild(iconContainer);

  const summary = {
    runningCount: 2,
    colorType: 'running',
    isVisible: true
  };

  // Initial mount
  const badge = createOrUpdateProjectBadge(header, 'my-proj', summary, { document: mockDoc });
  assert.ok(badge);
  assert.strictEqual(textContentSetCount, 1);
  const initialClassSets = classNameSetCount; // accounts for iconContainer and badge setup
  assert.strictEqual(setAttributeCount, 2); // data-project + aria-label

  // Second and subsequent calls with IDENTICAL summary: zero setter invocations!
  for (let i = 0; i < 5; i++) {
    createOrUpdateProjectBadge(header, 'my-proj', summary, { document: mockDoc });
  }

  assert.strictEqual(textContentSetCount, 1, 'textContent must NOT be reassigned when value is identical');
  assert.strictEqual(classNameSetCount, initialClassSets, 'className must NOT be reassigned when value is identical');
  assert.strictEqual(setAttributeCount, 2, 'setAttribute must NOT be called when value is identical');

  // When count changes, textContent updates exactly once
  const summaryUpdated = {
    runningCount: 5,
    colorType: 'running',
    isVisible: true
  };
  createOrUpdateProjectBadge(header, 'my-proj', summaryUpdated, { document: mockDoc });
  assert.strictEqual(textContentSetCount, 2);
  assert.strictEqual(badge.textContent, '5');
});
