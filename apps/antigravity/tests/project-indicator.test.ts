import { test } from 'bun:test';
import assert from 'node:assert';
import {
  deriveProjectStatusSummary,
  formatStatusBreakdown,
  computeStatusPopoverPlacement,
  createOrUpdateProjectBadge
} from '../src/injector/project-indicator.ts';

test('deriveProjectStatusSummary: computes counts and visibility accurately', () => {
  const s0 = deriveProjectStatusSummary([]);
  assert.strictEqual(s0.isVisible, false);
  assert.strictEqual(s0.runningCount, 0);

  const s1 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'watch', status: 'running' }
  ]);
  assert.strictEqual(s1.isVisible, true);
  assert.strictEqual(s1.runningCount, 2);
  assert.strictEqual(s1.healthyRunningCount, 2);
  assert.strictEqual(s1.interactionCount, 0);
  assert.strictEqual(s1.colorType, 'running');

  const s2 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'deploy', status: 'needs_interaction' }
  ]);
  assert.strictEqual(s2.isVisible, true);
  assert.strictEqual(s2.runningCount, 2);
  assert.strictEqual(s2.healthyRunningCount, 1);
  assert.strictEqual(s2.interactionCount, 1);
  assert.strictEqual(s2.colorType, 'interaction');

  const s3 = deriveProjectStatusSummary([
    { name: 'dev', status: 'running' },
    { name: 'deploy', status: 'needs_interaction' },
    { name: 'build', status: 'failed', exitCode: 1 }
  ]);
  assert.strictEqual(s3.isVisible, true);
  assert.strictEqual(s3.runningCount, 2);
  assert.strictEqual(s3.failedCount, 1);
  assert.strictEqual(s3.badgeCount, 3);
  assert.strictEqual(s3.colorType, 'error');

  const sFailedOnly = deriveProjectStatusSummary([
    { name: 'build', status: 'failed', exitCode: 1 }
  ]);
  assert.strictEqual(sFailedOnly.isVisible, true);
  assert.strictEqual(sFailedOnly.runningCount, 0);
  assert.strictEqual(sFailedOnly.failedCount, 1);
  assert.strictEqual(sFailedOnly.badgeCount, 1);
  assert.strictEqual(sFailedOnly.colorType, 'error');

  const sStopped = deriveProjectStatusSummary([
    { name: 'dev', status: 'stopped', exitCode: 1 }
  ]);
  assert.strictEqual(sStopped.isVisible, false);
  assert.strictEqual(sStopped.failedCount, 0);

  const s4 = deriveProjectStatusSummary([
    { name: 'lint', status: 'success', exitCode: 0 },
    { name: 'test', exitCode: 0 }
  ]);
  assert.strictEqual(s4.isVisible, false);
  assert.strictEqual(s4.finishedCount, 2);
});

test('formatStatusBreakdown: renders status popover HTML with colored pills and counts', () => {
  const summary = {
    runningCount: 6,
    healthyRunningCount: 2,
    interactionCount: 1,
    finishedCount: 0,
    failedCount: 3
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

  assert.strictEqual(pos.left, '132px');
  assert.strictEqual(pos.top, '196px');
});

test('createOrUpdateProjectBadge: attaches badge with correct styles and auto-hides when count is 0', () => {
  class MockElement {
    tagName: string;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    children: MockElement[] = [];
    parentElement: MockElement | null = null;
    listeners = new Map<string, Array<(e: unknown) => void>>();
    textContent = '';
    className = '';

    constructor(tagName: string) {
      this.tagName = tagName;
    }
    setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); }
    getAttribute(k: string) { return this.attributes.get(k) || null; }
    appendChild(child: MockElement) { child.parentElement = this; this.children.push(child); return child; }
    addEventListener(evt: string, fn: (e: unknown) => void) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt)?.push(fn);
    }
    querySelector(sel: string) {
      if (sel === '.relative.inline-flex' || sel.includes('relative')) {
        return this.children.find((c) => c.className.includes('relative') || c.className.includes('inline-flex')) || null;
      }
      if (sel === '.agy-project-task-badge') {
        return this.children.find((c) => c.className.includes('agy-project-task-badge')) || null;
      }
      return null;
    }
    querySelectorAll(sel: string) {
      return this.children.filter((c) => c.className && c.className.includes(sel.replace('.', '')));
    }
    getBoundingClientRect() {
      return { top: 100, bottom: 124, left: 20, right: 44 };
    }
  }

  const mockDoc = {
    createElement(tag: string) { return new MockElement(tag); },
    body: new MockElement('body'),
    getElementById() { return null; }
  };

  const header = new MockElement('button');
  const iconContainer = new MockElement('div');
  iconContainer.className = 'relative inline-flex items-center';
  header.appendChild(iconContainer);

  const badge = createOrUpdateProjectBadge(
    header as unknown as Element,
    'test-project',
    { runningCount: 3, colorType: 'running', isVisible: true },
    { document: mockDoc as unknown as Document }
  );
  assert.ok(badge, 'badge should be created');
  assert.strictEqual(badge.textContent, '3');
  assert.strictEqual(badge.style.display, 'inline-flex');
  assert.ok(badge.className.includes('agy-badge-running'));

  createOrUpdateProjectBadge(
    header as unknown as Element,
    'test-project',
    { runningCount: 3, colorType: 'error', isVisible: true },
    { document: mockDoc as unknown as Document }
  );
  assert.ok(badge.className.includes('agy-badge-error'));

  createOrUpdateProjectBadge(
    header as unknown as Element,
    'test-project',
    { runningCount: 0, colorType: 'running', isVisible: false },
    { document: mockDoc as unknown as Document }
  );
  assert.strictEqual(badge.style.display, 'none');
});

test('createOrUpdateProjectBadge: idempotent updates avoid redundant DOM property assignments', () => {
  let textContentSetCount = 0;
  let classNameSetCount = 0;
  let setAttributeCount = 0;

  class MonitoredElement {
    tagName: string;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    children: MonitoredElement[] = [];
    parentElement: MonitoredElement | null = null;
    listeners = new Map<string, Array<(e: unknown) => void>>();
    private _textContent = '';
    private _className = '';

    constructor(tagName: string) {
      this.tagName = tagName;
    }
    get textContent() { return this._textContent; }
    set textContent(v: string) {
      textContentSetCount++;
      this._textContent = v;
    }
    get className() { return this._className; }
    set className(v: string) {
      classNameSetCount++;
      this._className = v;
    }
    setAttribute(k: string, v: string) {
      setAttributeCount++;
      this.attributes.set(k, String(v));
    }
    getAttribute(k: string) { return this.attributes.get(k) || null; }
    appendChild(child: MonitoredElement) { child.parentElement = this; this.children.push(child); return child; }
    addEventListener(evt: string, fn: (e: unknown) => void) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt)?.push(fn);
    }
    querySelector(sel: string) {
      if (sel === '.relative.inline-flex' || sel.includes('relative')) {
        return this.children.find((c) => c.className.includes('relative') || c.className.includes('inline-flex')) || null;
      }
      if (sel === '.agy-project-task-badge') {
        return this.children.find((c) => c.className.includes('agy-project-task-badge')) || null;
      }
      return null;
    }
    querySelectorAll(sel: string) {
      return this.children.filter((c) => c.className && c.className.includes(sel.replace('.', '')));
    }
    getBoundingClientRect() {
      return { top: 100, bottom: 124, left: 20, right: 44 };
    }
  }

  const mockDoc = {
    createElement(tag: string) { return new MonitoredElement(tag); },
    body: new MonitoredElement('body'),
    getElementById() { return null; }
  };

  const header = new MonitoredElement('button');
  const iconContainer = new MonitoredElement('div');
  iconContainer.className = 'relative inline-flex items-center';
  header.appendChild(iconContainer);

  const summary = {
    runningCount: 2,
    colorType: 'running' as const,
    isVisible: true
  };

  const badge = createOrUpdateProjectBadge(
    header as unknown as Element,
    'my-proj',
    summary,
    { document: mockDoc as unknown as Document }
  );
  assert.ok(badge);
  assert.strictEqual(textContentSetCount, 1);
  const initialClassSets = classNameSetCount;
  assert.strictEqual(setAttributeCount, 2);

  for (let i = 0; i < 5; i++) {
    createOrUpdateProjectBadge(
      header as unknown as Element,
      'my-proj',
      summary,
      { document: mockDoc as unknown as Document }
    );
  }

  assert.strictEqual(textContentSetCount, 1, 'textContent must NOT be reassigned when value is identical');
  assert.strictEqual(classNameSetCount, initialClassSets, 'className must NOT be reassigned when value is identical');
  assert.strictEqual(setAttributeCount, 2, 'setAttribute must NOT be called when value is identical');

  const summaryUpdated = {
    runningCount: 5,
    colorType: 'running' as const,
    isVisible: true
  };
  createOrUpdateProjectBadge(
    header as unknown as Element,
    'my-proj',
    summaryUpdated,
    { document: mockDoc as unknown as Document }
  );
  assert.strictEqual(textContentSetCount, 2);
  assert.strictEqual(badge.textContent, '5');
});

test('createOrUpdateProjectBadge: clicking badge stops propagation and triggers onBadgeClick', () => {
  class ClickMockElement {
    tagName: string;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    children: ClickMockElement[] = [];
    parentElement: ClickMockElement | null = null;
    listeners = new Map<string, Array<(e: unknown) => void>>();
    textContent = '';
    className = '';

    constructor(tagName: string) {
      this.tagName = tagName;
    }
    setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); }
    getAttribute(k: string) { return this.attributes.get(k) || null; }
    appendChild(child: ClickMockElement) { child.parentElement = this; this.children.push(child); return child; }
    addEventListener(evt: string, fn: (e: unknown) => void) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt)?.push(fn);
    }
    querySelector(sel: string) {
      if (sel.includes('relative')) return this.children.find((c) => c.className.includes('relative')) || null;
      if (sel === '.agy-project-task-badge') return this.children.find((c) => c.className.includes('agy-project-task-badge')) || null;
      return null;
    }
    getBoundingClientRect() { return { top: 0, bottom: 20, left: 0, right: 20 }; }
  }

  const mockDoc = {
    createElement: (t: string) => new ClickMockElement(t),
    body: new ClickMockElement('body'),
    getElementById: () => null
  };

  const header = new ClickMockElement('button');
  const iconContainer = new ClickMockElement('div');
  iconContainer.className = 'relative inline-flex';
  header.appendChild(iconContainer);

  let clickedProj: string | null = null;
  let stoppedProp = false;
  let prevented = false;
  const badge = createOrUpdateProjectBadge(
    header as unknown as Element,
    'alpha',
    { runningCount: 0, failedCount: 1, badgeCount: 1, colorType: 'error', isVisible: true },
    {
      document: mockDoc as unknown as Document,
      onBadgeClick: (proj) => { clickedProj = proj; }
    }
  ) as unknown as ClickMockElement;

  for (const fn of badge.listeners.get('click') || []) {
    fn({
      stopPropagation: () => { stoppedProp = true; },
      preventDefault: () => { prevented = true; }
    });
  }

  assert.strictEqual(clickedProj, 'alpha');
  assert.strictEqual(stoppedProp, true);
  assert.strictEqual(prevented, true);
});

test('formatStatusBreakdown: includes interactive script rows with Stop/Restart/Attach/Dismiss actions', () => {
  const summary = deriveProjectStatusSummary([
    { name: 'dev', status: 'running', startedAt: Date.now() - 5000 },
    { name: 'build', status: 'failed', exitCode: 2 }
  ]);
  const html = formatStatusBreakdown('my-app', summary, summary.tasks);
  assert.ok(html.includes('data-badge-action="stop"'));
  assert.ok(html.includes('data-badge-action="restart"'));
  assert.ok(html.includes('data-badge-action="reset"'));
  assert.ok(html.includes('data-badge-action="attach"'));
  assert.ok(html.includes('exit 2'));
});

test('formatStatusBreakdown: shows compact truncated exposed port summary with full tooltip on active tasks', () => {
  const summary = deriveProjectStatusSummary([
    {
      name: 'dev',
      status: 'running',
      startedAt: Date.now() - 5000,
      ports: [
        { ip: '0.0.0.0', port: 3000, transport: 'tcp', protocol: 'http', display: 'http://0.0.0.0:3000' },
        { ip: '127.0.0.1', port: 4000, transport: 'tcp', protocol: 'ws', display: 'ws://127.0.0.1:4000' }
      ]
    }
  ]);
  const html = formatStatusBreakdown('my-app', summary, summary.tasks);
  assert.ok(html.includes('agy-mini-task-ports'));
  assert.ok(html.includes('title="http://0.0.0.0:3000, ws://127.0.0.1:4000"'));
  assert.ok(html.includes('...'));
});
