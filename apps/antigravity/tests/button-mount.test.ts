import { test } from 'bun:test';
import assert from 'node:assert';
import { mountTriggerButtons } from '../src/injector/button-mount.ts';

class MockElement {
  tagName: string;
  id = '';
  type = '';
  title = '';
  textContent = '';
  innerHTML = '';
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  style: Record<string, string>;
  onMutation?: ((kind: string) => void) | undefined;

  private _className = '';

  constructor(tagName = 'div', onMutation?: (kind: string) => void) {
    this.tagName = tagName.toUpperCase();
    this.onMutation = onMutation;
    this.style = new Proxy<Record<string, string>>(
      {},
      {
        set: (target, prop, value) => {
          this.onMutation?.(`style:${String(prop)}`);
          target[String(prop)] = String(value);
          return true;
        }
      }
    );
  }

  get className(): string {
    return this._className;
  }

  set className(value: string) {
    this.onMutation?.('className');
    this._className = value;
  }

  get firstChild(): MockElement | null {
    return this.children[0] || null;
  }

  private get classTokens(): string[] {
    return this._className.trim().split(/\s+/).filter(Boolean);
  }

  setAttribute(name: string, value: string): void {
    this.onMutation?.(`attr:${name}`);
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: MockElement): MockElement {
    child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(newNode: MockElement, refNode: MockElement | null): MockElement {
    this.onMutation?.('insertBefore');
    newNode.remove();
    newNode.parentElement = this;
    if (!refNode) {
      this.children.push(newNode);
      return newNode;
    }
    const idx = this.children.indexOf(refNode);
    if (idx === -1) {
      this.children.push(newNode);
    } else {
      this.children.splice(idx, 0, newNode);
    }
    return newNode;
  }

  remove(): void {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx !== -1) {
      this.parentElement.children.splice(idx, 1);
    }
    this.parentElement = null;
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const existing = this.listeners.get(type) || [];
    existing.push(fn);
    this.listeners.set(type, existing);
  }

  dispatchClick(): { stopped: boolean; prevented: boolean } {
    let stopped = false;
    let prevented = false;
    const evt = {
      stopPropagation: () => {
        stopped = true;
      },
      preventDefault: () => {
        prevented = true;
      }
    };
    for (const fn of this.listeners.get('click') || []) {
      fn(evt);
    }
    return { stopped, prevented };
  }

  matchesSelector(selector: string): boolean {
    if (selector === '[data-testid="project-header"]') {
      return this.getAttribute('data-testid') === 'project-header';
    }
    if (selector === '.group\\/header') {
      return this.classTokens.includes('group/header');
    }
    if (selector === '[class*="group/header"]') {
      return this._className.includes('group/header');
    }
    if (selector === '.absolute.right-1') {
      return this.classTokens.includes('absolute') && this.classTokens.includes('right-1');
    }
    if (selector === '[class*="absolute"][class*="right"]') {
      return this._className.includes('absolute') && this._className.includes('right');
    }
    if (selector === 'span.truncate') {
      return this.tagName === 'SPAN' && this.classTokens.includes('truncate');
    }
    if (selector === '.agy-scripts-trigger-btn, #agy-scripts-trigger-btn') {
      return this.classTokens.includes('agy-scripts-trigger-btn') || this.id === 'agy-scripts-trigger-btn';
    }
    if (selector === '.agy-button.agy-button-icon:not(.agy-scripts-trigger-btn)') {
      return (
        this.classTokens.includes('agy-button') &&
        this.classTokens.includes('agy-button-icon') &&
        !this.classTokens.includes('agy-scripts-trigger-btn')
      );
    }
    return false;
  }

  closest(selector: string): MockElement | null {
    if (this.matchesSelector(selector)) return this;
    return this.parentElement ? this.parentElement.closest(selector) : null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class MockDocument {
  body = new MockElement('body');
  onElementCreated?: (el: MockElement) => void;

  createElement(tagName: string): MockElement {
    const el = new MockElement(tagName);
    this.onElementCreated?.(el);
    return el;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.body.querySelectorAll(selector);
  }
}

const NATIVE_PROJECT_OPTIONS_CLASSES =
  'agy-button agy-button-icon inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer justify-center disabled:opacity-50 bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:text-foreground focus-visible:bg-secondary h-6 w-6 shrink-0 flex items-center justify-center rounded-md hover:bg-sidebar-secondary w-6 h-6';

function createAntigravityRow(
  doc: MockDocument,
  projectLabel: string,
  options: { withActionContainer?: boolean; withNativeButtons?: boolean; withFallbackActionClass?: boolean } = {}
): { root: MockElement; header: MockElement; actionContainer: MockElement | null; optionsBtn: MockElement | null } {
  const { withActionContainer = true, withNativeButtons = true, withFallbackActionClass = false } = options;

  const root = new MockElement('div');
  root.className = 'relative w-full group/header';

  const headerWrap = new MockElement('div');
  headerWrap.className = 'w-full';
  const header = new MockElement('button');
  header.className = 'group/headerbtn flex items-center pl-1 pr-16 py-1.5';
  header.setAttribute('data-testid', 'project-header');
  header.setAttribute('data-project-label', projectLabel);
  const labelSpan = new MockElement('span');
  labelSpan.className = 'truncate';
  labelSpan.textContent = projectLabel;
  header.appendChild(labelSpan);
  headerWrap.appendChild(header);
  root.appendChild(headerWrap);

  let actionContainer: MockElement | null = null;
  let optionsBtn: MockElement | null = null;
  if (withActionContainer) {
    actionContainer = new MockElement('div');
    actionContainer.className = withFallbackActionClass
      ? 'absolute right-2 top-0 flex h-full items-center gap-1'
      : 'absolute right-1 top-0 flex h-full items-center gap-1 opacity-0 group-hover/header:opacity-100 group-focus-within/header:opacity-100';

    if (withNativeButtons) {
      optionsBtn = new MockElement('button');
      optionsBtn.className = NATIVE_PROJECT_OPTIONS_CLASSES;
      optionsBtn.id = 'base-ui-:r2u:';
      optionsBtn.setAttribute('id', 'base-ui-:r2u:');
      optionsBtn.setAttribute('aria-label', 'Project options');
      optionsBtn.setAttribute('aria-haspopup', 'menu');
      optionsBtn.setAttribute('aria-expanded', 'false');
      optionsBtn.setAttribute('tabindex', '0');
      optionsBtn.setAttribute('data-no-drag', '');
      actionContainer.appendChild(optionsBtn);

      const newConvLink = new MockElement('a');
      newConvLink.className = NATIVE_PROJECT_OPTIONS_CLASSES;
      newConvLink.setAttribute('aria-label', 'New Conversation in Project');
      newConvLink.setAttribute('data-tooltip-id', '6ee680b8-b38a-43d6-aafc-53021e1cbc2d');
      actionContainer.appendChild(newConvLink);
    }

    root.appendChild(actionContainer);
  }

  doc.body.appendChild(root);
  return { root, header, actionContainer, optionsBtn };
}

test('mountTriggerButtons: mounts inside .absolute.right-1 before Project options and mirrors native .agy-button.agy-button-icon classes', () => {
  const doc = new MockDocument();
  const { header, actionContainer, optionsBtn } = createAntigravityRow(doc, 'antigravity-script-menu');

  const clicked: Array<{ btn: unknown; project: string }> = [];
  const mounted = mountTriggerButtons(
    (btn, project) => clicked.push({ btn, project }),
    { document: doc as unknown as Document }
  );

  assert.strictEqual(mounted.length, 1);
  assert.ok(actionContainer);
  assert.strictEqual(actionContainer.children.length, 3);
  const trigger = actionContainer.children[0];
  assert.ok(trigger);
  assert.strictEqual(actionContainer.children[1], optionsBtn);
  assert.strictEqual(header.querySelector('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn'), null);

  // Mirrors native component classes without leaking React/menu state attributes
  const classes = trigger.className.split(/\s+/);
  assert.ok(classes.includes('agy-button'));
  assert.ok(classes.includes('agy-button-icon'));
  assert.ok(classes.includes('h-6'));
  assert.ok(classes.includes('w-6'));
  assert.ok(classes.includes('hover:bg-sidebar-secondary'));
  assert.ok(classes.includes('agy-scripts-trigger-btn'));

  assert.strictEqual(trigger.type, 'button');
  assert.strictEqual(trigger.id, '');
  assert.strictEqual(trigger.getAttribute('id'), null);
  assert.strictEqual(trigger.getAttribute('aria-haspopup'), null);
  assert.strictEqual(trigger.getAttribute('aria-expanded'), null);
  assert.strictEqual(trigger.getAttribute('data-tooltip-id'), null);
  assert.strictEqual(trigger.getAttribute('tabindex'), '0');
  assert.strictEqual(trigger.getAttribute('data-no-drag'), '');
  assert.strictEqual(trigger.title, 'Run antigravity-script-menu scripts');
  assert.strictEqual(trigger.getAttribute('aria-label'), 'Run antigravity-script-menu scripts');
  assert.strictEqual(trigger.getAttribute('data-project'), 'antigravity-script-menu');

  // 16x16 Material Symbol terminal SVG with no inline width:14px override
  assert.ok(trigger.innerHTML.includes('width="16" height="16"'));
  assert.ok(trigger.innerHTML.includes('viewBox="0 -960 960 960"'));
  assert.ok(trigger.innerHTML.includes('fill="currentColor"'));
  assert.ok(!trigger.innerHTML.includes('width:14px'));

  // 88px right padding clearance on project header
  assert.strictEqual(header.style.paddingRight, '88px');

  // Click stops propagation, prevents default, and invokes handler with project label
  const eventResult = trigger.dispatchClick();
  assert.strictEqual(eventResult.stopped, true);
  assert.strictEqual(eventResult.prevented, true);
  assert.strictEqual(clicked.length, 1);
  assert.strictEqual(clicked[0]?.project, 'antigravity-script-menu');
});

test('mountTriggerButtons: falls back to native button classes when no .agy-button sibling exists', () => {
  const doc = new MockDocument();
  const { actionContainer } = createAntigravityRow(doc, 'demo-app', { withNativeButtons: false });

  assert.ok(actionContainer);
  const plainBtn = new MockElement('button');
  plainBtn.className = 'native-icon-btn';
  actionContainer.appendChild(plainBtn);

  const mounted = mountTriggerButtons(() => {}, { document: doc as unknown as Document });
  assert.strictEqual(mounted.length, 1);

  const classes = mounted[0]?.className.split(/\s+/) || [];
  assert.ok(classes.includes('agy-button'));
  assert.ok(classes.includes('agy-button-icon'));
  assert.ok(classes.includes('h-6'));
  assert.ok(classes.includes('w-6'));
  assert.ok(classes.includes('rounded-md'));
  assert.ok(classes.includes('hover:bg-sidebar-secondary'));
  assert.ok(classes.includes('agy-scripts-trigger-btn'));
  assert.strictEqual(actionContainer.children[1], plainBtn);
});

test('mountTriggerButtons: falls back to "Run package scripts" when project label is empty and skips self group/headerbtn', () => {
  const doc = new MockDocument();
  const { root, header, actionContainer } = createAntigravityRow(doc, '');
  root.className = 'relative w-full custom-group/header-row';
  const truncateSpan = header.querySelector('span.truncate');
  if (truncateSpan) truncateSpan.textContent = '';

  const mounted = mountTriggerButtons(() => {}, { document: doc as unknown as Document });
  assert.strictEqual(mounted.length, 1);
  assert.ok(actionContainer);
  assert.strictEqual<unknown>(actionContainer.children[0], mounted[0]);
  assert.strictEqual(mounted[0]?.title, 'Run package scripts');
  assert.strictEqual(mounted[0]?.getAttribute('aria-label'), 'Run package scripts');
});

test('mountTriggerButtons: skips mounting and removes stale buttons when .absolute.right-1 is absent', () => {
  const doc = new MockDocument();
  const { header } = createAntigravityRow(doc, 'partial-row', { withActionContainer: false });

  // Simulate a stale button trapped inside [data-testid="project-header"]
  const staleBtn = new MockElement('button');
  staleBtn.className = 'agy-scripts-trigger-btn';
  header.appendChild(staleBtn);

  const mounted = mountTriggerButtons(() => {}, { document: doc as unknown as Document });
  assert.strictEqual(mounted.length, 0);
  assert.strictEqual(header.querySelector('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn'), null);
  assert.strictEqual(header.style.paddingRight, undefined);
});

test('mountTriggerButtons: cleans up duplicate/misplaced trigger buttons and keeps re-mounts idempotent', () => {
  const doc = new MockDocument();
  const { root, header, actionContainer, optionsBtn } = createAntigravityRow(doc, 'sensor-calibration-app', {
    withFallbackActionClass: true
  });

  assert.ok(actionContainer);
  const misplacedInHeader = new MockElement('button');
  misplacedInHeader.className = 'agy-scripts-trigger-btn';
  header.appendChild(misplacedInHeader);

  const legacyIdBtn = new MockElement('button');
  legacyIdBtn.id = 'agy-scripts-trigger-btn';
  root.appendChild(legacyIdBtn);

  const firstMount = mountTriggerButtons(() => {}, { document: doc as unknown as Document });
  assert.strictEqual(firstMount.length, 1);
  assert.strictEqual(root.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn').length, 1);
  assert.strictEqual<unknown>(actionContainer.children[0], firstMount[0]);
  assert.strictEqual(actionContainer.children[1], optionsBtn);

  // Track mutations on subsequent idempotent run
  const mutations: string[] = [];
  const triggerMock = actionContainer.children[0];
  assert.ok(triggerMock);
  triggerMock.onMutation = (kind) => mutations.push(kind);
  header.onMutation = (kind) => mutations.push(`header:${kind}`);
  actionContainer.onMutation = (kind) => mutations.push(`action:${kind}`);

  const secondMount = mountTriggerButtons(() => {}, { document: doc as unknown as Document });
  assert.strictEqual(secondMount.length, 1);
  assert.strictEqual(secondMount[0], firstMount[0]);
  assert.deepStrictEqual(mutations, []);

  // Updates project label dynamically if header label changes
  header.setAttribute('data-project-label', 'renamed-app');
  let invokedWith = '';
  const thirdMount = mountTriggerButtons(
    (_btn, project) => {
      invokedWith = project;
    },
    { document: doc as unknown as Document }
  );
  assert.strictEqual(thirdMount.length, 1);
  assert.strictEqual(triggerMock.getAttribute('data-project'), 'renamed-app');
  assert.strictEqual(triggerMock.title, 'Run renamed-app scripts');
  triggerMock.dispatchClick();
  assert.strictEqual(invokedWith, 'renamed-app');
});
