import { test } from 'bun:test';
import assert from 'node:assert';
import { computePopoverPlacement, renderPopover } from '../src/injector/menu-popover.ts';

test('computePopoverPlacement: opens downward when bottom headroom is ample', () => {
  const viewportHeight = 900;
  const viewportWidth = 1200;
  const anchorRect = { top: 100, bottom: 124, left: 50, right: 74 };

  const placement = computePopoverPlacement(anchorRect, viewportWidth, viewportHeight);

  assert.strictEqual(placement.isFlipped, false);
  assert.strictEqual(placement.top, '130px');
  assert.strictEqual(placement.bottom, 'auto');
  assert.strictEqual(placement.left, '50px');
  assert.strictEqual(placement.maxHeight, '480px');
});

test('computePopoverPlacement: flips upward when bottom headroom is constrained and top space is greater', () => {
  const viewportHeight = 800;
  const viewportWidth = 1200;
  const anchorRect = { top: 696, bottom: 720, left: 80, right: 104 };

  const placement = computePopoverPlacement(anchorRect, viewportWidth, viewportHeight);

  assert.strictEqual(placement.isFlipped, true);
  assert.strictEqual(placement.top, 'auto');
  assert.strictEqual(placement.bottom, '110px');
  assert.strictEqual(placement.left, '80px');
  assert.strictEqual(placement.maxHeight, '480px');
});

test('computePopoverPlacement: clamps maxHeight dynamically when headroom in flip direction is constrained', () => {
  const viewportHeight = 500;
  const viewportWidth = 1000;
  const anchorRect = { top: 320, bottom: 344, left: 100, right: 124 };

  const placement = computePopoverPlacement(anchorRect, viewportWidth, viewportHeight);

  assert.strictEqual(placement.isFlipped, true);
  assert.strictEqual(placement.top, 'auto');
  assert.strictEqual(placement.bottom, '186px');
  assert.strictEqual(placement.maxHeight, '308px');
});

test('computePopoverPlacement: stays downward when space below exceeds space above even under 320px', () => {
  const viewportHeight = 450;
  const viewportWidth = 1000;
  const anchorRect = { top: 120, bottom: 144, left: 50, right: 74 };

  const placement = computePopoverPlacement(anchorRect, viewportWidth, viewportHeight);

  assert.strictEqual(placement.isFlipped, false);
  assert.strictEqual(placement.top, '150px');
  assert.strictEqual(placement.bottom, 'auto');
  assert.strictEqual(placement.maxHeight, '294px');
});

test('computePopoverPlacement: enforces minimum maxHeight of 160px on extreme viewports', () => {
  const viewportHeight = 250;
  const viewportWidth = 800;
  const anchorRect = { top: 180, bottom: 204, left: 50, right: 74 };

  const placement = computePopoverPlacement(anchorRect, viewportWidth, viewportHeight);

  assert.strictEqual(placement.isFlipped, true);
  assert.strictEqual(placement.maxHeight, '168px');
});

test('computePopoverPlacement: clamps left edge within viewport horizontal bounds', () => {
  const viewportWidth = 500;
  const viewportHeight = 800;

  const leftClamped = computePopoverPlacement({ top: 100, bottom: 124, left: -20, right: 4 }, viewportWidth, viewportHeight);
  assert.strictEqual(leftClamped.left, '10px');

  const rightClamped = computePopoverPlacement({ top: 100, bottom: 124, left: 400, right: 424 }, viewportWidth, viewportHeight);
  assert.strictEqual(rightClamped.left, '160px');
});

test('renderPopover: renders header and script list container compatible with flex layout', () => {
  const popoverEl = {
    innerHTML: '',
    querySelector(selector: string) {
      if (selector === '.agy-script-list') {
        return { scrollTop: 15 };
      }
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };

  renderPopover(popoverEl as unknown as HTMLElement, {
    scripts: [
      { name: 'build', command: 'turbo build' },
      { name: 'dev', command: 'turbo dev' }
    ],
    project: 'dahir-core-panel',
    packageManager: 'pnpm'
  });

  assert.ok(popoverEl.innerHTML.includes('Scripts (dahir-core-panel)'));
  assert.ok(popoverEl.innerHTML.toLowerCase().includes('pnpm'));
  assert.ok(popoverEl.innerHTML.includes('agy-script-list'));
  assert.ok(popoverEl.innerHTML.includes('data-script="build"'));
  assert.ok(popoverEl.innerHTML.includes('data-script="dev"'));
});
